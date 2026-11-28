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
  pan(dx: number, dy: number) { this.flight = null; this.x -= dx / this.zoom; this.y -= dy / this.zoom; this.clamp(); }
  zoomAt(screen: Vec, factor: number) {
    this.flight = null;
    const before = this.toWorld(screen);
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom * factor));
    const after = this.toWorld(screen);
    this.x += before.x - after.x; this.y += before.y - after.y;
    this.clamp();
  }
  centerOn(p: Vec) { this.x = p.x; this.y = p.y; this.flight = null; this.clamp(); }
  /** Smooth camera flight (eased), advanced by update(). Any manual pan/zoom cancels it. */
  flight: { from: Vec & { z: number }; to: Vec & { z: number }; t0: number; dur: number } | null = null;
  flyTo(p: Vec, zoom?: number, durMs = 650) {
    this.flight = { from: { x: this.x, y: this.y, z: this.zoom }, to: { x: p.x, y: p.y, z: zoom ?? this.zoom }, t0: performance.now(), dur: durMs };
  }
  update(now: number) {
    const f = this.flight; if (!f) return;
    const t = Math.min(1, (now - f.t0) / f.dur), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    // zoom out a little mid-flight for long trips, like a map being slid under the hand
    const far = Math.hypot(f.to.x - f.from.x, f.to.y - f.from.y) * this.zoom > this.width * 1.5;
    const dip = far ? Math.sin(Math.PI * e) * 0.35 : 0;
    this.zoom = Math.max(this.minZoom, (f.from.z + (f.to.z - f.from.z) * e) * (1 - dip));
    this.x = f.from.x + (f.to.x - f.from.x) * e; this.y = f.from.y + (f.to.y - f.from.y) * e;
    this.clamp();
    if (t >= 1) this.flight = null;
  }
  /** Screen-space slack so edge settlements can be scrolled out from under the UI panels. */
  margin = 220;
  clamp() {
    const m = this.margin / this.zoom;
    const hw = this.width / 2 / this.zoom, hh = this.height / 2 / this.zoom;
    this.x = Math.max(Math.min(hw - m, this.worldW / 2), Math.min(Math.max(this.worldW - hw + m, this.worldW / 2), this.x));
    this.y = Math.max(Math.min(hh - m, this.worldH / 2), Math.min(Math.max(this.worldH - hh + m, this.worldH / 2), this.y));
  }
}
