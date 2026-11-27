import type { StaticMap, Vec } from '../sim/types';
import type { GameData } from '../sim/data';
import { Rng } from '../sim/rng';
import { biomeField, biomeWeights } from '../sim/mapgen';
import { BIOME_TINT, INK, MAP_SCALE, PAPER, RIVER, hexToRgba } from './palette';

/** Field resolution: world units per pixel of the soft terrain layer. */
const FIELD_RES = 4;

function smoothCurve(ctx: CanvasRenderingContext2D, pts: Vec[]) {
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2, my = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  const l = pts[pts.length - 1]; ctx.lineTo(l.x, l.y);
}

/** Separable box blur, applied `passes` times (≈ gaussian). */
function blur(src: Float32Array, w: number, h: number, r: number, passes: number): Float32Array {
  let a = src, b = new Float32Array(src.length);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      let acc = 0; const row = y * w;
      for (let x = -r; x <= r; x++) acc += a[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        b[row + x] = acc / (2 * r + 1);
        acc += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += b[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = acc / (2 * r + 1);
        acc += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
      }
    }
  }
  return a;
}

/** Depth (in cells) of each mountain cell from the nearest passable cell; 0 for passable cells. */
function mountainDepth(map: StaticMap): Int32Array {
  const n = map.gw * map.gh, d = new Int32Array(n).fill(-1), q = new Int32Array(n);
  let qh = 0, qt = 0;
  for (let i = 0; i < n; i++) if (map.passable[i] === 1) { d[i] = 0; q[qt++] = i; }
  while (qh < qt) {
    const c = q[qh++], cx = c % map.gw, cy = (c - cx) / map.gw;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= map.gw || ny >= map.gh) continue;
      const ni = ny * map.gw + nx;
      if (d[ni] === -1) { d[ni] = d[c] + 1; q[qt++] = ni; }
    }
  }
  return d;
}

