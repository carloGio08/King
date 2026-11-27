import type { StaticMap, Vec } from './types';

export const SQRT2 = Math.SQRT2;

export function cellOf(map: StaticMap, x: number): number {
  return Math.floor(x / map.cellSize);
}
export function idx(map: StaticMap, cx: number, cy: number): number { return cy * map.gw + cx; }
export function inGrid(map: StaticMap, cx: number, cy: number): boolean {
  return cx >= 0 && cy >= 0 && cx < map.gw && cy < map.gh;
}
export function cellIndexAt(map: StaticMap, x: number, y: number): number {
  const cx = cellOf(map, x), cy = cellOf(map, y);
  if (!inGrid(map, cx, cy)) return -1;
  return idx(map, cx, cy);
}
export function passableCell(map: StaticMap, cx: number, cy: number): boolean {
  return inGrid(map, cx, cy) && map.passable[cy * map.gw + cx] === 1;
}
export function passableAt(map: StaticMap, x: number, y: number): boolean {
  return passableCell(map, cellOf(map, x), cellOf(map, y));
}
export function cellCenter(map: StaticMap, i: number): Vec {
  const cx = i % map.gw, cy = (i - cx) / map.gw;
  return { x: (cx + 0.5) * map.cellSize, y: (cy + 0.5) * map.cellSize };
}
export function dist(a: Vec, b: Vec): number { return Math.hypot(a.x - b.x, a.y - b.y); }

/** Grid line-of-sight through passable cells (supercover traversal, no corner cutting). */
export function lineOfSight(map: StaticMap, x0: number, y0: number, x1: number, y1: number): boolean {
  const cs = map.cellSize;
  let cx = Math.floor(x0 / cs), cy = Math.floor(y0 / cs);
  const ex = Math.floor(x1 / cs), ey = Math.floor(y1 / cs);
  if (!passableCell(map, cx, cy)) return false;
  const dx = x1 - x0, dy = y1 - y0;
  const stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1;
  const tDeltaX = dx !== 0 ? Math.abs(cs / dx) : Infinity;
  const tDeltaY = dy !== 0 ? Math.abs(cs / dy) : Infinity;
  let tMaxX = dx !== 0 ? (stepX > 0 ? ((cx + 1) * cs - x0) / dx : (cx * cs - x0) / dx) : Infinity;
  let tMaxY = dy !== 0 ? (stepY > 0 ? ((cy + 1) * cs - y0) / dy : (cy * cs - y0) / dy) : Infinity;
  let guard = map.gw + map.gh + 4;
  while ((cx !== ex || cy !== ey) && guard-- > 0) {
    if (Math.abs(tMaxX - tMaxY) < 1e-9) {
      // passing exactly through a corner: both neighbours must be free
      if (!passableCell(map, cx + stepX, cy) || !passableCell(map, cx, cy + stepY)) return false;
      cx += stepX; cy += stepY; tMaxX += tDeltaX; tMaxY += tDeltaY;
    } else if (tMaxX < tMaxY) { cx += stepX; tMaxX += tDeltaX; }
    else { cy += stepY; tMaxY += tDeltaY; }
    if (!passableCell(map, cx, cy)) return false;
  }
  return true;
}

/** Nearest passable cell centre to a world point (BFS ring search). */
export function nearestPassable(map: StaticMap, x: number, y: number): Vec {
  const cx0 = Math.min(map.gw - 1, Math.max(0, cellOf(map, x)));
  const cy0 = Math.min(map.gh - 1, Math.max(0, cellOf(map, y)));
  if (passableCell(map, cx0, cy0)) return { x: Math.min(Math.max(x, 0), map.width - 0.01), y: Math.min(Math.max(y, 0), map.height - 0.01) };
  const maxR = Math.max(map.gw, map.gh);
  for (let r = 1; r < maxR; r++) {
    let best: Vec | null = null, bd = Infinity;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const cx = cx0 + dx, cy = cy0 + dy;
      if (!passableCell(map, cx, cy)) continue;
      const c = { x: (cx + 0.5) * map.cellSize, y: (cy + 0.5) * map.cellSize };
      const d = Math.hypot(c.x - x, c.y - y);
      if (d < bd) { bd = d; best = c; }
    }
    if (best) return best;
  }
  return { x, y };
}

/** Connected-component labels of passable cells (4-connectivity). Returns labels and sizes. */
export function labelRegions(map: StaticMap): { labels: Int32Array; sizes: number[] } {
  const n = map.gw * map.gh;
  const labels = new Int32Array(n).fill(-1);
  const sizes: number[] = [];
  const stack = new Int32Array(n);
  for (let s = 0; s < n; s++) {
    if (map.passable[s] !== 1 || labels[s] !== -1) continue;
    const id = sizes.length; let size = 0, sp = 0;
    stack[sp++] = s; labels[s] = id;
    while (sp > 0) {
      const c = stack[--sp]; size++;
      const cx = c % map.gw, cy = (c - cx) / map.gw;
      const nb = [cx > 0 ? c - 1 : -1, cx < map.gw - 1 ? c + 1 : -1, cy > 0 ? c - map.gw : -1, cy < map.gh - 1 ? c + map.gw : -1];
      for (const q of nb) if (q >= 0 && map.passable[q] === 1 && labels[q] === -1) { labels[q] = id; stack[sp++] = q; }
    }
    sizes.push(size);
  }
  return { labels, sizes };
}
