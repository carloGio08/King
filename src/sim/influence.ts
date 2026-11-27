import { MinHeap } from './heap';
import { cellOf, passableCell, SQRT2 } from './grid';
import type { InfluenceField, Settlement, World } from './types';

const heap = new MinHeap(2048);
let distBuf: Float64Array | null = null;
let stampBuf: Uint32Array | null = null;
let stampN = 0;
let doneBuf: Uint32Array | null = null;

/** Dijkstra walking distance (in cells) from a cell, limited to `radius`. Mountains block. */
export function walkDistances(world: World, cx: number, cy: number, radius: number): { cells: number[]; dists: number[] } {
  const map = world.map, gw = map.gw, n = gw * map.gh;
  if (!distBuf || distBuf.length !== n) { distBuf = new Float64Array(n); stampBuf = new Uint32Array(n); doneBuf = new Uint32Array(n); stampN = 0; }
  stampN++;
  const d = distBuf, st = stampBuf!;
  const cells: number[] = [], dists: number[] = [];
  if (!passableCell(map, cx, cy) || radius <= 0) return { cells, dists };
  heap.clear();
  const s = cy * gw + cx;
  d[s] = 0; st[s] = stampN; heap.push(s, 0);
  const done = doneBuf!;
  while (heap.size > 0) {
    const pr = heap.peekPriority();
    const c = heap.pop();
    if (done[c] === stampN || pr > d[c]) continue;
    done[c] = stampN;
    cells.push(c); dists.push(d[c]);
    const x = c % gw, y = (c - x) / gw;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (!passableCell(map, nx, ny)) continue;
      if (dx && dy && (!passableCell(map, x + dx, y) || !passableCell(map, x, y + dy))) continue;
      const nd = d[c] + (dx && dy ? SQRT2 : 1);
      if (nd > radius) continue;
      const ni = ny * gw + nx;
      if (st[ni] !== stampN || nd < d[ni]) { st[ni] = stampN; d[ni] = nd; heap.push(ni, nd); }
    }
  }
  return { cells, dists };
}

export function emitsInfluence(world: World, s: Settlement): boolean {
  if (s.owner === null) return false;
  if (s.burningUntil !== null) return false;
  return world.data.settlementTypes[s.type].emitsInfluence;
}

export function targetRadius(world: World, s: Settlement): number {
  if (!emitsInfluence(world, s)) return 0;
  return (world.data.balance.influence.radius as Record<string, number>)[s.type] ?? 0;
}

/** Radius currently in effect, honouring the growth animation (quantised to animation steps). */
export function effectiveRadius(world: World, s: Settlement): number {
  const R = targetRadius(world, s);
  const a = s.influenceAnim;
  if (!a || R === 0) return R;
  const t = world.state.tick;
  if (t >= a.end) return a.toR;
  const step = world.data.balance.influence.growStepSeconds * world.data.balance.time.tickHz;
  const quant = Math.floor((t - a.start) / step) * step;
  const p = Math.max(0, Math.min(1, quant / (a.end - a.start)));
  return a.fromR + (a.toR - a.fromR) * p;
}

export function computeField(world: World, s: Settlement, radius: number): InfluenceField {
  const strength = (world.data.balance.influence.strength as Record<string, number>)[s.type] ?? 1;
  const { cells, dists } = walkDistances(world, cellOf(world.map, s.x), cellOf(world.map, s.y), radius);
  const vc = new Int32Array(cells.length), vv = new Float32Array(cells.length);
  for (let i = 0; i < cells.length; i++) { vc[i] = cells[i]; vv[i] = strength * (1 - dists[i] / radius); }
  return { settlementId: s.id, radius, cells: vc, values: vv };
}

let sumScratch: Map<number, Float32Array> = new Map();

/** Recomputes cell ownership from all influence fields. Fields are cached per settlement+radius. */
export function recomputeInfluence(world: World) {
  const { state, cache, map, data } = world;
  const n = map.gw * map.gh;
  const prevOwner = cache.owner;
  const owner = new Int16Array(n).fill(-1);
  const best = new Float32Array(n);
  const threshold = data.balance.influence.threshold;
  const live = new Set<number>();
  const active: { field: InfluenceField; nation: number }[] = [];
  for (const s of state.settlements) {
    const r = effectiveRadius(world, s);
    if (r <= 0 || s.owner === null) continue;
    live.add(s.id);
    let f = cache.fields.get(s.id);
    if (!f || f.radius !== r) { f = computeField(world, s, r); cache.fields.set(s.id, f); }
    active.push({ field: f, nation: s.owner });
  }
  for (const id of [...cache.fields.keys()]) if (!live.has(id)) cache.fields.delete(id);

  if (data.balance.influence.combine === 'sum') {
    const per = new Map<number, Float32Array>();
    for (const { field, nation } of active) {
      let arr = per.get(nation);
      if (!arr) { arr = sumScratch.get(nation) ?? new Float32Array(n); if (arr.length !== n) arr = new Float32Array(n); arr.fill(0); per.set(nation, arr); }
      for (let i = 0; i < field.cells.length; i++) arr[field.cells[i]] += field.values[i];
    }
    sumScratch = per;
    for (const [nation, arr] of [...per.entries()].sort((a, b) => a[0] - b[0])) {
      for (let c = 0; c < n; c++) {
        const v = arr[c];
        if (v <= threshold) continue;
        if (v > best[c] || (v === best[c] && prevOwner[c] === nation)) { best[c] = v; owner[c] = nation; }
      }
    }
  } else {
    for (const { field, nation } of active) {
      for (let i = 0; i < field.cells.length; i++) {
        const c = field.cells[i], v = field.values[i];
        if (v <= threshold) continue;
        if (v > best[c] || (v === best[c] && prevOwner[c] === nation)) { best[c] = v; owner[c] = nation; }
      }
    }
  }
  cache.owner = owner;
  cache.ownerValue = best;
  state.influenceVersion++;
  state.influenceDirty = false;
}

/** Starts (or retargets) the animated border growth of a settlement whose radius changed. */
export function startInfluenceGrowth(world: World, s: Settlement, fromR: number) {
  const toR = targetRadius(world, s);
  const t = world.state.tick;
  const dur = world.data.balance.influence.growSeconds * world.data.balance.time.tickHz;
  if (toR > fromR && dur > 0) s.influenceAnim = { fromR, toR, start: t, end: t + dur, nextStep: t };
  else s.influenceAnim = null;
  world.state.influenceDirty = true;
}

/** Called each tick: advances border animations (recompute only on animation steps). */
export function updateInfluenceAnimations(world: World) {
  const t = world.state.tick;
  const step = world.data.balance.influence.growStepSeconds * world.data.balance.time.tickHz;
  for (const s of world.state.settlements) {
    const a = s.influenceAnim;
    if (!a) continue;
    if (t >= a.end) { s.influenceAnim = null; world.state.influenceDirty = true; continue; }
    if (t >= a.nextStep) { a.nextStep = t + step; world.state.influenceDirty = true; }
  }
}

export function ownerAt(world: World, x: number, y: number): number {
  const cx = cellOf(world.map, x), cy = cellOf(world.map, y);
  if (cx < 0 || cy < 0 || cx >= world.map.gw || cy >= world.map.gh) return -1;
  return world.cache.owner[cy * world.map.gw + cx];
}
