import { INK, hexToRgba } from './palette';

/**
 * Settlement and army symbols drawn like the terrain: thin sepia ink, parchment fills,
 * hatching for shade, and the nation colour as a watercolour wash rather than flat paint.
 */
type Ctx = CanvasRenderingContext2D;

const WALL = '#f2e7cc';
const WALL_SHADE = '#ddcba2';
export const SEPIA = '#3a2a1c';

function ink(ctx: Ctx, s: number, alpha = 1) {
  ctx.lineWidth = Math.max(0.8, s * 0.045);
  ctx.strokeStyle = alpha === 1 ? SEPIA : hexToRgba(SEPIA, alpha);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
}

/** Soft watercolour wash of the owner's colour under a symbol. */
export function wash(ctx: Ctx, x: number, y: number, r: number, color: string, a = 0.32) {
  const g = ctx.createRadialGradient(x, y, r * 0.1, x, y, r);
  g.addColorStop(0, hexToRgba(color, a)); g.addColorStop(0.7, hexToRgba(color, a * 0.45)); g.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.72, 0, 0, Math.PI * 2); ctx.fill();
}

function hatch(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, gap: number) {
  ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
  ctx.beginPath();
  for (let t = x0 - (y1 - y0); t < x1; t += gap) { ctx.moveTo(t, y1); ctx.lineTo(t + (y1 - y0), y0); }
  ctx.stroke(); ctx.restore();
}

/** One small house: wall, tinted roof with hatching, door. (x, yb) = bottom centre. */
function house(ctx: Ctx, x: number, yb: number, w: number, color: string) {
  const h = w * 0.55;
  ctx.fillStyle = WALL; ctx.beginPath(); ctx.rect(x - w / 2, yb - h, w, h); ctx.fill(); ctx.stroke();
  ctx.fillStyle = WALL_SHADE; ctx.fillRect(x + w * 0.15, yb - h + 0.5, w * 0.35 - 0.5, h - 1);
  ctx.fillStyle = hexToRgba(color, 0.78);
  ctx.beginPath(); ctx.moveTo(x - w * 0.62, yb - h); ctx.lineTo(x, yb - h - w * 0.5); ctx.lineTo(x + w * 0.62, yb - h); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.save(); ctx.strokeStyle = hexToRgba(SEPIA, 0.45); ctx.lineWidth *= 0.6;
  ctx.beginPath(); ctx.moveTo(x - w * 0.62, yb - h); ctx.lineTo(x, yb - h - w * 0.5); ctx.lineTo(x + w * 0.62, yb - h); ctx.closePath(); ctx.clip();
  hatch(ctx, x, yb - h - w * 0.5, x + w * 0.62, yb - h, Math.max(1.6, w * 0.14)); ctx.restore();
  ctx.beginPath(); ctx.moveTo(x - w * 0.08, yb); ctx.lineTo(x - w * 0.08, yb - h * 0.45); ctx.lineTo(x + w * 0.08, yb - h * 0.45); ctx.lineTo(x + w * 0.08, yb); ctx.stroke();
}

function tower(ctx: Ctx, x: number, yb: number, w: number, h: number, color: string, pennant: boolean) {
  ctx.fillStyle = WALL; ctx.beginPath(); ctx.rect(x - w / 2, yb - h, w, h); ctx.fill(); ctx.stroke();
  ctx.save(); ctx.strokeStyle = hexToRgba(SEPIA, 0.4); ctx.lineWidth *= 0.6; hatch(ctx, x + w * 0.1, yb - h, x + w / 2, yb, Math.max(1.5, w * 0.22)); ctx.restore();
  ctx.fillStyle = hexToRgba(color, 0.8);
  ctx.beginPath(); ctx.moveTo(x - w * 0.68, yb - h); ctx.lineTo(x, yb - h - w * 0.95); ctx.lineTo(x + w * 0.68, yb - h); ctx.closePath(); ctx.fill(); ctx.stroke();
  if (pennant) {
    const top = yb - h - w * 0.95;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top - w * 0.7); ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(x, top - w * 0.7); ctx.quadraticCurveTo(x + w * 0.5, top - w * 0.75, x + w * 0.85, top - w * 0.55); ctx.lineTo(x, top - w * 0.42); ctx.closePath(); ctx.fill(); ctx.stroke();
  }
}

