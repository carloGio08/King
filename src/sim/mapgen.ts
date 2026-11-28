import type { BiomeId, GameData } from './data';
import { BIOME_IDS } from './data';
import { ValueNoise } from './noise';
import { Rng, hashSeed } from './rng';
import { labelRegions, passableCell } from './grid';
import { MinHeap } from './heap';
import type { StaticMap, Vec } from './types';

export function createEmptyMap(width: number, height: number, cellSize: number): StaticMap {
  const gw = Math.ceil(width / cellSize), gh = Math.ceil(height / cellSize);
  const n = gw * gh;
  return {
    width, height, cellSize, gw, gh,
    passable: new Uint8Array(n).fill(1),
    biome: new Uint8Array(n),
    nearRiver: new Uint8Array(n),
    rivers: [], ridges: [], passes: [], sites: [],
    zones: new Int16Array(n),
    water: new Uint8Array(n), lakes: [],
  };
}

/** Marks cells within `halfWidth` cells of segment a-b with `value`. */
export function paintSegment(map: StaticMap, a: Vec, b: Vec, halfWidthCells: number, value: 0 | 1) {
  const cs = map.cellSize, r = halfWidthCells * cs;
  const minX = Math.max(0, Math.floor((Math.min(a.x, b.x) - r) / cs));
  const maxX = Math.min(map.gw - 1, Math.floor((Math.max(a.x, b.x) + r) / cs));
  const minY = Math.max(0, Math.floor((Math.min(a.y, b.y) - r) / cs));
  const maxY = Math.min(map.gh - 1, Math.floor((Math.max(a.y, b.y) + r) / cs));
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy || 1;
  for (let cy = minY; cy <= maxY; cy++) for (let cx = minX; cx <= maxX; cx++) {
    const px = (cx + 0.5) * cs, py = (cy + 0.5) * cs;
    let t = ((px - a.x) * dx + (py - a.y) * dy) / len2; t = Math.max(0, Math.min(1, t));
    const qx = a.x + dx * t - px, qy = a.y + dy * t - py;
    if (qx * qx + qy * qy <= r * r) map.passable[cy * map.gw + cx] = value;
  }
}

function distToPolyline(p: Vec, line: Vec[]): number {
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy || 1;
    let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2; t = Math.max(0, Math.min(1, t));
    best = Math.min(best, Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y));
  }
  return best;
}

/** BFS distance (in cells, Chebyshev steps) from the nearest mountain cell. */
export function mountainDistance(map: StaticMap): Int32Array {
  const n = map.gw * map.gh;
  const d = new Int32Array(n).fill(-1);
  const q = new Int32Array(n); let qh = 0, qt = 0;
  for (let i = 0; i < n; i++) if (map.passable[i] === 0) { d[i] = 0; q[qt++] = i; }
  while (qh < qt) {
    const c = q[qh++]; const cx = c % map.gw, cy = (c - cx) / map.gw;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= map.gw || ny >= map.gh) continue;
      const ni = ny * map.gw + nx;
      if (d[ni] === -1) { d[ni] = d[c] + 1; q[qt++] = ni; }
    }
  }
  for (let i = 0; i < n; i++) if (d[i] === -1) d[i] = 1 << 20;
  return d;
}