/** Pre-renders the static parchment map once (terrain never changes). */
export function renderStaticMap(map: StaticMap, seed: number, data: GameData, scale = MAP_SCALE): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = Math.round(map.width * scale); cv.height = Math.round(map.height * scale);
  const ctx = cv.getContext('2d')!;
  const rng = new Rng(seed ^ 0x5eed);
  const field = biomeField(seed, data);
  const cs = map.cellSize;

  // ---- soft terrain colour field (biome blending + blurred mountain shadow)
  const fw = Math.ceil(map.width / FIELD_RES), fh = Math.ceil(map.height / FIELD_RES);
  const tints = BIOME_TINT.map((h) => { const v = parseInt(h.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; });
  const R = new Float32Array(fw * fh), G = new Float32Array(fw * fh), B = new Float32Array(fw * fh), M = new Float32Array(fw * fh);
  for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
    const wx = (x + 0.5) * FIELD_RES, wy = (y + 0.5) * FIELD_RES;
    const { e, m } = field(wx, wy);
    const w = biomeWeights(data, e, m);
    const i = y * fw + x;
    // gentle tonal variation inside each biome so large areas don't look flat
    const tone = (e - 0.5) * 18;
    R[i] = w[0] * tints[0][0] + w[1] * tints[1][0] + w[2] * tints[2][0] + w[3] * tints[3][0] + tone;
    G[i] = w[0] * tints[0][1] + w[1] * tints[1][1] + w[2] * tints[2][1] + w[3] * tints[3][1] + tone;
    B[i] = w[0] * tints[0][2] + w[1] * tints[1][2] + w[2] * tints[2][2] + w[3] * tints[3][2] + tone * 0.7;
    const cx = Math.min(map.gw - 1, Math.floor(wx / cs)), cy = Math.min(map.gh - 1, Math.floor(wy / cs));
    M[i] = map.passable[cy * map.gw + cx] === 0 ? 1 : 0;
  }
  const shadow = blur(M, fw, fh, 3, 3);
  const img = new ImageData(fw, fh);
  for (let i = 0; i < fw * fh; i++) {
    const s = Math.min(1, shadow[i] * 1.4);
    // mountains: warm grey-brown wash that fades smoothly into the foothills
    img.data[i * 4] = R[i] * (1 - s * 0.32) + 150 * s * 0.32;
    img.data[i * 4 + 1] = G[i] * (1 - s * 0.32) + 128 * s * 0.32;
    img.data[i * 4 + 2] = B[i] * (1 - s * 0.32) + 98 * s * 0.32;
    img.data[i * 4 + 3] = 255;
  }
  const small = document.createElement('canvas'); small.width = fw; small.height = fh;
  small.getContext('2d')!.putImageData(img, 0, 0);
  ctx.fillStyle = PAPER; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.imageSmoothingEnabled = true;
  (ctx as CanvasRenderingContext2D & { imageSmoothingQuality?: string }).imageSmoothingQuality = 'high';
  ctx.drawImage(small, 0, 0, cv.width, cv.height);

  ctx.save();
  ctx.scale(scale, scale);
  // paper stains and grain
  for (let k = 0; k < 110; k++) {
    const x = rng.range(0, map.width), y = rng.range(0, map.height), r = rng.range(60, 320);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(140,100,50,${rng.range(0.02, 0.05)})`); g.addColorStop(1, 'rgba(140,100,50,0)');
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.fillStyle = 'rgba(80,60,30,0.09)';
  for (let k = 0; k < 16000; k++) ctx.fillRect(rng.range(0, map.width), rng.range(0, map.height), rng.range(0.4, 1.3), rng.range(0.4, 1.3));

  const passable = (x: number, y: number) => {
    const cx = Math.floor(x / cs), cy = Math.floor(y / cs);
    return cx >= 0 && cy >= 0 && cx < map.gw && cy < map.gh && map.passable[cy * map.gw + cx] === 1;
  };
  const clearOfMountains = (x: number, y: number, r: number) => passable(x - r, y) && passable(x + r, y) && passable(x, y - r) && passable(x, y + r);

  // ---- biome glyphs: density follows the soft biome weight, so edges fade instead of cutting
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const step = 18;
  for (let y = 8; y < map.height; y += step) for (let x = 8; x < map.width; x += step) {
    const px = x + rng.range(-7, 7), py = y + rng.range(-7, 7);
    if (!clearOfMountains(px, py, 10)) continue;
    const { e, m } = field(px, py);
    const w = biomeWeights(data, e, m);
    const roll = rng.next();
    ctx.strokeStyle = hexToRgba(INK, 0.36); ctx.lineWidth = 0.9;
    if (roll < w[1] * 0.85) { // forest: little clustered trees
      const n = 1 + Math.floor(rng.next() * 3);
      for (let t = 0; t < n; t++) {
        const tx = px + rng.range(-5, 5), ty = py + rng.range(-3, 3), s = rng.range(3.5, 6);
        ctx.fillStyle = 'rgba(110,130,70,0.25)';
        ctx.beginPath(); ctx.arc(tx, ty - s, s * 0.8, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(tx, ty - s, s * 0.8, Math.PI * 0.85, Math.PI * 2.15); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(tx, ty - s * 0.25); ctx.lineTo(tx, ty + s * 0.55); ctx.stroke();
      }
    } else if (roll < w[1] * 0.85 + w[2] * 0.55) { // hills: double arcs with a shade stroke
      const s = rng.range(7, 12);
      ctx.beginPath(); ctx.arc(px, py + s * 0.6, s, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
      ctx.strokeStyle = hexToRgba(INK, 0.18);
      ctx.beginPath(); ctx.arc(px + s * 0.35, py + s * 0.75, s * 0.7, Math.PI * 1.5, Math.PI * 1.9); ctx.stroke();
    } else if (roll < w[1] * 0.85 + w[2] * 0.55 + w[3] * 0.45) { // steppe: grass tufts
      ctx.beginPath();
      for (let k = -1; k <= 1; k++) { ctx.moveTo(px + k * 2, py + 2); ctx.lineTo(px + k * 3, py - 2.5 - (k === 0 ? 1 : 0)); }
      ctx.stroke();
    } else if (roll < w[1] * 0.85 + w[2] * 0.55 + w[3] * 0.45 + w[0] * 0.12) { // plain: tilled field strokes
      ctx.strokeStyle = hexToRgba(INK, 0.16);
      const a = rng.range(-0.4, 0.4);
      for (let k = 0; k < 3; k++) {
        ctx.beginPath(); ctx.moveTo(px - 6, py + k * 3 + a * 6); ctx.lineTo(px + 6, py + k * 3 - a * 6); ctx.stroke();
      }
    }
  }

  // ---- rivers
  for (const r of map.rivers) {
    ctx.strokeStyle = hexToRgba(RIVER, 0.22); ctx.lineWidth = 10;
    ctx.beginPath(); smoothCurve(ctx, r.points); ctx.stroke();
    ctx.strokeStyle = RIVER; ctx.lineWidth = 3;
    ctx.beginPath(); smoothCurve(ctx, r.points); ctx.stroke();
    ctx.strokeStyle = hexToRgba(INK, 0.45); ctx.lineWidth = 0.7;
    ctx.beginPath(); smoothCurve(ctx, r.points.map((p) => ({ x: p.x + 2.4, y: p.y + 1.6 }))); ctx.stroke();
  }

  // ---- mountains: peaks sized by depth into the range, drawn back to front
  const depth = mountainDepth(map);
  const peaks: { x: number; y: number; s: number }[] = [];
  for (let y = 0; y < map.height; y += 10) for (let x = 0; x < map.width; x += 12) {
    const px = x + rng.range(-5, 5), py = y + rng.range(-4, 4);
    const cx = Math.floor(px / cs), cy = Math.floor(py / cs);
    if (cx < 0 || cy < 0 || cx >= map.gw || cy >= map.gh) continue;
    const d = depth[cy * map.gw + cx];
    if (d <= 0) continue;
    peaks.push({ x: px, y: py, s: Math.min(17, 6 + d * 2.4) * rng.range(0.85, 1.15) });
  }
  peaks.sort((a, b) => a.y - b.y || a.x - b.x);
  for (const p of peaks) {
    const h = p.s * 1.15, w = p.s, tipX = p.x + rng.range(-1.2, 1.2), tipY = p.y - h * 0.6, baseY = p.y + h * 0.4;
    // lit left face, shaded right face
    ctx.fillStyle = '#efe3c4';
    ctx.beginPath(); ctx.moveTo(p.x - w, baseY); ctx.lineTo(tipX, tipY); ctx.lineTo(tipX + w * 0.15, baseY); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#cdb68c';
    ctx.beginPath(); ctx.moveTo(tipX + w * 0.15, baseY); ctx.lineTo(tipX, tipY); ctx.lineTo(p.x + w, baseY); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = INK; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(p.x - w, baseY); ctx.lineTo(tipX, tipY); ctx.lineTo(p.x + w, baseY); ctx.stroke();
    ctx.lineWidth = 0.6; ctx.strokeStyle = hexToRgba(INK, 0.6);
    for (let k = 1; k <= 3; k++) {
      const t = k / 4;
      ctx.beginPath(); ctx.moveTo(tipX + w * t * 0.55, tipY + h * t); ctx.lineTo(tipX + w * t * 0.25, baseY); ctx.stroke();
    }
    if (p.s > 13) { // snow cap on the tallest peaks
      ctx.fillStyle = '#faf6ea';
      ctx.beginPath(); ctx.moveTo(tipX, tipY); ctx.lineTo(tipX - w * 0.22, tipY + h * 0.22); ctx.lineTo(tipX - w * 0.05, tipY + h * 0.17); ctx.lineTo(tipX + w * 0.12, tipY + h * 0.24); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = hexToRgba(INK, 0.7); ctx.stroke();
    }
  }

  // ---- vignette and frame
  const vg = ctx.createRadialGradient(map.width / 2, map.height / 2, Math.min(map.width, map.height) * 0.35, map.width / 2, map.height / 2, Math.max(map.width, map.height) * 0.72);
  vg.addColorStop(0, 'rgba(90,60,30,0)'); vg.addColorStop(1, 'rgba(90,60,30,0.22)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, map.width, map.height);
  ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.strokeRect(5, 5, map.width - 10, map.height - 10);
  ctx.lineWidth = 1.2; ctx.strokeRect(13, 13, map.width - 26, map.height - 26);
  ctx.restore();
  return cv;
}