export function drawCamp(ctx: Ctx, x: number, y: number, s: number, color: string) {
  wash(ctx, x, y + s * 0.1, s * 0.75, color, 0.22);
  ink(ctx, s);
  for (const [dx, sc] of [[-0.28, 0.8], [0.25, 1]] as const) {
    const w = s * 0.42 * sc, bx = x + dx * s, by = y + s * 0.3;
    ctx.fillStyle = hexToRgba(color, 0.55);
    ctx.beginPath(); ctx.moveTo(bx - w, by); ctx.lineTo(bx, by - w * 1.15); ctx.lineTo(bx + w, by); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(bx, by - w * 1.15); ctx.lineTo(bx - w * 0.15, by); ctx.stroke();
  }
  ctx.fillStyle = 'rgba(200,110,40,0.8)'; ctx.beginPath(); ctx.arc(x, y + s * 0.38, s * 0.05, 0, Math.PI * 2); ctx.fill();
}

export function drawVillage(ctx: Ctx, x: number, y: number, s: number, color: string) {
  wash(ctx, x, y, s * 0.85, color);
  ink(ctx, s);
  house(ctx, x - s * 0.3, y + s * 0.05, s * 0.34, color);
  house(ctx, x + s * 0.28, y + s * 0.02, s * 0.3, color);
  house(ctx, x, y + s * 0.32, s * 0.4, color);
}

export function drawCity(ctx: Ctx, x: number, y: number, s: number, color: string, capital: boolean) {
  wash(ctx, x, y, s * 0.95, color);
  ink(ctx, s);
  // ring wall
  const wy = y + s * 0.32;
  ctx.fillStyle = WALL;
  ctx.beginPath(); ctx.ellipse(x, wy, s * 0.62, s * 0.2, 0, 0, Math.PI); ctx.lineTo(x - s * 0.62, wy - s * 0.12); ctx.ellipse(x, wy - s * 0.12, s * 0.62, s * 0.2, 0, Math.PI, 0, true); ctx.closePath(); ctx.fill(); ctx.stroke();
  house(ctx, x - s * 0.3, y + s * 0.12, s * 0.26, color);
  house(ctx, x + s * 0.32, y + s * 0.14, s * 0.24, color);
  tower(ctx, x - s * 0.56, wy, s * 0.15, s * 0.32, color, false);
  tower(ctx, x + s * 0.56, wy, s * 0.15, s * 0.32, color, false);
  tower(ctx, x, y + s * 0.18, s * 0.2, s * 0.55, color, true);
  if (capital) crown(ctx, x - s * 0.02, y - s * 0.72, s * 0.22);
}