/** Ensures every passable cell is reachable from every other: fills tiny pockets, carves corridors otherwise. */
export function ensureConnected(map: StaticMap, smallPocket: number, corridorHalf: number) {
  for (let guard = 0; guard < 64; guard++) {
    const { labels, sizes } = labelRegions(map);
    if (sizes.length <= 1) return;
    let main = 0;
    for (let i = 1; i < sizes.length; i++) if (sizes[i] > sizes[main]) main = i;
    // fill tiny pockets
    let carvedSomething = false;
    for (let i = 0; i < labels.length; i++) if (labels[i] >= 0 && labels[i] !== main && sizes[labels[i]] < smallPocket) map.passable[i] = 0;
    // connect the first remaining large region by the cheapest path through mountains
    const n = map.gw * map.gh;
    const target = sizes.findIndex((s, i) => i !== main && s >= smallPocket);
    if (target < 0) continue;
    const cost = new Float64Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const heap = new MinHeap(1024);
    for (let i = 0; i < n; i++) if (labels[i] === target) { cost[i] = 0; heap.push(i, 0); }
    let reached = -1;
    while (heap.size > 0) {
      const c = heap.pop();
      if (labels[c] === main) { reached = c; break; }
      const cx = c % map.gw, cy = (c - cx) / map.gw;
      const nbs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (const [dx, dy] of nbs) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= map.gw || ny >= map.gh) continue;
        const ni = ny * map.gw + nx;
        const step = map.passable[ni] === 1 ? 0.01 : 1;
        if (cost[c] + step < cost[ni]) { cost[ni] = cost[c] + step; prev[ni] = c; heap.push(ni, cost[ni]); }
      }
    }
    if (reached < 0) return;
    const cs = map.cellSize;
    for (let c = reached; c !== -1 && prev[c] !== -1; c = prev[c]) {
      const p = prev[c];
      const a = { x: (c % map.gw + 0.5) * cs, y: (Math.floor(c / map.gw) + 0.5) * cs };
      const b = { x: (p % map.gw + 0.5) * cs, y: (Math.floor(p / map.gw) + 0.5) * cs };
      paintSegment(map, a, b, corridorHalf, 1);
      carvedSomething = true;
    }
    if (carvedSomething) map.passes.push({ x: (reached % map.gw + 0.5) * cs, y: (Math.floor(reached / map.gw) + 0.5) * cs });
  }
}

/** Continuous biome noise: elevation-like `e` and moisture-like `m`, with domain warping for organic shapes. */
export function biomeField(seed: number, data: GameData): (x: number, y: number) => { e: number; m: number } {
  const cfg = data.balance.map;
  const nE = new ValueNoise(hashSeed(seed, 2)), nM = new ValueNoise(hashSeed(seed, 3));
  const wX = new ValueNoise(hashSeed(seed, 5)), wY = new ValueNoise(hashSeed(seed, 6));
  const f = cfg.biomeNoiseScale, wf = cfg.biomeWarpScale, wa = cfg.biomeWarp;
  return (x, y) => {
    const qx = x + (wX.fbm(x * wf, y * wf, 2) - 0.5) * 2 * wa;
    const qy = y + (wY.fbm(x * wf + 31.4, y * wf - 12.7, 2) - 0.5) * 2 * wa;
    return { e: nE.fbm(qx * f, qy * f, cfg.biomeOctaves), m: nM.fbm(qx * f + 17.3, qy * f - 9.1, cfg.biomeOctaves) };
  };
}

export function classifyBiome(data: GameData, e: number, m: number): BiomeId {
  const cfg = data.balance.map;
  if (e > cfg.hillThreshold) return 'hill';
  if (m > cfg.forestThreshold) return 'forest';
  if (m < cfg.steppeThreshold) return 'steppe';
  return 'plain';
}

/** Soft biome weights (plain, forest, hill, steppe) around the classification thresholds, for rendering. */
export function biomeWeights(data: GameData, e: number, m: number): [number, number, number, number] {
  const cfg = data.balance.map, w = cfg.biomeBlend;
  const ss = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const hill = ss(cfg.hillThreshold - w, cfg.hillThreshold + w, e);
  const forest = ss(cfg.forestThreshold - w, cfg.forestThreshold + w, m) * (1 - hill);
  const steppe = (1 - ss(cfg.steppeThreshold - w, cfg.steppeThreshold + w, m)) * (1 - hill);
  return [Math.max(0, 1 - hill - forest - steppe), forest, hill, steppe];
}

