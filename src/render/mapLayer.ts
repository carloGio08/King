import type { StaticMap, Vec } from '../sim/types';
import type { GameData } from '../sim/data';
import { Rng, hashSeed } from '../sim/rng';
import { biomeField, biomeWeights } from '../sim/mapgen';
import { BIOME_TINT, INK, PAPER, RIVER, hexToRgba } from './palette';
import { extractContours } from '../sim/contours';

/** Presentation constants for the static terrain painter. */
const FIELD_RES = 6;          // world units per pixel of the soft colour field
const GLYPH_STEP = 18;        // spacing of the biome glyph lattice (world units)
const PEAK_STEP_X = 12, PEAK_STEP_Y = 10;
export const TILE = 512;      // tile size in world units
export const TILE_SCALE = 1.25; // tile pixels per world unit
const MAX_TILES = 48;

function smoothCurve(ctx: CanvasRenderingContext2D, pts: Vec[]) {
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2, my = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  const l = pts[pts.length - 1]; ctx.lineTo(l.x, l.y);
}

function blur(src: Float32Array, w: number, h: number, r: number, passes: number): Float32Array {
  const a = src, b = new Float32Array(src.length);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      let acc = 0; const row = y * w;
      for (let x = -r; x <= r; x++) acc += a[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) { b[row + x] = acc / (2 * r + 1); acc += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)]; }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += b[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) { a[y * w + x] = acc / (2 * r + 1); acc += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x]; }
    }
  }
  return a;
}