export function drawCastle(ctx: Ctx, x: number, y: number, s: number, color: string, capital: boolean) {
  wash(ctx, x, y, s * 0.95, color);
  ink(ctx, s);
  const yb = y + s * 0.4;
  // curtain wall with crenellations
  ctx.fillStyle = WALL; ctx.beginPath(); ctx.rect(x - s * 0.5, yb - s * 0.42, s, s * 0.42); ctx.fill(); ctx.stroke();
  ctx.save(); ctx.strokeStyle = hexToRgba(SEPIA, 0.4); ctx.lineWidth *= 0.6; hatch(ctx, x + s * 0.1, yb - s * 0.42, x + s * 0.5, yb, Math.max(1.6, s * 0.06)); ctx.restore();
  ctx.fillStyle = WALL;
  for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.rect(x - s * 0.5 + k * s * 0.22, yb - s * 0.52, s * 0.11, s * 0.1); ctx.fill(); ctx.stroke(); }
  // keep
  ctx.beginPath(); ctx.rect(x - s * 0.17, yb - s * 0.85, s * 0.34, s * 0.45); ctx.fill(); ctx.stroke();
  for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.rect(x - s * 0.17 + k * s * 0.13, yb - s * 0.94, s * 0.08, s * 0.09); ctx.fill(); ctx.stroke(); }
  tower(ctx, x - s * 0.55, yb, s * 0.2, s * 0.62, color, false);
  tower(ctx, x + s * 0.55, yb, s * 0.2, s * 0.62, color, false);
  // gate + banner
  ctx.fillStyle = hexToRgba(SEPIA, 0.85); ctx.beginPath(); ctx.arc(x, yb, s * 0.1, Math.PI, 0); ctx.lineTo(x + s * 0.1, yb); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(x, yb - s * 0.94); ctx.lineTo(x, yb - s * 1.25); ctx.stroke();
  ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(x, yb - s * 1.25); ctx.lineTo(x + s * 0.28, yb - s * 1.15); ctx.lineTo(x, yb - s * 1.05); ctx.closePath(); ctx.fill(); ctx.stroke();
  if (capital) crown(ctx, x - s * 0.32, yb - s * 1.2, s * 0.2);
}

function crown(ctx: Ctx, x: number, y: number, s: number) {
  ctx.fillStyle = '#d6ad42';
  ctx.beginPath();
  ctx.moveTo(x - s, y + s * 0.5); ctx.lineTo(x - s, y - s * 0.2); ctx.lineTo(x - s * 0.5, y + s * 0.15); ctx.lineTo(x, y - s * 0.5);
  ctx.lineTo(x + s * 0.5, y + s * 0.15); ctx.lineTo(x + s, y - s * 0.2); ctx.lineTo(x + s, y + s * 0.5); ctx.closePath(); ctx.fill(); ctx.stroke();
}

export function drawRuin(ctx: Ctx, x: number, y: number, s: number, burning: boolean, t: number) {
  ink(ctx, s, 0.85);
  ctx.fillStyle = 'rgba(120,100,80,0.18)'; ctx.beginPath(); ctx.ellipse(x, y + s * 0.35, s * 0.6, s * 0.16, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x - s * 0.5, y + s * 0.4); ctx.lineTo(x - s * 0.5, y - s * 0.1); ctx.lineTo(x - s * 0.36, y - s * 0.24); ctx.lineTo(x - s * 0.26, y - s * 0.04); ctx.lineTo(x - s * 0.26, y + s * 0.4);
  ctx.moveTo(x + s * 0.06, y + s * 0.4); ctx.lineTo(x + s * 0.06, y - s * 0.3); ctx.lineTo(x + s * 0.24, y - s * 0.12); ctx.lineTo(x + s * 0.4, y - s * 0.02); ctx.lineTo(x + s * 0.4, y + s * 0.4);
  ctx.stroke();
  for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.arc(x - s * 0.15 + k * s * 0.12, y + s * 0.38, s * 0.03, 0, Math.PI * 2); ctx.stroke(); }
  if (burning) {
    for (let k = 0; k < 3; k++) {
      const fx = x + (k - 1) * s * 0.3, flick = Math.sin(t * 9 + k * 2) * s * 0.06, h = s * (0.5 + 0.12 * Math.sin(t * 6 + k));
      ctx.fillStyle = 'rgba(205,90,35,0.75)';
      ctx.beginPath(); ctx.moveTo(fx - s * 0.12, y + s * 0.3); ctx.quadraticCurveTo(fx - s * 0.15 + flick, y - h * 0.4, fx + flick, y - h);
      ctx.quadraticCurveTo(fx + s * 0.15 + flick, y - h * 0.4, fx + s * 0.12, y + s * 0.3); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(245,190,70,0.85)'; ctx.beginPath(); ctx.arc(fx, y + s * 0.16, s * 0.06, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(70,60,50,0.16)';
    ctx.beginPath(); ctx.arc(x + Math.sin(t) * s * 0.2, y - s * 1.1 - ((t * 10) % (s * 0.6)), s * 0.32, 0, Math.PI * 2); ctx.fill();
  }
}

