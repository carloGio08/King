import { MinHeap } from './heap';
import { ValueNoise } from './noise';
import { hashSeed } from './rng';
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

/** Population step (0..steps) used for the influence radius; changes only trigger a recompute when it crosses a step. */
export function populationStep(world: World, s: Settlement): number {
  const max = world.data.settlementTypes[s.type].popMax;
  const steps = world.data.balance.influence.populationSteps;
  return max > 0 ? Math.min(steps, Math.floor((s.population / max) * steps)) : steps;
}

export function targetRadius(world: World, s: Settlement): number {
  if (!emitsInfluence(world, s)) return 0;
  const base = (world.data.balance.influence.radius as Record<string, number>)[s.type] ?? 0;
  const inf = world.data.balance.influence;
  const f = inf.populationRadiusMin + (1 - inf.populationRadiusMin) * ((s.radiusStep ?? inf.populationSteps) / inf.populationSteps);
  return base * f;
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
  linkTerritories(world, owner, active.map((a) => ({ s: world.state.settlements.find((x) => x.id === a.field.settlementId)!, r: a.field.radius, nation: a.nation })));
  closeTerritories(world, owner, data.balance.influence.closingCells);
  rebuildAvoidMap(world);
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
  // territories breathe with population: a settlement crossing a population step re-projects its influence
  if (t % (world.data.balance.time.tickHz * world.data.balance.influence.populationCheckSeconds) === 0) {
    for (const s of world.state.settlements) {
      if (!emitsInfluence(world, s)) continue;
      const step = populationStep(world, s);
      if (step !== s.radiusStep) { s.radiusStep = step; world.state.influenceDirty = true; }
    }
  }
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

/**
 * Kingdom links: two settlements of the same nation within reach are joined by a tapered band of land, and three
 * mutually linked settlements fill the triangle between them, so a kingdom reads as one region spanning its towns.
 * A link is skipped when the straight line between the towns crosses another nation's land or is mostly blocked
 * by mountains or lakes. Only free passable cells are added.
 */
export function linkTerritories(world: World, owner: Int16Array, emitters: { s: Settlement; r: number; nation: number }[]) {
  const inf = world.data.balance.influence;
  if (inf.linkGapCells <= 0) return;
  const { gw, gh, passable } = world.map;
  const byNation = new Map<number, { s: Settlement; r: number }[]>();
  for (const e of emitters) (byNation.get(e.nation) ?? byNation.set(e.nation, []).get(e.nation)!).push(e);
  const wob = new ValueNoise(hashSeed(world.state.seed, 0xb0d));
  const wobble = (cx: number, cy: number) => (wob.fbm(cx * inf.linkWobbleScale, cy * inf.linkWobbleScale, 2) - 0.5) * 2; // −1..1
  const claim = (cx: number, cy: number, n: number) => {
    if (cx < 0 || cy < 0 || cx >= gw || cy >= gh) return;
    const i = cy * gw + cx;
    if (passable[i] === 1 && owner[i] === -1) owner[i] = n;
  };
  for (const n of [...byNation.keys()].sort((a, b) => a - b)) {
    const list = byNation.get(n)!.sort((a, b) => a.s.id - b.s.id);
    const linked = new Set<string>();
    const ok = (a: { s: Settlement; r: number }, b: { s: Settlement; r: number }) => {
      const d = Math.hypot(a.s.cx - b.s.cx, a.s.cy - b.s.cy);
      if (d > a.r + b.r + inf.linkGapCells) return false;
      const steps = Math.max(1, Math.ceil(d));
      let blocked = 0;
      for (let k = 0; k <= steps; k++) {
        const cx = Math.round(a.s.cx + ((b.s.cx - a.s.cx) * k) / steps), cy = Math.round(a.s.cy + ((b.s.cy - a.s.cy) * k) / steps);
        const i = cy * gw + cx;
        if (owner[i] !== -1 && owner[i] !== n) return false;
        if (passable[i] !== 1) blocked++;
      }
      return blocked / (steps + 1) <= inf.linkMaxBlocked;
    };
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (!ok(a, b)) continue;
      linked.add(`${i},${j}`);
      // tapered band: width interpolates between the two (shrunk) radii along the segment
      const ra = a.r * inf.linkWidth, rb = b.r * inf.linkWidth;
      const ax = a.s.cx, ay = a.s.cy, dx = b.s.cx - ax, dy = b.s.cy - ay, L2 = dx * dx + dy * dy || 1;
      const m = Math.ceil(Math.max(ra, rb));
      for (let cy = Math.min(ay, b.s.cy) - m; cy <= Math.max(ay, b.s.cy) + m; cy++) for (let cx = Math.min(ax, b.s.cx) - m; cx <= Math.max(ax, b.s.cx) + m; cx++) {
        let t = ((cx - ax) * dx + (cy - ay) * dy) / L2; t = Math.max(0, Math.min(1, t));
        const qx = ax + dx * t - cx, qy = ay + dy * t - cy;
        const wdt = (ra + (rb - ra) * t) * (1 + inf.linkWobble * wobble(cx, cy));
        if (qx * qx + qy * qy <= wdt * wdt) claim(cx, cy, n);
      }
    }
    // triangles of mutually linked settlements
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) for (let k = j + 1; k < list.length; k++) {
      if (!linked.has(`${i},${j}`) || !linked.has(`${j},${k}`) || !linked.has(`${i},${k}`)) continue;
      const A = list[i].s, B = list[j].s, C = list[k].s;
      const pad = Math.ceil(inf.linkWobbleCells);
      const minX = Math.min(A.cx, B.cx, C.cx) - pad, maxX = Math.max(A.cx, B.cx, C.cx) + pad, minY = Math.min(A.cy, B.cy, C.cy) - pad, maxY = Math.max(A.cy, B.cy, C.cy) + pad;
      const perim = Math.hypot(B.cx - A.cx, B.cy - A.cy) + Math.hypot(C.cx - B.cx, C.cy - B.cy) + Math.hypot(A.cx - C.cx, A.cy - C.cy);
      const area = (B.cx - A.cx) * (C.cy - A.cy) - (C.cx - A.cx) * (B.cy - A.cy);
      if (area === 0) continue;
      for (let cy = minY; cy <= maxY; cy++) for (let cx = minX; cx <= maxX; cx++) {
        const w1 = ((B.cx - cx) * (C.cy - cy) - (C.cx - cx) * (B.cy - cy)) / area;
        const w2 = ((C.cx - cx) * (A.cy - cy) - (A.cx - cx) * (C.cy - cy)) / area;
        const w3 = 1 - w1 - w2;
        // edges wobble by up to linkWobbleCells, in barycentric units
        const e = (inf.linkWobbleCells * 3 / Math.max(1, perim)) * wobble(cx, cy);
        if (w1 >= e && w2 >= e && w3 >= e) claim(cx, cy, n);
      }
    }
  }
}