export function generateMap(seed: number, data: GameData): StaticMap {
  const cfg = data.balance.map;
  const map = createEmptyMap(cfg.width, cfg.height, cfg.cellSize);
  const rng = new Rng(hashSeed(seed, 1));
  const W = cfg.width, H = cfg.height, cs = cfg.cellSize;

  // --- biomes (low-frequency domain-warped noise, shared with the renderer for soft edges)
  const field = biomeField(seed, data);
  for (let cy = 0; cy < map.gh; cy++) for (let cx = 0; cx < map.gw; cx++) {
    const { e, m } = field((cx + 0.5) * cs, (cy + 0.5) * cs);
    map.biome[cy * map.gw + cx] = BIOME_IDS.indexOf(classifyBiome(data, e, m));
  }

  // --- main mountain chains (span the whole map, partition it into zones)
  const wob = new ValueNoise(hashSeed(seed, 4));
  const chains: { line: Vec[]; thick: number[] }[] = [];
  const makeChain = (vertical: boolean, pos: number, salt: number) => {
    const line: Vec[] = [], thick: number[] = [];
    const len = vertical ? H : W;
    for (let t = -cfg.chainStep; t <= len + cfg.chainStep; t += cfg.chainStep) {
      const off = (wob.fbm(t * 0.004 + salt * 31.7, salt * 7.3, 2) - 0.5) * 2 * cfg.chainWobble * 2;
      line.push(vertical ? { x: pos + off, y: t } : { x: t, y: pos + off });
      thick.push(cfg.chainThicknessMin + (cfg.chainThicknessMax - cfg.chainThicknessMin) * wob.sample(t * 0.01 + salt * 5.1, salt * 3.3));
    }
    chains.push({ line, thick });
  };
  for (let i = 0; i < cfg.verticalChains; i++) {
    const pos = W * (i + 1) / (cfg.verticalChains + 1) + rng.range(-cfg.chainJitter, cfg.chainJitter) * W;
    makeChain(true, pos, i + 1);
  }
  for (let i = 0; i < cfg.horizontalChains; i++) {
    const pos = H * (i + 1) / (cfg.horizontalChains + 1) + rng.range(-cfg.chainJitter, cfg.chainJitter) * H;
    makeChain(false, pos, i + 11);
  }
  for (const c of chains) for (let i = 0; i < c.line.length - 1; i++) paintSegment(map, c.line[i], c.line[i + 1], c.thick[i], 0);
  map.ridges = chains.map((c) => c.line);

  // --- zones before passes (used to keep capitals separated by mountains)
  {
    const { labels } = labelRegions(map);
    for (let i = 0; i < labels.length; i++) map.zones[i] = labels[i];
  }

  // --- passes: narrow corridors across each main chain
  for (const c of chains) {
    const line = c.line;
    let acc = 0, next = rng.range(cfg.passSpacingMin, cfg.passSpacingMax) * 0.6;
    const local: Vec[] = [];
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i], b = line[i + 1];
      const seg = Math.hypot(b.x - a.x, b.y - a.y);
      while (acc + seg >= next) {
        const t = (next - acc) / seg;
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        if (p.x > cs * 4 && p.y > cs * 4 && p.x < W - cs * 4 && p.y < H - cs * 4) local.push(p);
        next += rng.range(cfg.passSpacingMin, cfg.passSpacingMax);
      }
      acc += seg;
    }
    while (local.length < cfg.minPassesPerChain) {
      const i = rng.int(2, line.length - 3);
      local.push({ ...line[i] });
    }
    for (const p of local) {
      // tangent from nearest segment
      let bi = 0, bd = Infinity;
      for (let i = 0; i < line.length - 1; i++) { const d = Math.hypot(line[i].x - p.x, line[i].y - p.y); if (d < bd) { bd = d; bi = i; } }
      const a = line[bi], b = line[Math.min(bi + 1, line.length - 1)];
      const tl = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const nx = -(b.y - a.y) / tl, ny = (b.x - a.x) / tl;
      const L = (cfg.chainThicknessMax + 3) * cs;
      paintSegment(map, { x: p.x - nx * L, y: p.y - ny * L }, { x: p.x + nx * L, y: p.y + ny * L }, cfg.passHalfWidthCells, 1);
      map.passes.push(p);
    }
  }

  // --- extra short ridges for texture (may create pockets; fixed below)
  for (let r = 0; r < cfg.extraRidges; r++) {
    const start = { x: rng.range(W * 0.08, W * 0.92), y: rng.range(H * 0.08, H * 0.92) };
    let ang = rng.range(0, Math.PI * 2);
    const length = rng.range(cfg.extraRidgeLengthMin, cfg.extraRidgeLengthMax);
    const line: Vec[] = [start];
    let p = start;
    for (let t = 0; t < length; t += cfg.chainStep) {
      ang += rng.range(-0.4, 0.4);
      p = { x: p.x + Math.cos(ang) * cfg.chainStep, y: p.y + Math.sin(ang) * cfg.chainStep };
      line.push(p);
    }
    for (let i = 0; i < line.length - 1; i++) paintSegment(map, line[i], line[i + 1], cfg.chainThicknessMin * 0.8, 0);
    map.ridges.push(line);
  }

  // --- lakes: organic noise-distorted blobs of impassable water, away from passes
  const lakeNoise = new ValueNoise(hashSeed(seed, 8));
  for (let l = 0, tries = 0; l < cfg.lakes && tries < cfg.lakes * 40; tries++) {
    const r = rng.range(cfg.lakeRadiusMin, cfg.lakeRadiusMax);
    const c = { x: rng.range(W * 0.06 + r, W * 0.94 - r), y: rng.range(H * 0.06 + r, H * 0.94 - r) };
    if (map.passes.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < r + cfg.lakePassClearance)) continue;
    if (map.lakes.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < r + cfg.lakeRadiusMax)) continue;
    const ang = rng.range(0, Math.PI), stretch = rng.range(1, cfg.lakeMaxStretch);
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const ext = r * stretch * 1.6;
    for (let cy = Math.max(0, Math.floor((c.y - ext) / cs)); cy <= Math.min(map.gh - 1, Math.floor((c.y + ext) / cs)); cy++)
      for (let cx = Math.max(0, Math.floor((c.x - ext) / cs)); cx <= Math.min(map.gw - 1, Math.floor((c.x + ext) / cs)); cx++) {
        const x = (cx + 0.5) * cs - c.x, y = (cy + 0.5) * cs - c.y;
        const u = (x * ca + y * sa) / stretch, v = -x * sa + y * ca;
        const d = Math.hypot(u, v) / r;
        const n = lakeNoise.fbm(((cx + 0.5) * cs) * cfg.lakeNoiseScale, ((cy + 0.5) * cs) * cfg.lakeNoiseScale, 3);
        if (d < 1 + (n - 0.5) * cfg.lakeShapeNoise) { const i = cy * map.gw + cx; map.passable[i] = 0; map.water[i] = 1; }
      }
    map.lakes.push(c);
    l++;
  }
  // smooth shorelines (majority filter) so lakes have no single-cell jaggies
  for (let pass = 0; pass < 2; pass++) {
    const next = map.water.slice();
    for (let cy = 1; cy < map.gh - 1; cy++) for (let cx = 1; cx < map.gw - 1; cx++) {
      const i = cy * map.gw + cx;
      if (map.water[i] === 0 && map.passable[i] === 0) continue; // mountains untouched
      let wsum = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) wsum += map.water[i + dy * map.gw + dx];
      next[i] = wsum >= 5 ? 1 : 0;
    }
    for (let i = 0; i < next.length; i++) {
      if (map.water[i] === next[i]) continue;
      if (next[i] === 1) { map.water[i] = 1; map.passable[i] = 0; }
      else if (map.water[i] === 1) { map.water[i] = 0; map.passable[i] = 1; }
    }
  }

  ensureConnected(map, cfg.smallPocketCells, cfg.corridorHalfWidthCells);
  for (let i = 0; i < map.water.length; i++) if (map.passable[i] === 1) map.water[i] = 0; // carved corridors are dry land

  // --- rivers (decorative curves, avoid mountains)
  const mdist = mountainDistance(map);
  for (let r = 0, tries = 0; r < cfg.rivers && tries < cfg.rivers * 20; tries++) {
    // start near mountains, or on a lake shore (rivers flow out of lakes)
    let start: Vec | null = null;
    const fromLake = r < map.lakes.length && r % 2 === 0;
    for (let k = 0; k < 400 && !start; k++) {
      const cx = rng.int(4, map.gw - 5), cy = rng.int(4, map.gh - 5);
      const d = mdist[cy * map.gw + cx];
      if (d < 2 || d > 4) continue;
      if (fromLake) {
        const L = map.lakes[r];
        if (Math.hypot((cx + 0.5) * cs - L.x, (cy + 0.5) * cs - L.y) > cfg.lakeRadiusMax * 2) { k += 0; continue; }
        let wet = false;
        for (let dy = -4; dy <= 4 && !wet; dy++) for (let dx = -4; dx <= 4 && !wet; dx++) if (map.water[(cy + dy) * map.gw + cx + dx] === 1) wet = true;
        if (!wet) continue;
      }
      start = { x: (cx + 0.5) * cs, y: (cy + 0.5) * cs };
    }
    if (!start) continue;
    // head away from the nearest mountain, toward an edge
    let ang = rng.range(0, Math.PI * 2);
    const pts: Vec[] = [start];
    let p = start;
    for (let s = 0; s < cfg.riverMaxSteps; s++) {
      let ok = false;
      for (const dAng of [0, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5]) {
        const a2 = ang + dAng + rng.range(-cfg.riverTurn, cfg.riverTurn);
        const q = { x: p.x + Math.cos(a2) * cfg.riverStep, y: p.y + Math.sin(a2) * cfg.riverStep };
        if (q.x < 0 || q.y < 0 || q.x >= W || q.y >= H) { pts.push(q); ok = false; s = cfg.riverMaxSteps; break; }
        const qi = Math.floor(q.y / cs) * map.gw + Math.floor(q.x / cs);
        if (mdist[qi] >= 2 && !pts.some((o, oi) => oi < pts.length - 3 && Math.hypot(o.x - q.x, o.y - q.y) < cfg.riverStep * 1.5)) {
          p = q; ang = a2; pts.push(q); ok = true; break;
        }
      }
      if (!ok) break;
    }
    if (pts.length < 10) continue;
    map.rivers.push({ points: pts });
    r++;
  }
  for (const rv of map.rivers) for (let i = 0; i < rv.points.length - 1; i++) {
    const a = rv.points[i], b = rv.points[i + 1];
    const r = cfg.riverBonusCells * cs;
    const minX = Math.max(0, Math.floor((Math.min(a.x, b.x) - r) / cs)), maxX = Math.min(map.gw - 1, Math.floor((Math.max(a.x, b.x) + r) / cs));
    const minY = Math.max(0, Math.floor((Math.min(a.y, b.y) - r) / cs)), maxY = Math.min(map.gh - 1, Math.floor((Math.max(a.y, b.y) + r) / cs));
    for (let cy = minY; cy <= maxY; cy++) for (let cx = minX; cx <= maxX; cx++) {
      if (distToPolyline({ x: (cx + 0.5) * cs, y: (cy + 0.5) * cs }, [a, b]) <= r) map.nearRiver[cy * map.gw + cx] = 1;
    }
  }

  // --- settlement sites (Poisson-disc by dart throwing)
  const md2 = mountainDistance(map);
  const sites: Vec[] = [];
  const margin = cfg.siteEdgeMarginCells;
  for (let k = 0; k < cfg.siteTries && sites.length < 4000; k++) {
    const cx = rng.int(margin, map.gw - 1 - margin), cy = rng.int(margin, map.gh - 1 - margin);
    if (!passableCell(map, cx, cy) || md2[cy * map.gw + cx] < cfg.siteMountainClearanceCells) continue;
    const p = { x: (cx + 0.5) * cs, y: (cy + 0.5) * cs };
    if (sites.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < cfg.siteMinDistance)) continue;
    sites.push(p);
  }
  map.sites = sites;
  return map;
}
