import { INK, PAPER, hexToRgba } from './palette';

type Ctx = CanvasRenderingContext2D;

function base(ctx: Ctx, s: number) {
  ctx.lineWidth = Math.max(1, s * 0.09);
  ctx.strokeStyle = INK;
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
}

export function drawTent(ctx: Ctx, x: number, y: number, s: number, color: string) {
  base(ctx, s);
  ctx.fillStyle = hexToRgba(color, 0.85);
  ctx.beginPath(); ctx.moveTo(x - s * 0.6, y + s * 0.4); ctx.lineTo(x, y - s * 0.55); ctx.lineTo(x + s * 0.6, y + s * 0.4); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = PAPER;
  ctx.beginPath(); ctx.moveTo(x - s * 0.15, y + s * 0.4); ctx.lineTo(x, y - s * 0.05); ctx.lineTo(x + s * 0.15, y + s * 0.4); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x, y - s * 0.55); ctx.lineTo(x, y - s * 0.8); ctx.stroke();
}

export function drawHouse(ctx: Ctx, x: number, y: number, s: number, color: string) {
  base(ctx, s);
  ctx.fillStyle = PAPER;
  ctx.beginPath(); ctx.rect(x - s * 0.45, y - s * 0.1, s * 0.9, s * 0.55); ctx.fill(); ctx.stroke();
  ctx.fillStyle = hexToRgba(color, 0.9);
  ctx.beginPath(); ctx.moveTo(x - s * 0.6, y - s * 0.05); ctx.lineTo(x, y - s * 0.6); ctx.lineTo(x + s * 0.6, y - s * 0.05); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.rect(x - s * 0.1, y + s * 0.15, s * 0.2, s * 0.3); ctx.stroke();
}

function tower(ctx: Ctx, x: number, yb: number, w: number, h: number, color: string, s: number) {
  ctx.fillStyle = PAPER;
  ctx.beginPath(); ctx.rect(x - w / 2, yb - h, w, h); ctx.fill(); ctx.stroke();
  ctx.fillStyle = hexToRgba(color, 0.9);
  ctx.beginPath(); ctx.moveTo(x - w * 0.65, yb - h); ctx.lineTo(x, yb - h - s * 0.35); ctx.lineTo(x + w * 0.65, yb - h); ctx.closePath(); ctx.fill(); ctx.stroke();
}

export function drawCity(ctx: Ctx, x: number, y: number, s: number, color: string, capital: boolean) {
  base(ctx, s);
  const yb = y + s * 0.45;
  tower(ctx, x - s * 0.42, yb, s * 0.32, s * 0.65, color, s);
  tower(ctx, x + s * 0.42, yb, s * 0.32, s * 0.65, color, s);
  tower(ctx, x, yb, s * 0.38, s * 0.95, color, s);
  if (capital) {
    ctx.fillStyle = '#d8b23a';
    ctx.beginPath();
    const cy = y - s * 0.95;
    ctx.moveTo(x - s * 0.22, cy + s * 0.12); ctx.lineTo(x - s * 0.22, cy - s * 0.05); ctx.lineTo(x - s * 0.11, cy + s * 0.04);
    ctx.lineTo(x, cy - s * 0.1); ctx.lineTo(x + s * 0.11, cy + s * 0.04); ctx.lineTo(x + s * 0.22, cy - s * 0.05); ctx.lineTo(x + s * 0.22, cy + s * 0.12);
    ctx.closePath(); ctx.fill(); ctx.stroke();
  }
}