/**
 * Kingdom shape: morphological closing of each nation's territory (round structuring element), then hole filling.
 * - dilation: octile geodesic distance from the nation's cells through free passable land, up to k;
 * - erosion: chamfer (≈ Euclidean) distance to land outside the dilated set, cells closer than k are dropped;
 * - holes: free pockets fully enclosed by the nation (plus lakes, mountains, map edge) become the nation's.
 * Only unowned cells are ever added; foreign territory always stops the fill.
 */
export function closeTerritories(world: World, owner: Int16Array, k: number) {
  const { gw, gh, passable } = world.map;
  const maxHole = world.data.balance.influence.holeMaxCells;
  const nations = new Map<number, [number, number, number, number]>();
  for (let i = 0; i < owner.length; i++) {
    const n = owner[i]; if (n < 0) continue;
    const x = i % gw, y = (i - x) / gw;
    const b = nations.get(n);
    if (!b) nations.set(n, [x, y, x, y]);
    else { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; }
  }
  const pad = 2 * k + 2;
  const D1 = 1, D2 = Math.SQRT2;
  for (const n of [...nations.keys()].sort((a, b) => a - b)) {
    const [bx0, by0, bx1, by1] = nations.get(n)!;
    const x0 = Math.max(0, bx0 - pad), y0 = Math.max(0, by0 - pad), x1 = Math.min(gw - 1, bx1 + pad), y1 = Math.min(gh - 1, by1 + pad);
    const w = x1 - x0 + 1, h = y1 - y0 + 1, N = w * h;
    const gi = (li: number) => { const lx = li % w; return ((li - lx) / w + y0) * gw + lx + x0; };
    const free = (li: number) => { const g = gi(li); return passable[g] === 1 && owner[g] === -1; };
    if (k > 0) {
      // 1. dilation (geodesic, octile)
      if (!dilBuf || dilBuf.length < N) { dilBuf = new Float32Array(N); eroBuf = new Float32Array(N); }
      const dil = dilBuf.subarray(0, N).fill(Infinity);
      heap.clear();
      for (let li = 0; li < N; li++) {
        if (owner[gi(li)] !== n) continue;
        dil[li] = 0;
        // only border cells next to free land can grow
        const lx = li % w, ly = (li - lx) / w;
        if ((lx > 0 && free(li - 1)) || (lx < w - 1 && free(li + 1)) || (ly > 0 && free(li - w)) || (ly < h - 1 && free(li + w))) heap.push(li, 0);
      }
      while (heap.size > 0) {
        const pr = heap.peekPriority(), c = heap.pop();
        if (pr > dil[c]) continue;
        const cx = c % w, cy = (c - cx) / w;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const li = ny * w + nx;
          const nd = dil[c] + (dx && dy ? D2 : D1);
          if (nd > k || nd >= dil[li] || !free(li)) continue;
          dil[li] = nd; heap.push(li, nd);
        }
      }
      // 2. erosion: two-pass chamfer distance to passable land outside the dilated set (lakes, mountains, map edge are neutral)
      const ero = eroBuf!.subarray(0, N);
      for (let li = 0; li < N; li++) {
        const lx = li % w, ly = (li - lx) / w;
        const outsideBox = (lx === 0 && x0 > 0) || (ly === 0 && y0 > 0) || (lx === w - 1 && x1 < gw - 1) || (ly === h - 1 && y1 < gh - 1);
        ero[li] = (dil[li] === Infinity && (passable[gi(li)] === 1 || outsideBox)) ? 0 : Infinity;
      }
      for (let ly = 0; ly < h; ly++) for (let lx = 0; lx < w; lx++) {
        const li = ly * w + lx; let v = ero[li];
        if (lx > 0) v = Math.min(v, ero[li - 1] + D1);
        if (ly > 0) { v = Math.min(v, ero[li - w] + D1); if (lx > 0) v = Math.min(v, ero[li - w - 1] + D2); if (lx < w - 1) v = Math.min(v, ero[li - w + 1] + D2); }
        ero[li] = v;
      }
      for (let ly = h - 1; ly >= 0; ly--) for (let lx = w - 1; lx >= 0; lx--) {
        const li = ly * w + lx; let v = ero[li];
        if (lx < w - 1) v = Math.min(v, ero[li + 1] + D1);
        if (ly < h - 1) { v = Math.min(v, ero[li + w] + D1); if (lx < w - 1) v = Math.min(v, ero[li + w + 1] + D2); if (lx > 0) v = Math.min(v, ero[li + w - 1] + D2); }
        ero[li] = v;
      }
      for (let li = 0; li < N; li++) if (dil[li] > 0 && dil[li] !== Infinity && ero[li] > k && free(li)) owner[gi(li)] = n;
    }
  }
  if (maxHole > 0) fillHoles(world, owner, maxHole);
}

