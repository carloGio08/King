import type { StaticMap, Vec } from '../sim/types';
import { Rng } from '../sim/rng';
import { BIOME_TINT, INK, MAP_SCALE, PAPER, RIVER, hexToRgba } from './palette';

function smoothCurve(ctx: CanvasRenderingContext2D, pts: Vec[]) {
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2, my = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  const l = pts[pts.length - 1]; ctx.lineTo(l.x, l.y);
}

/** Pre-renders the static parchment map once (terrain never changes). */
export function renderStaticMap(map: StaticMap, seed: number, scale = MAP_SCALE): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = Math.round(map.width * scale); cv.height = Math.round(map.height * scale);
  const ctx = cv.getContext('2d')!;
  const rng = new Rng(seed ^ 0x5eed);
  ctx.fillStyle = PAPER; ctx.fillRect(0, 0, cv.width, cv.height);

  // biome tints, blurred by upscaling a per-cell canvas
  const small = document.createElement('canvas'); small.width = map.gw; small.height = map.gh;
  const sctx = small.getContext('2d')!;
  const img = sctx.createImageData(map.gw, map.gh);
  const rgb = BIOME_TINT.map((h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; });
  for (let i = 0; i < map.gw * map.gh; i++) {
    const c = rgb[map.biome[i]] ?? rgb[0];
    img.data[i * 4] = c[0]; img.data[i * 4 + 1] = c[1]; img.data[i * 4 + 2] = c[2]; img.data[i * 4 + 3] = 255;
  }
  sctx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.globalAlpha = 0.85;
  ctx.drawImage(small, 0, 0, cv.width, cv.height);
  ctx.globalAlpha = 1;

  ctx.save();
  ctx.scale(scale, scale);
  // paper stains
  for (let k = 0; k < 70; k++) {
    const x = rng.range(0, map.width), y = rng.range(0, map.height), r = rng.range(40, 220);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(140,100,50,${rng.range(0.02, 0.06)})`); g.addColorStop(1, 'rgba(140,100,50,0)');
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // speckles
  ctx.fillStyle = 'rgba(80,60,30,0.10)';
  for (let k = 0; k < 9000; k++) ctx.fillRect(rng.range(0, map.width), rng.range(0, map.height), rng.range(0.4, 1.4), rng.range(0.4, 1.4));

  const cs = map.cellSize;
  const passable = (x: number, y: number) => {
    const cx = Math.floor(x / cs), cy = Math.floor(y / cs);
    return cx >= 0 && cy >= 0 && cx < map.gw && cy < map.gh && map.passable[cy * map.gw + cx] === 1;
  };
  const biomeAt = (x: number, y: number) => map.biome[Math.floor(y / cs) * map.gw + Math.floor(x / cs)];
  const nearMountain = (x: number, y: number, r: number) => !passable(x - r, y) || !passable(x + r, y) || !passable(x, y - r) || !passable(x, y + r);

  // biome glyphs
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let y = 10; y < map.height; y += 22) for (let x = 10; x < map.width; x += 22) {
    const px = x + rng.range(-8, 8), py = y + rng.range(-8, 8);
    if (!passable(px, py) || nearMountain(px, py, 10)) continue;
    const b = biomeAt(px, py);
    ctx.strokeStyle = hexToRgba(INK, 0.38); ctx.lineWidth = 0.9;
    if (b === 1 && rng.next() < 0.8) { // forest: little trees
      const s = rng.range(4, 6.5);
      ctx.beginPath(); ctx.arc(px, py - s, s * 0.8, Math.PI * 0.9, Math.PI * 2.1); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(px, py - s * 0.3); ctx.lineTo(px, py + s * 0.6); ctx.stroke();
    } else if (b === 2 && rng.next() < 0.45) { // hills: arcs
      const s = rng.range(6, 10);
      ctx.beginPath(); ctx.arc(px, py + s * 0.6, s, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
    } else if (b === 3 && rng.next() < 0.4) { // steppe: grass ticks
      ctx.beginPath();
      for (let k = -1; k <= 1; k++) { ctx.moveTo(px + k * 2.2, py + 2); ctx.lineTo(px + k * 3.2, py - 2.5); }
      ctx.stroke();
    } else if (b === 0 && rng.next() < 0.12) { // plain: tufts
      ctx.beginPath(); ctx.moveTo(px - 2, py); ctx.lineTo(px + 2, py); ctx.stroke();
    }
  }

  // rivers
  for (const r of map.rivers) {
    ctx.strokeStyle = hexToRgba(RIVER, 0.35); ctx.lineWidth = 7;
    ctx.beginPath(); smoothCurve(ctx, r.points); ctx.stroke();
    ctx.strokeStyle = RIVER; ctx.lineWidth = 2.6;
    ctx.beginPath(); smoothCurve(ctx, r.points); ctx.stroke();
    ctx.strokeStyle = hexToRgba(INK, 0.5); ctx.lineWidth = 0.7;
    ctx.beginPath(); smoothCurve(ctx, r.points.map((p) => ({ x: p.x + 2.2, y: p.y + 1.5 }))); ctx.stroke();
  }

  // mountains: shaded mass, then repeated peak strokes
  ctx.fillStyle = 'rgba(120,95,60,0.20)';
  for (let i = 0; i < map.gw * map.gh; i++) if (map.passable[i] === 0) {
    const cx = i % map.gw, cy = (i - cx) / map.gw;
    ctx.fillRect(cx * cs - 1, cy * cs - 1, cs + 2, cs + 2);
  }
  const peaks: { x: number; y: number; s: number }[] = [];
  for (let y = 0; y < map.height; y += 9) for (let x = 0; x < map.width; x += 11) {
    const px = x + rng.range(-4, 4), py = y + rng.range(-3, 3);
    if (passable(px, py)) continue;
    peaks.push({ x: px, y: py, s: rng.range(8, 14) });
  }
  peaks.sort((a, b) => a.y - b.y);
  for (const p of peaks) {
    const h = p.s * 1.1, w = p.s;
    ctx.fillStyle = PAPER;
    ctx.beginPath(); ctx.moveTo(p.x - w, p.y + h * 0.4); ctx.lineTo(p.x + rng.range(-1.5, 1.5), p.y - h * 0.6); ctx.lineTo(p.x + w, p.y + h * 0.4); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = INK; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(p.x - w, p.y + h * 0.4); ctx.lineTo(p.x, p.y - h * 0.6); ctx.lineTo(p.x + w, p.y + h * 0.4); ctx.stroke();
    ctx.lineWidth = 0.7; ctx.strokeStyle = hexToRgba(INK, 0.7);
    for (let k = 1; k <= 3; k++) {
      const t = k / 4;
      ctx.beginPath(); ctx.moveTo(p.x + w * t * 0.5, p.y - h * 0.6 + h * t * 0.5); ctx.lineTo(p.x + w * t * 0.2, p.y + h * 0.4); ctx.stroke();
    }
  }
  // frame
  ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeRect(4, 4, map.width - 8, map.height - 8);
  ctx.lineWidth = 1; ctx.strokeRect(10, 10, map.width - 20, map.height - 20);
  ctx.restore();
  return cv;
}