function mountainDepth(map: StaticMap): Int32Array {
  const n = map.gw * map.gh, d = new Int32Array(n).fill(-1), q = new Int32Array(n);
  let qh = 0, qt = 0;
  for (let i = 0; i < n; i++) if (map.passable[i] === 1 || map.water[i] === 1) { d[i] = 0; q[qt++] = i; }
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

const WATER = '#93b1bd';

interface Peak { x: number; y: number; s: number; tip: number }

/**
 * Paints any world rectangle of the parchment map at any scale. Everything is derived from the seed and
 * from hashed lattice positions, so neighbouring tiles join seamlessly.
 */
export class MapPainter {
  field: HTMLCanvasElement;
  private peaks: Peak[] = [];
  private peakBuckets = new Map<number, Peak[]>();
  private stains: { x: number; y: number; r: number; a: number }[] = [];
  private fieldFn: (x: number, y: number) => { e: number; m: number };
  private lakes: Path2D | null = null;
  private lakeBoxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
  private static BUCKET = 256;

  constructor(private map: StaticMap, private seed: number, private data: GameData) {
    this.fieldFn = biomeField(seed, data);
    const cs = map.cellSize;
    // soft colour field
    const fw = Math.ceil(map.width / FIELD_RES), fh = Math.ceil(map.height / FIELD_RES);
    const tints = BIOME_TINT.map((h) => { const v = parseInt(h.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; });
    const R = new Float32Array(fw * fh), G = new Float32Array(fw * fh), B = new Float32Array(fw * fh), M = new Float32Array(fw * fh);
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
      const wx = (x + 0.5) * FIELD_RES, wy = (y + 0.5) * FIELD_RES;
      const { e, m } = this.fieldFn(wx, wy);
      const w = biomeWeights(data, e, m), i = y * fw + x, tone = (e - 0.5) * 18;
      R[i] = w[0] * tints[0][0] + w[1] * tints[1][0] + w[2] * tints[2][0] + w[3] * tints[3][0] + tone;
      G[i] = w[0] * tints[0][1] + w[1] * tints[1][1] + w[2] * tints[2][1] + w[3] * tints[3][1] + tone;
      B[i] = w[0] * tints[0][2] + w[1] * tints[1][2] + w[2] * tints[2][2] + w[3] * tints[3][2] + tone * 0.7;
      const cx = Math.min(map.gw - 1, Math.floor(wx / cs)), cy = Math.min(map.gh - 1, Math.floor(wy / cs));
      const ci = cy * map.gw + cx;
      M[i] = map.passable[ci] === 0 && map.water[ci] === 0 ? 1 : 0;
    }
    const shadow = blur(M, fw, fh, 2, 3);
    const img = new ImageData(fw, fh);
    for (let i = 0; i < fw * fh; i++) {
      const s = Math.min(1, shadow[i] * 1.4) * 0.32;
      img.data[i * 4] = R[i] * (1 - s) + 150 * s; img.data[i * 4 + 1] = G[i] * (1 - s) + 128 * s; img.data[i * 4 + 2] = B[i] * (1 - s) + 98 * s; img.data[i * 4 + 3] = 255;
    }
    this.field = document.createElement('canvas'); this.field.width = fw; this.field.height = fh;
    this.field.getContext('2d')!.putImageData(img, 0, 0);
    // peaks, bucketed for fast lookup
    const depth = mountainDepth(map);
    for (let j = 0, y = 0; y < map.height; y += PEAK_STEP_Y, j++) for (let i = 0, x = 0; x < map.width; x += PEAK_STEP_X, i++) {
      const r = new Rng(hashSeed(seed ^ 0x9e11, i * 7919 + j * 104729));
      const px = x + r.range(-5, 5), py = y + r.range(-4, 4);
      const cx = Math.floor(px / cs), cy = Math.floor(py / cs);
      if (cx < 0 || cy < 0 || cx >= map.gw || cy >= map.gh) continue;
      const d = depth[cy * map.gw + cx];
      if (d <= 0) continue;
      this.peaks.push({ x: px, y: py, s: Math.min(17, 6 + d * 2.4) * r.range(0.85, 1.15), tip: r.range(-1.2, 1.2) });
    }
    this.peaks.sort((a, b) => a.y - b.y || a.x - b.x);
    const B2 = MapPainter.BUCKET, bw = Math.ceil(map.width / B2);
    for (const p of this.peaks) {
      const k = Math.floor(p.y / B2) * bw + Math.floor(p.x / B2);
      (this.peakBuckets.get(k) ?? this.peakBuckets.set(k, []).get(k)!).push(p);
    }
    // lake outlines, smoothed like the borders
    const wm = new Int16Array(map.gw * map.gh);
    for (let i = 0; i < wm.length; i++) wm[i] = map.water[i] === 1 ? 1 : -1;
    const loops = extractContours(wm, map.gw, map.gh, cs, 1, 3);
    if (loops.length) {
      this.lakes = new Path2D();
      for (const l of loops) {
        this.lakes.moveTo(l[0].x, l[0].y); for (let i = 1; i < l.length; i++) this.lakes.lineTo(l[i].x, l[i].y); this.lakes.closePath();
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const p of l) { if (p.x < x0) x0 = p.x; if (p.y < y0) y0 = p.y; if (p.x > x1) x1 = p.x; if (p.y > y1) y1 = p.y; }
        this.lakeBoxes.push({ x0, y0, x1, y1 });
      }
    }
    const sr = new Rng(hashSeed(seed, 0x57a1));
    const nStains = Math.round((map.width * map.height) / 90000);
    for (let k = 0; k < nStains; k++) this.stains.push({ x: sr.range(0, map.width), y: sr.range(0, map.height), r: sr.range(60, 320), a: sr.range(0.02, 0.05) });
  }

  /** Paints world rect (x0, y0, w, h) into ctx at `scale` pixels per world unit (ctx origin = rect origin). */
  paint(ctx: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, scale: number) {
    const map = this.map, cs = map.cellSize, data = this.data;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = PAPER; ctx.fillRect(0, 0, w * scale, h * scale);
    ctx.imageSmoothingEnabled = true;
    (ctx as CanvasRenderingContext2D & { imageSmoothingQuality?: string }).imageSmoothingQuality = 'high';
    ctx.drawImage(this.field, x0 / FIELD_RES, y0 / FIELD_RES, w / FIELD_RES, h / FIELD_RES, 0, 0, w * scale, h * scale);
    ctx.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale);
    const M = 40, inR = (x: number, y: number, m = M) => x > x0 - m && y > y0 - m && x < x0 + w + m && y < y0 + h + m;
    for (const s of this.stains) {
      if (!inR(s.x, s.y, s.r)) continue;
      const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r);
      g.addColorStop(0, `rgba(140,100,50,${s.a})`); g.addColorStop(1, 'rgba(140,100,50,0)');
      ctx.fillStyle = g; ctx.fillRect(s.x - s.r, s.y - s.r, s.r * 2, s.r * 2);
    }
    const passable = (x: number, y: number) => {
      const cx = Math.floor(x / cs), cy = Math.floor(y / cs);
      return cx >= 0 && cy >= 0 && cx < map.gw && cy < map.gh && map.passable[cy * map.gw + cx] === 1;
    };
    const clear = (x: number, y: number, r: number) => passable(x - r, y) && passable(x + r, y) && passable(x, y - r) && passable(x, y + r);
    const detailed = scale >= 0.6;
    // paper grain
    if (detailed) {
      ctx.fillStyle = 'rgba(80,60,30,0.09)';
      for (let j = Math.floor(y0 / 40); j <= Math.ceil((y0 + h) / 40); j++) for (let i = Math.floor(x0 / 40); i <= Math.ceil((x0 + w) / 40); i++) {
        const r = new Rng(hashSeed(this.seed ^ 0x6a11, i * 92821 + j * 68917));
        for (let k = 0; k < 4; k++) ctx.fillRect(i * 40 + r.range(0, 40), j * 40 + r.range(0, 40), r.range(0.4, 1.3), r.range(0.4, 1.3));
      }
    }
    // biome glyphs on a hashed lattice; density follows the soft biome weight
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const lw = Math.max(0.9, 0.9 / Math.min(1, scale * 1.2));
    const gi0 = Math.floor((x0 - M) / GLYPH_STEP), gi1 = Math.ceil((x0 + w + M) / GLYPH_STEP);
    const gj0 = Math.floor((y0 - M) / GLYPH_STEP), gj1 = Math.ceil((y0 + h + M) / GLYPH_STEP);
    for (let j = gj0; j <= gj1; j++) for (let i = gi0; i <= gi1; i++) {
      const r = new Rng(hashSeed(this.seed ^ 0x51f3, i * 73856093 + j * 19349663));
      const px = i * GLYPH_STEP + 8 + r.range(-7, 7), py = j * GLYPH_STEP + 8 + r.range(-7, 7);
      if (!clear(px, py, 10)) continue;
      const { e, m } = this.fieldFn(px, py);
      const bw = biomeWeights(data, e, m);
      const roll = r.next();
      ctx.strokeStyle = hexToRgba(INK, 0.36); ctx.lineWidth = lw;
      if (roll < bw[1] * 0.85) {
        const n = 1 + Math.floor(r.next() * 3);
        for (let t = 0; t < n; t++) {
          const tx = px + r.range(-5, 5), ty = py + r.range(-3, 3), s = r.range(3.5, 6);
          ctx.fillStyle = 'rgba(110,130,70,0.25)';
          ctx.beginPath(); ctx.arc(tx, ty - s, s * 0.8, 0, Math.PI * 2); ctx.fill();
          if (detailed) {
            ctx.beginPath(); ctx.arc(tx, ty - s, s * 0.8, Math.PI * 0.85, Math.PI * 2.15); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(tx, ty - s * 0.25); ctx.lineTo(tx, ty + s * 0.55); ctx.stroke();
          }
        }
      } else if (roll < bw[1] * 0.85 + bw[2] * 0.55) {
        const s = r.range(7, 12);
        ctx.beginPath(); ctx.arc(px, py + s * 0.6, s, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
        if (detailed) { ctx.strokeStyle = hexToRgba(INK, 0.18); ctx.beginPath(); ctx.arc(px + s * 0.35, py + s * 0.75, s * 0.7, Math.PI * 1.5, Math.PI * 1.9); ctx.stroke(); }
      } else if (detailed && roll < bw[1] * 0.85 + bw[2] * 0.55 + bw[3] * 0.45) {
        ctx.beginPath();
        for (let k = -1; k <= 1; k++) { ctx.moveTo(px + k * 2, py + 2); ctx.lineTo(px + k * 3, py - 2.5 - (k === 0 ? 1 : 0)); }
        ctx.stroke();
      } else if (detailed && roll < bw[1] * 0.85 + bw[2] * 0.55 + bw[3] * 0.45 + bw[0] * 0.12) {
        ctx.strokeStyle = hexToRgba(INK, 0.16);
        const a = r.range(-0.4, 0.4);
        for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.moveTo(px - 6, py + k * 3 + a * 6); ctx.lineTo(px + 6, py + k * 3 - a * 6); ctx.stroke(); }
      }
    }
    // rivers
    for (const rv of map.rivers) {
      if (!rv.points.some((p) => inR(p.x, p.y, 60))) continue;
      ctx.strokeStyle = hexToRgba(RIVER, 0.22); ctx.lineWidth = 10; ctx.beginPath(); smoothCurve(ctx, rv.points); ctx.stroke();
      ctx.strokeStyle = RIVER; ctx.lineWidth = Math.max(3, 1.6 / scale); ctx.beginPath(); smoothCurve(ctx, rv.points); ctx.stroke();
      if (detailed) { ctx.strokeStyle = hexToRgba(INK, 0.45); ctx.lineWidth = 0.7; ctx.beginPath(); smoothCurve(ctx, rv.points.map((p) => ({ x: p.x + 2.4, y: p.y + 1.6 }))); ctx.stroke(); }
    }
    // lakes: shallow sandy rim, water, ink shoreline, ripples
    if (this.lakes && this.lakeBoxes.some((b) => b.x1 > x0 - M && b.x0 < x0 + w + M && b.y1 > y0 - M && b.y0 < y0 + h + M)) {
      const L = this.lakes;
      ctx.strokeStyle = 'rgba(120,140,150,0.25)'; ctx.lineWidth = 9; ctx.stroke(L);
      ctx.fillStyle = WATER; ctx.fill(L);
      ctx.save(); ctx.clip(L);
      ctx.strokeStyle = 'rgba(234,222,190,0.55)'; ctx.lineWidth = 14; ctx.stroke(L);
      if (detailed) {
        ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 0.9;
        for (let j = Math.floor(y0 / 26); j <= Math.ceil((y0 + h) / 26); j++) for (let i = Math.floor(x0 / 30); i <= Math.ceil((x0 + w) / 30); i++) {
          const r = new Rng(hashSeed(this.seed ^ 0x1a4e, i * 48611 + j * 96769));
          const px = i * 30 + r.range(0, 22), py = j * 26 + r.range(0, 18);
          const cx = Math.floor(px / cs), cy = Math.floor(py / cs);
          if (cx < 1 || cy < 1 || cx >= map.gw - 1 || cy >= map.gh - 1) continue;
          if (map.water[cy * map.gw + cx] !== 1 || map.water[cy * map.gw + cx + 1] !== 1 || map.water[cy * map.gw + cx - 1] !== 1) continue;
          ctx.beginPath(); ctx.moveTo(px - 6, py); ctx.quadraticCurveTo(px - 3, py - 2.2, px, py); ctx.quadraticCurveTo(px + 3, py + 2.2, px + 6, py); ctx.stroke();
        }
      }
      ctx.restore();
      ctx.strokeStyle = hexToRgba(INK, 0.85); ctx.lineWidth = Math.max(1.2, 0.9 / scale); ctx.stroke(L);
    }
    // mountains, back to front
    const B2 = MapPainter.BUCKET, bwid = Math.ceil(map.width / B2);
    const list: Peak[] = [];
    for (let by = Math.floor((y0 - M) / B2); by <= Math.floor((y0 + h + M) / B2); by++) for (let bx = Math.floor((x0 - M) / B2); bx <= Math.floor((x0 + w + M) / B2); bx++) {
      const b = this.peakBuckets.get(by * bwid + bx); if (b) for (const p of b) if (inR(p.x, p.y, 25)) list.push(p);
    }
    list.sort((a, b) => a.y - b.y || a.x - b.x);
    for (const p of list) {
      const hgt = p.s * 1.15, wd = p.s, tipX = p.x + p.tip, tipY = p.y - hgt * 0.6, baseY = p.y + hgt * 0.4;
      ctx.fillStyle = '#efe3c4';
      ctx.beginPath(); ctx.moveTo(p.x - wd, baseY); ctx.lineTo(tipX, tipY); ctx.lineTo(tipX + wd * 0.15, baseY); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#cdb68c';
      ctx.beginPath(); ctx.moveTo(tipX + wd * 0.15, baseY); ctx.lineTo(tipX, tipY); ctx.lineTo(p.x + wd, baseY); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1.1, 0.8 / scale);
      ctx.beginPath(); ctx.moveTo(p.x - wd, baseY); ctx.lineTo(tipX, tipY); ctx.lineTo(p.x + wd, baseY); ctx.stroke();
      if (detailed) {
        ctx.lineWidth = 0.6; ctx.strokeStyle = hexToRgba(INK, 0.6);
        for (let k = 1; k <= 3; k++) { const t = k / 4; ctx.beginPath(); ctx.moveTo(tipX + wd * t * 0.55, tipY + hgt * t); ctx.lineTo(tipX + wd * t * 0.25, baseY); ctx.stroke(); }
        if (p.s > 13) {
          ctx.fillStyle = '#faf6ea';
          ctx.beginPath(); ctx.moveTo(tipX, tipY); ctx.lineTo(tipX - wd * 0.22, tipY + hgt * 0.22); ctx.lineTo(tipX - wd * 0.05, tipY + hgt * 0.17); ctx.lineTo(tipX + wd * 0.12, tipY + hgt * 0.24); ctx.closePath(); ctx.fill();
          ctx.strokeStyle = hexToRgba(INK, 0.7); ctx.stroke();
        }
      }
    }
    // compass rose and scale bar, inked into the parchment
    const cr = { x: 330, y: 330, r: 190 };
    if (inR(cr.x, cr.y, cr.r + 40)) {
      ctx.strokeStyle = hexToRgba(INK, 0.55); ctx.fillStyle = hexToRgba(INK, 0.5); ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(cr.x, cr.y, cr.r, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(cr.x, cr.y, cr.r * 0.86, 0, Math.PI * 2); ctx.setLineDash([4, 6]); ctx.stroke(); ctx.setLineDash([]);
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2, len = k % 4 === 0 ? 1 : k % 2 === 0 ? 0.62 : 0.4;
        const tipX = cr.x + Math.sin(a) * cr.r * len, tipY = cr.y - Math.cos(a) * cr.r * len;
        const wA = a + Math.PI / 2, wid = cr.r * (k % 4 === 0 ? 0.11 : 0.07);
        ctx.beginPath(); ctx.moveTo(tipX, tipY); ctx.lineTo(cr.x + Math.sin(wA) * wid, cr.y - Math.cos(wA) * wid); ctx.lineTo(cr.x - Math.sin(wA) * wid, cr.y + Math.cos(wA) * wid); ctx.closePath();
        ctx.fillStyle = k === 0 ? 'rgba(170,60,50,0.7)' : k % 4 === 0 ? hexToRgba(INK, 0.55) : hexToRgba(INK, 0.25);
        ctx.fill(); ctx.stroke();
      }
      ctx.fillStyle = hexToRgba(INK, 0.75); ctx.font = `italic 44px 'IM Fell English', Georgia, serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('N', cr.x, cr.y - cr.r - 30);
    }
    const sb = { x: 140, y: map.height - 130, len: 1000 };
    if (inR(sb.x + sb.len / 2, sb.y, sb.len)) {
      ctx.strokeStyle = hexToRgba(INK, 0.7); ctx.lineWidth = 2;
      for (let k = 0; k < 4; k++) { ctx.fillStyle = k % 2 ? 'rgba(236,222,186,0.8)' : hexToRgba(INK, 0.6); ctx.fillRect(sb.x + (k * sb.len) / 4, sb.y, sb.len / 4, 14); }
      ctx.strokeRect(sb.x, sb.y, sb.len, 14);
      ctx.fillStyle = hexToRgba(INK, 0.75); ctx.font = `italic 34px 'IM Fell English', Georgia, serif`; ctx.textAlign = 'center';
      ctx.fillText('mille passi', sb.x + sb.len / 2, sb.y + 50);
    }
    // vignette + frame
    const vg = ctx.createRadialGradient(map.width / 2, map.height / 2, Math.min(map.width, map.height) * 0.35, map.width / 2, map.height / 2, Math.max(map.width, map.height) * 0.72);
    vg.addColorStop(0, 'rgba(90,60,30,0)'); vg.addColorStop(1, 'rgba(90,60,30,0.22)');
    ctx.fillStyle = vg; ctx.fillRect(x0, y0, w, h);
    ctx.strokeStyle = INK; ctx.lineWidth = Math.max(4, 2 / scale); ctx.strokeRect(5, 5, map.width - 10, map.height - 10);
    ctx.lineWidth = Math.max(1.2, 1 / scale); ctx.strokeRect(13, 13, map.width - 26, map.height - 26);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
}

/** Low-resolution overview of the whole map plus on-demand sharp tiles (bounded LRU cache). */
export class TiledMap {
  painter: MapPainter;
  overview: HTMLCanvasElement;
  overviewScale: number;
  private tiles = new Map<string, { cv: HTMLCanvasElement; version: number }>();
  private pool: HTMLCanvasElement[] = [];
  /** Extra layer baked into sharp tiles (borders); bump `overlayVersion` to repaint tiles lazily. */
  overlay: ((ctx: CanvasRenderingContext2D, scale: number) => void) | null = null;
  overlayVersion = 0;

  constructor(public map: StaticMap, seed: number, data: GameData) {
    this.painter = new MapPainter(map, seed, data);
    this.overviewScale = Math.min(2048 / map.width, 2048 / map.height);
    this.overview = document.createElement('canvas');
    this.overview.width = Math.round(map.width * this.overviewScale); this.overview.height = Math.round(map.height * this.overviewScale);
    this.painter.paint(this.overview.getContext('2d')!, 0, 0, map.width, map.height, this.overviewScale);
  }

  private paintTile(cv: HTMLCanvasElement, tx: number, ty: number) {
    const c = cv.getContext('2d')!;
    this.painter.paint(c, tx * TILE, ty * TILE, TILE, TILE, TILE_SCALE);
    if (this.overlay) {
      c.setTransform(TILE_SCALE, 0, 0, TILE_SCALE, -tx * TILE * TILE_SCALE, -ty * TILE * TILE_SCALE);
      this.overlay(c, TILE_SCALE);
      c.setTransform(1, 0, 0, 1, 0, 0);
    }
  }

  /** Returns a tile (possibly stale). Builds missing tiles, then refreshes stale ones, while `build` allows. */
  private tile(tx: number, ty: number, build: boolean): HTMLCanvasElement | null {
    const key = `${tx},${ty}`;
    const t = this.tiles.get(key);
    if (t) {
      this.tiles.delete(key); this.tiles.set(key, t);
      if (t.version !== this.overlayVersion && build) { this.paintTile(t.cv, tx, ty); t.version = this.overlayVersion; }
      return t.cv;
    }
    if (!build) return null;
    let cv = this.pool.pop();
    if (!cv) { cv = document.createElement('canvas'); cv.width = Math.round(TILE * TILE_SCALE); cv.height = Math.round(TILE * TILE_SCALE); }
    this.paintTile(cv, tx, ty);
    this.tiles.set(key, { cv, version: this.overlayVersion });
    while (this.tiles.size > MAX_TILES) {
      const oldest = this.tiles.keys().next().value as string;
      this.pool.push(this.tiles.get(oldest)!.cv); this.tiles.delete(oldest);
    }
    return cv;
  }

  isStale(tx: number, ty: number): boolean { const t = this.tiles.get(`${tx},${ty}`); return !t || t.version !== this.overlayVersion; }

  /**
   * Draws the visible world rect into ctx (screen transform already applied by the caller via toScreen).
   * Returns false while some sharp tiles are still missing (they are built a few per call).
   */
  draw(ctx: CanvasRenderingContext2D, view: { x0: number; y0: number; x1: number; y1: number }, toScreen: (p: Vec) => Vec, pxPerUnit: number, budgetMs: number): { complete: boolean; tiled: boolean } {
    const { map } = this;
    const sx = Math.max(0, view.x0), sy = Math.max(0, view.y0), ex = Math.min(map.width, view.x1), ey = Math.min(map.height, view.y1);
    if (ex <= sx || ey <= sy) return { complete: true, tiled: false };
    const d0 = toScreen({ x: sx, y: sy }), d1 = toScreen({ x: ex, y: ey });
    ctx.imageSmoothingEnabled = true;
    const os = this.overviewScale;
    const drawOverview = () => ctx.drawImage(this.overview, sx * os, sy * os, (ex - sx) * os, (ey - sy) * os, d0.x, d0.y, d1.x - d0.x, d1.y - d0.y);
    if (pxPerUnit <= os * 1.6) { drawOverview(); return { complete: true, tiled: false }; }
    const tx0 = Math.floor(sx / TILE), tx1 = Math.floor((ex - 1e-6) / TILE), ty0 = Math.floor(sy / TILE), ty1 = Math.floor((ey - 1e-6) / TILE);
    const t0 = performance.now();
    const ready: [number, number, HTMLCanvasElement][] = [];
    let complete = true;
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      const stale = this.isStale(tx, ty);
      const t = this.tile(tx, ty, performance.now() - t0 < budgetMs);
      if (t) ready.push([tx, ty, t]); else complete = false;
      if (stale && this.isStale(tx, ty)) complete = false;
    }
    if (!complete) drawOverview(); // blurry fallback only while sharp tiles are still being painted
    for (const [tx, ty, t] of ready) {
      const a = toScreen({ x: tx * TILE, y: ty * TILE }), b = toScreen({ x: (tx + 1) * TILE, y: (ty + 1) * TILE });
      ctx.drawImage(t, a.x, a.y, b.x - a.x + 0.6, b.y - a.y + 0.6); // slight overlap hides seams
    }
    return { complete, tiled: true };
  }
}