/**
 * One labelling pass over free land: a free region whose only neighbouring nation is n (other borders are
 * lakes, mountains or the map edge) and that is small enough becomes n's.
 */
let dilBuf: Float32Array | null = null, eroBuf: Float32Array | null = null;
let holeLabels: Int32Array | null = null, holeQueue: Int32Array | null = null;
export function fillHoles(world: World, owner: Int16Array, maxHole: number) {
  const { gw, gh, passable } = world.map;
  const N = gw * gh;
  if (!holeLabels || holeLabels.length !== N) { holeLabels = new Int32Array(N); holeQueue = new Int32Array(N); }
  const lab = holeLabels.fill(-1), q = holeQueue!;
  let comp = 0;
  for (let s0 = 0; s0 < N; s0++) {
    if (lab[s0] !== -1 || passable[s0] !== 1 || owner[s0] !== -1) continue;
    let qh = 0, qt = 0, nb = -1, mixed = false, ownEdge = 0, neutralEdge = 0;
    q[qt++] = s0; lab[s0] = comp;
    while (qh < qt) {
      const c = q[qh++], cx = c % gw, cy = (c - cx) / gw;
      for (let d = 0; d < 4; d++) {
        const nx = cx + (d === 0 ? 1 : d === 1 ? -1 : 0), ny = cy + (d === 2 ? 1 : d === 3 ? -1 : 0);
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) { neutralEdge++; continue; }
        const li = ny * gw + nx;
        if (passable[li] !== 1) { neutralEdge++; continue; }
        const o = owner[li];
        if (o !== -1) { if (nb === -1) nb = o; else if (nb !== o) mixed = true; ownEdge++; continue; }
        if (lab[li] !== -1) continue;
        lab[li] = comp; q[qt++] = li;
      }
    }
    const enclosed = ownEdge / Math.max(1, ownEdge + neutralEdge) >= world.data.balance.influence.holeMinOwnBorder;
    if (!mixed && nb >= 0 && qt <= maxHole && enclosed) for (let t = 0; t < qt; t++) owner[q[t]] = nb;
    comp++;
  }
}

/** Cells near settlements, avoided by marching armies (unless the settlement is their start or goal). */
export function rebuildAvoidMap(world: World) {
  const { map, cache, data } = world;
  const r = data.balance.army.avoidSettlementCells;
  const avoid = cache.avoid && cache.avoid.length === map.gw * map.gh ? cache.avoid.fill(0) : new Uint8Array(map.gw * map.gh);
  for (const s of world.state.settlements) {
    if (s.type === 'ruin') continue;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue;
      const cx = s.cx + dx, cy = s.cy + dy;
      if (cx < 0 || cy < 0 || cx >= map.gw || cy >= map.gh) continue;
      avoid[cy * map.gw + cx] = 1;
    }
  }
  cache.avoid = avoid;
}

/** Cheap signature of the settlement layout; the avoid map is rebuilt whenever it changes. */
export function settlementSignature(world: World): number {
  let h = world.state.settlements.length;
  for (const s of world.state.settlements) h = (Math.imul(h, 31) + s.id * 7 + (s.type === 'ruin' ? 1 : 2)) | 0;
  return h;
}
