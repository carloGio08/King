import type { Renderer } from './renderer';
import { INK } from './palette';

export class Minimap {
  ctx: CanvasRenderingContext2D;
  base: HTMLCanvasElement;
  scale = 1;
  constructor(public canvas: HTMLCanvasElement, private r: Renderer) {
    this.ctx = canvas.getContext('2d')!;
    const { width, height } = r.world.map;
    const cssW = canvas.clientWidth || 180;
    this.scale = cssW / width;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(height * this.scale * dpr);
    canvas.style.height = `${Math.round(height * this.scale)}px`;
    this.base = document.createElement('canvas');
    this.base.width = canvas.width; this.base.height = canvas.height;
    this.base.getContext('2d')!.drawImage(r.mapCanvas, 0, 0, this.base.width, this.base.height);
  }
  /** Converts a minimap pixel (CSS) to world coordinates. */
  toWorld(px: number, py: number) { return { x: px / this.scale, y: py / this.scale }; }
  draw() {
    const { ctx, canvas, r } = this;
    const w = r.world;
    const dpr = canvas.width / (canvas.clientWidth || 180);
    const s = this.scale * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.base, 0, 0);
    if (r.borders.ownerCanvas) { ctx.imageSmoothingEnabled = true; ctx.drawImage(r.borders.ownerCanvas, 0, 0, canvas.width, canvas.height); }
    for (const st of w.state.settlements) {
      ctx.fillStyle = st.owner !== null ? w.state.nations[st.owner].color : '#6b5a45';
      const size = st.type === 'city' || st.type === 'castle' ? 3 : 2;
      ctx.fillRect(st.x * s - size * dpr / 2, st.y * s - size * dpr / 2, size * dpr, size * dpr);
    }
    for (const a of w.state.armies) {
      if (a.status === 'garrison') continue;
      ctx.fillStyle = w.state.nations[a.nation].color; ctx.strokeStyle = INK; ctx.lineWidth = 0.5 * dpr;
      ctx.beginPath(); ctx.arc(a.x * s, a.y * s, 2.2 * dpr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    for (const b of w.state.battles) { ctx.fillStyle = '#b8463f'; ctx.beginPath(); ctx.arc(b.x * s, b.y * s, 3.5 * dpr, 0, Math.PI * 2); ctx.fill(); }
    const cam = r.camera;
    const tl = cam.toWorld({ x: 0, y: 0 }), br = cam.toWorld({ x: cam.width, y: cam.height });
    ctx.strokeStyle = INK; ctx.lineWidth = 1.5 * dpr;
    ctx.strokeRect(tl.x * s, tl.y * s, (br.x - tl.x) * s, (br.y - tl.y) * s);
  }
}
