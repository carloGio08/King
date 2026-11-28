import type { Vec } from '../sim/types';

export class Camera {
  x = 0; y = 0; zoom = 0.5;
  minZoom = 0.2; maxZoom = 2.5;
  width = 1; height = 1;
  constructor(public worldW: number, public worldH: number) { this.x = worldW / 2; this.y = worldH / 2; }
  resize(w: number, h: number) {
    this.width = w; this.height = h;
    this.minZoom = Math.min(w / this.worldW, h / this.worldH) * 0.9;
    this.clamp();
  }
  toScreen(p: Vec): Vec { return { x: (p.x - this.x) * this.zoom + this.width / 2, y: (p.y - this.y) * this.zoom + this.height / 2 }; }
  toWorld(p: Vec): Vec { return { x: (p.x - this.width / 2) / this.zoom + this.x, y: (p.y - this.height / 2) / this.zoom + this.y }; }
  pan(dx: number, dy: number) { this.x -= dx / this.zoom; this.y -= dy / this.zoom; this.clamp(); }
  zoomAt(screen: Vec, factor: number) {
    const before = this.toWorld(screen);
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom * factor));
    const after = this.toWorld(screen);
    this.x += before.x - after.x; this.y += before.y - after.y;
    this.clamp();
  }
  centerOn(p: Vec) { this.x = p.x; this.y = p.y; this.clamp(); }
  /** Screen-space slack so edge settlements can be scrolled out from under the UI panels. */
  margin = 220;
  clamp() {
    const m = this.margin / this.zoom;
    const hw = this.width / 2 / this.zoom, hh = this.height / 2 / this.zoom;
    this.x = Math.max(Math.min(hw - m, this.worldW / 2), Math.min(Math.max(this.worldW - hw + m, this.worldW / 2), this.x));
    this.y = Math.max(Math.min(hh - m, this.worldH / 2), Math.min(Math.max(this.worldH - hh + m, this.worldH / 2), this.y));
  }
}
