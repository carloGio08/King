import type { Vec } from './types';

/**
 * Marching squares over the cell-centre lattice of a binary mask (cells owned by `nation`),
 * followed by Chaikin smoothing. Returns closed loops in world coordinates.
 */
export function extractContours(owner: Int16Array, gw: number, gh: number, cellSize: number, nation: number, chaikinIterations: number): Vec[][] {
  let minX = gw, minY = gh, maxX = -1, maxY = -1;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) if (owner[y * gw + x] === nation) {
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  if (maxX < 0) return [];
  const v = (x: number, y: number) => (x >= 0 && y >= 0 && x < gw && y < gh && owner[y * gw + x] === nation ? 1 : 0);
  const W2 = gw + 2;
  const hKey = (i: number, j: number) => ((j + 1) * W2 + (i + 1)) * 2;
  const vKey = (i: number, j: number) => ((j + 1) * W2 + (i + 1)) * 2 + 1;
  const pts = new Map<number, Vec>();
  const adj = new Map<number, number[]>();
  const segs: [number, number][] = [];
  const add = (a: number, pa: Vec, b: number, pb: Vec) => {
    pts.set(a, pa); pts.set(b, pb);
    const id = segs.length; segs.push([a, b]);
    (adj.get(a) ?? adj.set(a, []).get(a)!).push(id);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push(id);
  };
  for (let j = minY - 1; j <= maxY; j++) for (let i = minX - 1; i <= maxX; i++) {
    const tl = v(i, j), tr = v(i + 1, j), br = v(i + 1, j + 1), bl = v(i, j + 1);
    const code = tl * 8 + tr * 4 + br * 2 + bl;
    if (code === 0 || code === 15) continue;
    const T = hKey(i, j), B = hKey(i, j + 1), L = vKey(i, j), R = vKey(i + 1, j);
    const pT = { x: (i + 1) * cellSize, y: (j + 0.5) * cellSize };
    const pB = { x: (i + 1) * cellSize, y: (j + 1.5) * cellSize };
    const pL = { x: (i + 0.5) * cellSize, y: (j + 1) * cellSize };
    const pR = { x: (i + 1.5) * cellSize, y: (j + 1) * cellSize };
    switch (code) {
      case 1: case 14: add(L, pL, B, pB); break;
      case 2: case 13: add(B, pB, R, pR); break;
      case 3: case 12: add(L, pL, R, pR); break;
      case 4: case 11: add(T, pT, R, pR); break;
      case 6: case 9: add(T, pT, B, pB); break;
      case 7: case 8: add(T, pT, L, pL); break;
      case 5: add(T, pT, R, pR); add(L, pL, B, pB); break;
      case 10: add(L, pL, T, pT); add(B, pB, R, pR); break;
    }
  }
  const used = new Uint8Array(segs.length);
  const loops: Vec[][] = [];
  for (let s = 0; s < segs.length; s++) {
    if (used[s]) continue;
    used[s] = 1;
    const start = segs[s][0];
    let cur = segs[s][1];
    const loop: Vec[] = [pts.get(start)!];
    let guard = segs.length + 2;
    while (cur !== start && guard-- > 0) {
      loop.push(pts.get(cur)!);
      const next = (adj.get(cur) ?? []).find((id) => !used[id]);
      if (next === undefined) break;
      used[next] = 1;
      cur = segs[next][0] === cur ? segs[next][1] : segs[next][0];
    }
    if (loop.length >= 3) loops.push(chaikin(loop, chaikinIterations));
  }
  return loops;
}

export function chaikin(loop: Vec[], iterations: number): Vec[] {
  let pts = loop;
  for (let k = 0; k < iterations; k++) {
    const out: Vec[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      out.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    pts = out;
  }
  return pts;
}