export function drawCastle(ctx: Ctx, x: number, y: number, s: number, color: string, capital: boolean) {
  base(ctx, s);
  const yb = y + s * 0.45;
  ctx.fillStyle = PAPER;
  ctx.beginPath(); ctx.rect(x - s * 0.5, yb - s * 0.55, s, s * 0.55); ctx.fill(); ctx.stroke();
  // battlements
  ctx.beginPath();
  for (let k = 0; k < 4; k++) ctx.rect(x - s * 0.5 + k * s * 0.27, yb - s * 0.68, s * 0.14, s * 0.13);
  ctx.fill(); ctx.stroke();
  for (const dx of [-0.55, 0.55]) {
    ctx.fillStyle = PAPER;
    ctx.beginPath(); ctx.rect(x + dx * s - s * 0.15, yb - s * 0.95, s * 0.3, s * 0.95); ctx.fill(); ctx.stroke();
    ctx.fillStyle = hexToRgba(color, 0.9);
    ctx.beginPath(); ctx.rect(x + dx * s - s * 0.17, yb - s * 1.07, s * 0.34, s * 0.12); ctx.fill(); ctx.stroke();
  }
  ctx.fillStyle = INK;
  ctx.beginPath(); ctx.arc(x, yb, s * 0.14, Math.PI, 0); ctx.fill();
  ctx.fillStyle = hexToRgba(color, 0.95);
  ctx.beginPath(); ctx.moveTo(x, yb - s * 0.7); ctx.lineTo(x, yb - s * 1.15); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x, yb - s * 1.15); ctx.lineTo(x + s * 0.3, yb - s * 1.05); ctx.lineTo(x, yb - s * 0.95); ctx.fill(); ctx.stroke();
  if (capital) { ctx.fillStyle = '#d8b23a'; ctx.beginPath(); ctx.arc(x, yb - s * 0.32, s * 0.09, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
}

export function drawRuin(ctx: Ctx, x: number, y: number, s: number, burning: boolean, t: number) {
  base(ctx, s);
  ctx.strokeStyle = hexToRgba(INK, 0.8);
  ctx.beginPath();
  ctx.moveTo(x - s * 0.5, y + s * 0.4); ctx.lineTo(x - s * 0.5, y - s * 0.1); ctx.lineTo(x - s * 0.35, y - s * 0.25); ctx.lineTo(x - s * 0.25, y - s * 0.05);
  ctx.moveTo(x + s * 0.1, y + s * 0.4); ctx.lineTo(x + s * 0.1, y - s * 0.3); ctx.lineTo(x + s * 0.3, y - s * 0.1); ctx.lineTo(x + s * 0.45, y + s * 0.4);
  ctx.moveTo(x - s * 0.65, y + s * 0.42); ctx.lineTo(x + s * 0.65, y + s * 0.42);
  ctx.stroke();
  if (burning) {
    for (let k = 0; k < 3; k++) {
      const fx = x + (k - 1) * s * 0.35, flick = Math.sin(t * 9 + k * 2) * s * 0.08;
      const h = s * (0.55 + 0.15 * Math.sin(t * 6 + k));
      ctx.fillStyle = 'rgba(220,90,30,0.85)';
      ctx.beginPath(); ctx.moveTo(fx - s * 0.14, y + s * 0.3); ctx.quadraticCurveTo(fx - s * 0.18 + flick, y - h * 0.4, fx + flick, y - h);
      ctx.quadraticCurveTo(fx + s * 0.18 + flick, y - h * 0.4, fx + s * 0.14, y + s * 0.3); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(250,200,60,0.9)';
      ctx.beginPath(); ctx.arc(fx, y + s * 0.15, s * 0.08, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(60,50,40,0.18)';
    ctx.beginPath(); ctx.arc(x + Math.sin(t) * s * 0.2, y - s * 1.2 - (t * 10) % (s * 0.6), s * 0.35, 0, Math.PI * 2); ctx.fill();
  }
}

export function drawFlag(ctx: Ctx, x: number, y: number, s: number, color: string, routing: boolean) {
  base(ctx, s);
  const tilt = routing ? 0.5 : 0;
  ctx.save(); ctx.translate(x, y); ctx.rotate(tilt);
  ctx.beginPath(); ctx.moveTo(0, s * 0.35); ctx.lineTo(0, -s * 0.75); ctx.stroke();
  ctx.fillStyle = routing ? hexToRgba(color, 0.45) : color;
  ctx.beginPath(); ctx.moveTo(0, -s * 0.75); ctx.quadraticCurveTo(s * 0.35, -s * 0.85, s * 0.7, -s * 0.65); ctx.lineTo(s * 0.7, -s * 0.25);
  ctx.quadraticCurveTo(s * 0.35, -s * 0.45, 0, -s * 0.35); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
  // shield-shaped base (soldiers)
  ctx.fillStyle = PAPER;
  ctx.beginPath(); ctx.ellipse(x, y + s * 0.35, s * 0.32, s * 0.12, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
}

export function drawSwords(ctx: Ctx, x: number, y: number, s: number) {
  base(ctx, s);
  ctx.lineWidth = Math.max(1.5, s * 0.12);
  for (const sgn of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(x - sgn * s * 0.5, y + s * 0.5); ctx.lineTo(x + sgn * s * 0.45, y - s * 0.45); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - sgn * s * 0.42 - s * 0.12, y + s * 0.25); ctx.lineTo(x - sgn * s * 0.2 - s * 0.0, y + s * 0.47); ctx.stroke();
  }
}

export function drawFoodIcon(ctx: Ctx, x: number, y: number, s: number, low: boolean) {
  ctx.lineWidth = Math.max(1, s * 0.12);
  ctx.strokeStyle = low ? '#c0392b' : INK;
  ctx.fillStyle = low ? '#e74c3c' : '#c8a24a';
  ctx.beginPath(); ctx.ellipse(x, y, s * 0.22, s * 0.38, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x, y + s * 0.38); ctx.lineTo(x, y + s * 0.6); ctx.stroke();
}

export function bar(ctx: Ctx, x: number, y: number, w: number, h: number, frac: number, color: string) {
  ctx.fillStyle = 'rgba(43,33,24,0.25)'; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = color; ctx.fillRect(x, y, w * Math.max(0, Math.min(1, frac)), h);
  ctx.strokeStyle = INK; ctx.lineWidth = 0.8; ctx.strokeRect(x, y, w, h);
}

export function moraleColor(m: number): string {
  if (m >= 60) return '#4f8f4a';
  if (m >= 35) return '#c9a227';
  return '#b8463f';
}
