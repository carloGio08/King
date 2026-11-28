import { MinHeap } from './heap';
import { cellOf, lineOfSight, nearestPassable, passableCell, SQRT2 } from './grid';
import type { StaticMap, Vec } from './types';

let gScore: Float64Array | null = null;
let came: Int32Array | null = null;
let stamp: Uint32Array | null = null;
let closed: Uint32Array | null = null;
let curStamp = 0;
const heap = new MinHeap(4096);
const HEURISTIC_WEIGHT = 1.2;

function ensure(n: number) {
  if (!gScore || gScore.length !== n) {
    gScore = new Float64Array(n); came = new Int32Array(n); stamp = new Uint32Array(n); closed = new Uint32Array(n); curStamp = 0;
  }
}

const DIRS: [number, number, number][] = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, SQRT2], [1, -1, SQRT2], [-1, 1, SQRT2], [-1, -1, SQRT2],
];

/** A* over the navigation grid (8-connected, no corner cutting). Returns cell indices or null. */
export interface AvoidOptions { avoid: Uint8Array; penalty: number; exemptCells: number }

/** Is cell (cx, cy) a penalised "near a settlement" cell, given the start/goal exemption? */
function avoided(o: AvoidOptions | undefined, i: number, cx: number, cy: number, sx: number, sy: number, gx: number, gy: number): boolean {
  if (!o || o.avoid[i] !== 1) return false;
  const e = o.exemptCells;
  if (Math.abs(cx - gx) <= e && Math.abs(cy - gy) <= e) return false;
  if (Math.abs(cx - sx) <= e && Math.abs(cy - sy) <= e) return false;
  return true;
}

export function astarCells(map: StaticMap, sx: number, sy: number, gx: number, gy: number, avoid?: AvoidOptions): number[] | null {
  const { gw, gh } = map;
  if (!passableCell(map, sx, sy) || !passableCell(map, gx, gy)) return null;
  ensure(gw * gh);
  curStamp++;
  const g = gScore!, cf = came!, st = stamp!, cl = closed!;
  const start = sy * gw + sx, goal = gy * gw + gx;
  // slightly weighted heuristic: near-optimal paths, far fewer expanded cells on a big map
  const h = (cx: number, cy: number) => {
    const dx = Math.abs(cx - gx), dy = Math.abs(cy - gy);
    return HEURISTIC_WEIGHT * ((dx + dy) + (SQRT2 - 2) * Math.min(dx, dy));
  };
  heap.clear();
  st[start] = curStamp; g[start] = 0; cf[start] = -1;
  heap.push(start, h(sx, sy));
  while (heap.size > 0) {
    const c = heap.pop();
    if (cl[c] === curStamp) continue;
    cl[c] = curStamp;
    if (c === goal) break;
    const cx = c % gw, cy = (c - cx) / gw;
    for (const [dx, dy, cost] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (!passableCell(map, nx, ny)) continue;
      if (dx !== 0 && dy !== 0 && (!passableCell(map, cx + dx, cy) || !passableCell(map, cx, cy + dy))) continue;
      const n = ny * gw + nx;
      if (cl[n] === curStamp) continue;
      const ng = g[c] + cost + (avoided(avoid, n, nx, ny, sx, sy, gx, gy) ? avoid!.penalty * cost : 0);
      if (st[n] !== curStamp || ng < g[n]) {
        st[n] = curStamp; g[n] = ng; cf[n] = c;
        heap.push(n, ng + h(nx, ny));
      }
    }
  }
  if (cl[goal] !== curStamp) return null;
  const out: number[] = [];
  for (let c = goal; c !== -1; c = cf[c]) out.push(c);
  out.reverse();
  return out;
}

/** Full world-space path with string-pulling smoothing. First point is the start. */
export function findPath(map: StaticMap, from: Vec, to: Vec, avoid?: AvoidOptions): Vec[] | null {
  const start = passableCell(map, cellOf(map, from.x), cellOf(map, from.y)) ? from : nearestPassable(map, from.x, from.y);
  const goal = passableCell(map, cellOf(map, to.x), cellOf(map, to.y)) ? to : nearestPassable(map, to.x, to.y);
  const sx = cellOf(map, start.x), sy = cellOf(map, start.y), gx = cellOf(map, goal.x), gy = cellOf(map, goal.y);
  const cells = astarCells(map, sx, sy, gx, gy, avoid);
  if (!cells) return null;
  const cs = map.cellSize;
  const pts: Vec[] = [{ x: start.x, y: start.y }];
  for (let i = 1; i < cells.length - 1; i++) {
    const c = cells[i], cx = c % map.gw, cy = (c - cx) / map.gw;
    pts.push({ x: (cx + 0.5) * cs, y: (cy + 0.5) * cs });
  }
  pts.push({ x: goal.x, y: goal.y });
  // string pulling must not cut back through the zones the path went around
  const ok = avoid ? (x0: number, y0: number, x1: number, y1: number) => {
    if (!lineOfSight(map, x0, y0, x1, y1)) return false;
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (map.cellSize * 0.5));
    for (let k = 1; k < steps; k++) {
      const x = x0 + ((x1 - x0) * k) / steps, y = y0 + ((y1 - y0) * k) / steps;
      const cx = cellOf(map, x), cy = cellOf(map, y);
      if (avoided(avoid, cy * map.gw + cx, cx, cy, sx, sy, gx, gy)) return false;
    }
    return true;
  } : undefined;
  return smoothPath(map, pts, ok);
}

export function smoothPath(map: StaticMap, pts: Vec[], visible?: (x0: number, y0: number, x1: number, y1: number) => boolean): Vec[] {
  if (pts.length <= 2) return pts;
  const vis = visible ?? ((x0: number, y0: number, x1: number, y1: number) => lineOfSight(map, x0, y0, x1, y1));
  const out: Vec[] = [pts[0]];
  let i = 0;
  while (i < pts.length - 1) {
    let j = pts.length - 1;
    while (j > i + 1 && !vis(pts[i].x, pts[i].y, pts[j].x, pts[j].y)) j--;
    out.push(pts[j]);
    i = j;
  }
  return out;
}

export function pathLength(path: Vec[], fromIndex = 0, pos?: Vec): number {
  let len = 0;
  let prev = pos ?? path[fromIndex];
  for (let i = pos ? fromIndex : fromIndex + 1; i < path.length; i++) {
    len += Math.hypot(path[i].x - prev.x, path[i].y - prev.y); prev = path[i];
  }
  return len;
}