/** Army: a hand-inked banner over a little block of spears whose size grows with the soldiers. */
export function drawArmyMark(ctx: Ctx, x: number, y: number, s: number, color: string, soldiers: number, routing: boolean) {
  wash(ctx, x, y + s * 0.15, s * 0.7, color, routing ? 0.12 : 0.28);
  ink(ctx, s);
  const n = Math.max(3, Math.min(9, Math.round(Math.log2(Math.max(2, soldiers / 25)) + 1)));
  const rows = n > 5 ? 2 : 1, perRow = Math.ceil(n / rows);
  for (let r = 0; r < rows; r++) for (let i = 0; i < perRow; i++) {
    if (r * perRow + i >= n) break;
    const px = x - s * 0.4 + (i + (r ? 0.5 : 0)) * (s * 0.8 / perRow), py = y + s * (0.42 - r * 0.14);
    const lean = routing ? 0.5 : 0.1;
    ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + s * lean * 0.6, py - s * 0.48); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(px - s * 0.035, py - s * 0.08); ctx.lineTo(px + s * 0.035, py - s * 0.08); ctx.stroke();
  }
  ctx.save(); ctx.translate(x - s * 0.05, y + s * 0.2); ctx.rotate(routing ? 0.55 : 0);
  ctx.lineWidth = Math.max(1, s * 0.06);
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -s * 0.95); ctx.stroke();
  ctx.lineWidth = Math.max(0.8, s * 0.045);
  ctx.fillStyle = routing ? hexToRgba(color, 0.4) : hexToRgba(color, 0.92);
  ctx.beginPath(); ctx.moveTo(0, -s * 0.95); ctx.quadraticCurveTo(s * 0.32, -s * 1.02, s * 0.62, -s * 0.9);
  ctx.lineTo(s * 0.45, -s * 0.75); ctx.lineTo(s * 0.62, -s * 0.58); ctx.quadraticCurveTo(s * 0.32, -s * 0.66, 0, -s * 0.58); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
}

export function drawSwords(ctx: Ctx, x: number, y: number, s: number) {
  ink(ctx, s);
  ctx.lineWidth = Math.max(1.4, s * 0.09);
  for (const sgn of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(x - sgn * s * 0.45, y + s * 0.45); ctx.lineTo(x + sgn * s * 0.42, y - s * 0.42); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - sgn * s * 0.42, y + s * 0.18); ctx.lineTo(x - sgn * s * 0.18, y + s * 0.42); ctx.stroke();
  }
}

export function drawGrain(ctx: Ctx, x: number, y: number, s: number, low: boolean) {
  ctx.lineWidth = Math.max(0.9, s * 0.1);
  ctx.strokeStyle = low ? '#b3392f' : hexToRgba(SEPIA, 0.85);
  ctx.beginPath(); ctx.moveTo(x, y + s * 0.5); ctx.lineTo(x, y - s * 0.45); ctx.stroke();
  for (let k = 0; k < 3; k++) {
    const yy = y - s * 0.3 + k * s * 0.22;
    ctx.beginPath(); ctx.ellipse(x - s * 0.14, yy, s * 0.1, s * 0.05, -0.6, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(x + s * 0.14, yy, s * 0.1, s * 0.05, 0.6, 0, Math.PI * 2); ctx.stroke();
  }
}

/** Thin inked gauge (morale, progress). */
export function bar(ctx: Ctx, x: number, y: number, w: number, h: number, frac: number, color: string) {
  ctx.fillStyle = 'rgba(58,42,28,0.15)'; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = color; ctx.fillRect(x, y, w * Math.max(0, Math.min(1, frac)), h);
  ctx.strokeStyle = hexToRgba(SEPIA, 0.8); ctx.lineWidth = 0.7; ctx.strokeRect(x, y, w, h);
}

export function moraleColor(m: number): string {
  if (m >= 60) return '#5d8a4e';
  if (m >= 35) return '#c29a2e';
  return '#b3463c';
}

export { INK };
