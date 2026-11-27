import type { Vec } from '../sim/types';

export interface InputHandlers {
  tap(screen: Vec, shift: boolean): void;
  pan(dx: number, dy: number): void;
  zoom(screen: Vec, factor: number): void;
  hover(screen: Vec | null): void;
}

/** Touch-first input: one finger pans, two fingers pinch, a short tap selects / orders. Mouse wheel zooms. */
export function attachInput(el: HTMLElement, h: InputHandlers) {
  const pts = new Map<number, Vec>();
  let downAt: Vec | null = null, moved = 0, pinchDist = 0, pinchMid: Vec | null = null, multi = false;
  const pos = (e: PointerEvent): Vec => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId);
    const p = pos(e);
    pts.set(e.pointerId, p);
    if (pts.size === 1) { downAt = p; moved = 0; multi = false; }
    if (pts.size === 2) {
      multi = true;
      const [a, b] = [...pts.values()];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y); pinchMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
  });
  el.addEventListener('pointermove', (e) => {
    const p = pos(e);
    if (!pts.has(e.pointerId)) { if (e.pointerType === 'mouse') h.hover(p); return; }
    const prev = pts.get(e.pointerId)!;
    pts.set(e.pointerId, p);
    if (pts.size === 1) {
      moved += Math.hypot(p.x - prev.x, p.y - prev.y);
      if (moved > 8) h.pan(p.x - prev.x, p.y - prev.y);
    } else if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (pinchDist > 0) h.zoom(mid, d / pinchDist);
      if (pinchMid) h.pan(mid.x - pinchMid.x, mid.y - pinchMid.y);
      pinchDist = d; pinchMid = mid;
    }
    if (e.pointerType === 'mouse') h.hover(p);
  });
  const up = (e: PointerEvent) => {
    if (!pts.has(e.pointerId)) return;
    const p = pos(e);
    pts.delete(e.pointerId);
    if (pts.size === 0) {
      if (!multi && moved <= 8 && downAt) h.tap(p, e.shiftKey);
      downAt = null; pinchDist = 0; pinchMid = null;
    } else if (pts.size === 1) { pinchDist = 0; pinchMid = null; }
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', (e) => { pts.delete(e.pointerId); multi = true; });
  el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') h.hover(null); });
  el.addEventListener('wheel', (e) => { e.preventDefault(); h.zoom(pos(e as unknown as PointerEvent), Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
