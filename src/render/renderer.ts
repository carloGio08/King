import type { Army, Settlement, Vec, World } from '../sim/types';
import { Camera } from './camera';
import { BorderCache } from './borders';
import { TiledMap } from './mapLayer';
import { PAPER, hexToRgba } from './palette';
import { SEPIA, bar, drawArmyMark, drawCamp, drawCastle, drawCity, drawGrain, drawRuin, drawSwords, drawVillage, moraleColor } from './icons';

const INK = SEPIA;
/** Symbol sizes (CSS px at icon scale 1). */
const SYMBOL_SIZE: Record<Settlement['type'], number> = { camp: 30, village: 40, city: 56, castle: 50, ruin: 34 };
export const LABEL_FONT = "'IM Fell English', Georgia, 'Times New Roman', serif";
import { garrisonSoldiers, getArmy, getSettlement, supplyRatio } from '../sim/query';
import { effectiveForce } from '../sim/quality';
import { armySpeed } from '../sim/armies';
import { defends } from '../sim/combat';
import { isCapital } from '../sim/settlements';
import { Rng, hashSeed } from '../sim/rng';

export interface ViewState {
  selectedArmyId: number | null;
  selectedSettlementId: number | null;
  hoverWorld: Vec | null;
  pendingMode: string | null;
}

export function formatTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export class Renderer {
  ctx: CanvasRenderingContext2D;
  camera: Camera;
  tiles: TiledMap;
  borders = new BorderCache();
  dpr = 1;
  prevPos = new Map<number, Vec>();
  curPos = new Map<number, Vec>();
  private view = document.createElement('canvas');
  private viewKey = '';
  private viewComplete = false;
  private groundKey = '';

  constructor(public canvas: HTMLCanvasElement, public world: World) {
    this.ctx = canvas.getContext('2d')!;
    this.camera = new Camera(world.map.width, world.map.height);
    this.tiles = new TiledMap(world.map, world.state.seed, world.data);
    this.tiles.overlay = (c, scale) => { this.paintGround(c, scale); this.paintBorders(c, scale); };
    this.resize();
  }

  /** Map overview canvas (minimap). */
  get overview(): HTMLCanvasElement { return this.tiles.overview; }

  /** Things that belong to the land itself: tilled fields around towns, roads between them, battle scars. */
  private paintGround(c: CanvasRenderingContext2D, pxPerUnit: number) {
    const w = this.world, map = w.map, cs = map.cellSize;
    const dry = (x: number, y: number) => { const cx = Math.floor(x / cs), cy = Math.floor(y / cs); return cx >= 0 && cy >= 0 && cx < map.gw && cy < map.gh && map.passable[cy * map.gw + cx] === 1; };
    c.lineCap = 'round'; c.lineJoin = 'round';
    // fields
    for (const s of w.state.settlements) {
      if (s.type === 'ruin') continue;
      const n = { camp: 0, village: 6, city: 11, castle: 4, ruin: 0 }[s.type];
      const rng = new Rng(hashSeed(w.state.seed ^ 0xf1e1d, s.id));
      for (let k = 0; k < n; k++) {
        const ang = rng.range(0, Math.PI * 2), r = rng.range(34, s.type === 'city' ? 95 : 70);
        const x = s.x + Math.cos(ang) * r, y = s.y + Math.sin(ang) * r * 0.8;
        if (!dry(x, y)) continue;
        const fw = rng.range(16, 28), fh = rng.range(10, 17), rot = rng.range(-0.5, 0.5);
        c.save(); c.translate(x, y); c.rotate(rot);
        c.fillStyle = rng.next() < 0.5 ? 'rgba(198,170,92,0.28)' : 'rgba(132,150,86,0.24)';
        c.beginPath(); c.rect(-fw / 2, -fh / 2, fw, fh); c.fill();
        c.strokeStyle = 'rgba(58,42,28,0.32)'; c.lineWidth = Math.max(0.6, 0.7 / pxPerUnit); c.stroke();
        c.strokeStyle = 'rgba(58,42,28,0.18)';
        c.beginPath(); for (let t = -fw / 2 + 3; t < fw / 2; t += 3.5) { c.moveTo(t, -fh / 2); c.lineTo(t, fh / 2); } c.stroke();
        c.restore();
      }
    }
    // roads between nearby towns of the same nation
    const roadMax = (w.data.balance.influence.radius.village * 2 + w.data.balance.influence.linkGapCells) * cs;
    const byNation = new Map<number, Settlement[]>();
    for (const s of w.state.settlements) if (s.owner !== null && s.type !== 'ruin') (byNation.get(s.owner) ?? byNation.set(s.owner, []).get(s.owner)!).push(s);
    c.strokeStyle = 'rgba(110,80,50,0.55)'; c.lineWidth = Math.max(1.4, 1.1 / pxPerUnit); c.setLineDash([5, 4]);
    for (const list of byNation.values()) {
      const done = new Set<string>();
      for (const a of list) {
        const near = list.filter((b) => b !== a && Math.hypot(b.x - a.x, b.y - a.y) <= roadMax).sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y)).slice(0, 2);
        for (const b of near) {
          const key = a.id < b.id ? `${a.id},${b.id}` : `${b.id},${a.id}`;
          if (done.has(key)) continue; done.add(key);
          let ok = true;
          for (let t = 0.1; t < 0.9 && ok; t += 0.04) if (!dry(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) ok = false;
          if (!ok) continue;
          const rng = new Rng(hashSeed(w.state.seed ^ 0x40ad, a.id * 7919 + b.id));
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, d = Math.hypot(b.x - a.x, b.y - a.y);
          const bend = rng.range(-0.12, 0.12) * d;
          const cx = mx - ((b.y - a.y) / d) * bend, cy = my + ((b.x - a.x) / d) * bend;
          c.beginPath(); c.moveTo(a.x, a.y); c.quadraticCurveTo(cx, cy, b.x, b.y); c.stroke();
        }
      }
    }
    c.setLineDash([]);
    // battle scars: trampled earth, crossed blades, graves for the big ones
    for (const m of w.state.battleMarks) {
      const r = 18 + Math.sqrt(m.losses) * 1.6;
      const g = c.createRadialGradient(m.x, m.y, 0, m.x, m.y, r);
      g.addColorStop(0, 'rgba(95,62,38,0.30)'); g.addColorStop(0.6, 'rgba(95,62,38,0.14)'); g.addColorStop(1, 'rgba(95,62,38,0)');
      c.fillStyle = g; c.beginPath(); c.arc(m.x, m.y, r, 0, Math.PI * 2); c.fill();
      // blood: irregular dark-red stains, more and wider the more men fell
      const br = new Rng(hashSeed(w.state.seed ^ 0xb100d, m.id));
      const stains = 3 + Math.min(12, Math.floor(m.losses / 90));
      for (let k = 0; k < stains; k++) {
        const ang = br.range(0, Math.PI * 2), rr = br.range(0, r * 0.75);
        const sx = m.x + Math.cos(ang) * rr, sy = m.y + Math.sin(ang) * rr;
        const size = br.range(3, 5 + Math.sqrt(m.losses) * 0.22);
        for (let b = 0; b < 4; b++) {
          const bx = sx + br.range(-size * 0.6, size * 0.6), by = sy + br.range(-size * 0.4, size * 0.4), bs = size * br.range(0.45, 0.9);
          const bg = c.createRadialGradient(bx, by, 0, bx, by, bs);
          bg.addColorStop(0, 'rgba(120,18,14,0.55)'); bg.addColorStop(0.7, 'rgba(120,18,14,0.32)'); bg.addColorStop(1, 'rgba(120,18,14,0)');
          c.fillStyle = bg; c.beginPath(); c.ellipse(bx, by, bs, bs * br.range(0.55, 0.95), br.range(0, Math.PI), 0, Math.PI * 2); c.fill();
        }
        c.fillStyle = 'rgba(105,16,12,0.6)';
        for (let d = 0; d < 3; d++) { c.beginPath(); c.arc(sx + br.range(-size * 1.6, size * 1.6), sy + br.range(-size * 1.2, size * 1.2), br.range(0.6, 1.6), 0, Math.PI * 2); c.fill(); }
      }
      c.strokeStyle = 'rgba(58,42,28,0.75)'; c.lineWidth = Math.max(1, 1 / pxPerUnit);
      const s2 = 7;
      c.beginPath(); c.moveTo(m.x - s2, m.y + s2); c.lineTo(m.x + s2, m.y - s2); c.moveTo(m.x + s2, m.y + s2); c.lineTo(m.x - s2, m.y - s2);
      c.moveTo(m.x - s2 * 0.8, m.y + s2 * 0.3); c.lineTo(m.x - s2 * 0.3, m.y + s2 * 0.8); c.moveTo(m.x + s2 * 0.8, m.y + s2 * 0.3); c.lineTo(m.x + s2 * 0.3, m.y + s2 * 0.8); c.stroke();
      const graves = Math.min(7, Math.floor(m.losses / 250));
      const rng = new Rng(hashSeed(w.state.seed ^ 0x6a7e, m.id));
      c.lineWidth = Math.max(0.8, 0.8 / pxPerUnit);
      for (let k = 0; k < graves; k++) {
        const ang = rng.range(0, Math.PI * 2), rr = rng.range(r * 0.35, r * 0.8);
        const x = m.x + Math.cos(ang) * rr, y = m.y + Math.sin(ang) * rr;
        c.beginPath(); c.moveTo(x, y - 4); c.lineTo(x, y + 3); c.moveTo(x - 2.2, y - 1.8); c.lineTo(x + 2.2, y - 1.8); c.stroke();
      }
    }
  }

  /** Borders in world coordinates; `pxPerUnit` keeps line widths constant on screen-sized output. */
  private paintBorders(c: CanvasRenderingContext2D, pxPerUnit: number) {
    c.lineJoin = 'round';
    for (const b of this.borders.borders) { c.fillStyle = hexToRgba(b.color, 0.16); c.fill(b.path, 'evenodd'); }
    for (const b of this.borders.borders) {
      c.strokeStyle = hexToRgba(b.color, 0.3); c.lineWidth = 6 / pxPerUnit; c.stroke(b.path);
      c.strokeStyle = hexToRgba(b.color, 0.95); c.lineWidth = 1.8 / pxPerUnit; c.stroke(b.path);
    }
  }

  /** Terrain tiles + borders, cached per camera view; rebuilt on camera moves, border events, or while tiles load. */
  private drawStaticLayer() {
    const { ctx, camera: cam } = this;
    const st = this.world.state;
    const lastMark = st.battleMarks.length ? st.battleMarks[st.battleMarks.length - 1].id : 0;
    const groundKey = `${st.influenceVersion}|${st.settlements.length}|${lastMark}|${st.settlements.reduce((h, x) => (h * 31 + x.id + x.type.length) | 0, 0)}`;
    const bordersChanged = this.borders.update(this.world) || this.groundKey !== groundKey;
    this.groundKey = groundKey;
    if (bordersChanged) this.tiles.overlayVersion++;
    const W = cam.width, H = cam.height;
    const key = `${cam.x.toFixed(2)},${cam.y.toFixed(2)},${cam.zoom.toFixed(4)},${W},${H},${this.dpr}`;
    if (bordersChanged || key !== this.viewKey || !this.viewComplete) {
      this.viewKey = key;
      if (this.view.width !== this.canvas.width || this.view.height !== this.canvas.height) { this.view.width = this.canvas.width; this.view.height = this.canvas.height; }
      const v = this.view.getContext('2d')!;
      v.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      v.fillStyle = '#cdb98c'; v.fillRect(0, 0, W, H);
      const tl = cam.toWorld({ x: 0, y: 0 }), br = cam.toWorld({ x: W, y: H });
      const res = this.tiles.draw(v, { x0: tl.x, y0: tl.y, x1: br.x, y1: br.y }, (p) => cam.toScreen(p), cam.zoom * this.dpr, 14);
      this.viewComplete = res.complete;
      if (!res.tiled) { // zoomed-out overview: ground marks and borders drawn live on top
        v.setTransform(this.dpr * cam.zoom, 0, 0, this.dpr * cam.zoom, this.dpr * (W / 2 - cam.x * cam.zoom), this.dpr * (H / 2 - cam.y * cam.zoom));
        this.paintGround(v, cam.zoom);
        this.paintBorders(v, cam.zoom);
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.view, 0, 0);
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.canvas.width = Math.round(w * this.dpr); this.canvas.height = Math.round(h * this.dpr);
    this.camera.resize(w, h);
  }

  /** Call right before each sim step, to interpolate army motion between ticks. */
  snapshot() {
    this.prevPos = this.curPos;
    this.curPos = new Map();
    for (const a of this.world.state.armies) this.curPos.set(a.id, { x: a.x, y: a.y });
  }

  armyPos(a: Army, alpha: number): Vec {
    const p = this.prevPos.get(a.id);
    if (!p || Math.hypot(p.x - a.x, p.y - a.y) > 40) return { x: a.x, y: a.y };
    return { x: p.x + (a.x - p.x) * alpha, y: p.y + (a.y - p.y) * alpha };
  }

  /** Armies standing on a settlement are drawn beside it so both stay visible and tappable. */
  armyScreen(a: Army, alpha: number): Vec {
    const p = this.camera.toScreen(this.armyPos(a, alpha));
    const near = this.world.state.settlements.find((s) => Math.hypot(s.x - a.x, s.y - a.y) < 3 * this.world.map.cellSize);
    if (near) { const k = this.iconScale(); p.x += (SYMBOL_SIZE[near.type] * 0.62 + 16) * k; p.y += 8 * k; }
    return p;
  }

/** Symbols scale with the map (like the terrain) within readable limits. */
  iconScale(): number { return Math.max(0.55, Math.min(1.5, 0.3 + this.camera.zoom * 1.0)); }

  draw(view: ViewState, alpha: number, time: number) {
    const { ctx, camera: cam, world } = this;
    const W = cam.width, H = cam.height;
    // static layer: parchment map + borders, composed on influence events and cached per camera view
    this.drawStaticLayer();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const k = this.iconScale();
    const visible = (p: Vec, m = 60) => p.x > -m && p.y > -m && p.x < W + m && p.y < H + m;

    // selected army path preview
    const sel = getArmy(world, view.selectedArmyId);
    if (sel) this.drawOrders(sel, alpha);

    // sieges (rings) under settlements
    for (const sg of world.state.sieges) {
      const s = getSettlement(world, sg.settlementId); if (!s) continue;
      const p = cam.toScreen(s); if (!visible(p)) continue;
      const r = 34 * k;
      const col = world.state.nations[sg.nation].color;
      ctx.lineWidth = 6 * k; ctx.strokeStyle = 'rgba(58,42,28,0.14)';
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = hexToRgba(col, 0.85); ctx.lineWidth = 4.5 * k; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(p.x, p.y, r, -Math.PI / 2, -Math.PI / 2 + (sg.progress / 100) * Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 1; ctx.strokeStyle = hexToRgba(INK, 0.8);
      ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.arc(p.x, p.y, r + 5 * k, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      this.label(`${Math.floor(sg.progress)}%${sg.mode === 'assault' ? ' · assalto' : ''}${sg.rate < 0 ? ' ↓' : ''}`, p.x, p.y - r - 9 * k, 12, INK, true);
    }

    // settlements
    for (const s of world.state.settlements) {
      const p = cam.toScreen(s); if (!visible(p)) continue;
      this.drawSettlement(s, p, k, time, s.id === view.selectedSettlementId);
    }

    // armies (garrisons are shown on their settlement)
    for (const a of world.state.armies) {
      if (a.status === 'garrison') continue;
      const p = this.armyScreen(a, alpha); if (!visible(p)) continue;
      this.drawArmy(a, p, k, a.id === view.selectedArmyId, time);
    }

    // battles on top
    for (const b of world.state.battles) {
      const A = getArmy(world, b.a), B = getArmy(world, b.b);
      if (!A || !B) continue;
      const p = cam.toScreen({ x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 });
      if (!visible(p)) continue;
      const pulse = 1 + Math.sin(time * 6) * 0.06;
      const g = ctx.createRadialGradient(p.x, p.y - 26 * k, 2, p.x, p.y - 26 * k, 20 * k);
      g.addColorStop(0, 'rgba(236,220,181,0.95)'); g.addColorStop(1, 'rgba(236,220,181,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y - 26 * k, 20 * k, 0, Math.PI * 2); ctx.fill();
      drawSwords(ctx, p.x, p.y - 26 * k, 22 * k * pulse);
      const fA = effectiveForce(world, A, defends(world, b, A)), fB = effectiveForce(world, B, defends(world, b, B));
      const w = 70 * k;
      const cA = world.state.nations[A.nation].color, cB = world.state.nations[B.nation].color;
      bar(ctx, p.x - w - 4, p.y - 52 * k, w, 4, A.morale / 100, cA);
      bar(ctx, p.x + 4, p.y - 52 * k, w, 4, B.morale / 100, cB);
      const ratio = fA >= fB ? `${(fA / Math.max(fB, 1e-6)).toFixed(1)} : 1` : `1 : ${(fB / Math.max(fA, 1e-6)).toFixed(1)}`;
      this.label(ratio, p.x, p.y - 62 * k, 13, INK, true);
    }

    // kingdom names across their lands when zoomed out
    if (cam.zoom < 0.42) {
      for (const b of this.borders.borders) {
        const n = world.state.nations[b.nation];
        if (b.cells < 900 || n.kind === 'tribe') continue;
        const p = cam.toScreen({ x: b.cx, y: b.cy });
        if (!visible(p, 200)) continue;
        const size = Math.max(12, Math.min(30, Math.sqrt(b.cells) * world.map.cellSize * cam.zoom * 0.11));
        ctx.save();
        ctx.font = `${size}px 'IM Fell English SC', ${LABEL_FONT}`;
        (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${Math.round(size * 0.18)}px`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(236,222,186,0.7)'; ctx.strokeText(n.name.toUpperCase(), p.x, p.y);
        ctx.fillStyle = hexToRgba(b.color, 0.85); ctx.fillText(n.name.toUpperCase(), p.x, p.y);
        ctx.restore();
      }
    }

    // order-target hint
    if (sel && view.hoverWorld && view.pendingMode) {
      const p = cam.toScreen(view.hoverWorld);
      ctx.strokeStyle = INK; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.arc(p.x, p.y, 10, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    }
  }

  label(text: string, x: number, y: number, size: number, color: string, italic = false) {
    const ctx = this.ctx;
    ctx.font = `${italic ? 'italic ' : ''}${size}px ${LABEL_FONT}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(236,222,186,0.85)'; ctx.strokeText(text, x, y);
    ctx.fillStyle = color; ctx.fillText(text, x, y);
  }

  drawSettlement(s: Settlement, p: Vec, k: number, time: number, selected: boolean) {
    const { ctx, world } = this;
    const color = s.owner !== null ? world.state.nations[s.owner].color : '#7a6a55';
    const cap = isCapital(world, s);
    const size = SYMBOL_SIZE[s.type] * k;
    if (selected) {
      ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.ellipse(p.x, p.y + size * 0.1, size * 0.8, size * 0.6, 0, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    }
    switch (s.type) {
      case 'camp': drawCamp(ctx, p.x, p.y, size, color); break;
      case 'village': drawVillage(ctx, p.x, p.y, size, color); break;
      case 'city': drawCity(ctx, p.x, p.y, size, color, cap); break;
      case 'castle': drawCastle(ctx, p.x, p.y, size, color, cap); break;
      case 'ruin': drawRuin(ctx, p.x, p.y, size, s.burningUntil !== null, time); break;
    }
    if (cap && s.type === 'village') { ctx.fillStyle = '#d6ad42'; ctx.strokeStyle = INK; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(p.x, p.y - size * 0.55, 3.5 * k, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
    let ly = p.y + size * 0.62;
    if (s.upgrade) {
      const f = (world.state.tick - s.upgrade.startedAt) / Math.max(1, s.upgrade.endsAt - s.upgrade.startedAt);
      bar(ctx, p.x - 16 * k, ly - 2, 32 * k, 3, f, '#b5843a'); ly += 6;
    }
    if (s.assimilation) {
      const f = (world.state.tick - s.assimilation.start) / Math.max(1, s.assimilation.end - s.assimilation.start);
      bar(ctx, p.x - 16 * k, ly - 2, 32 * k, 3, f, '#8a56a8'); ly += 6;
    }
    if (s.pendingOutcome) {
      const a = 0.5 + 0.5 * Math.sin(time * 8);
      ctx.strokeStyle = `rgba(179,70,60,${a})`; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.ellipse(p.x, p.y + size * 0.1, size * 0.75, size * 0.55, 0, 0, Math.PI * 2); ctx.stroke();
    }
    const fs = Math.round(Math.min(22, 13 * k));
    const showName = fs >= 9 || ((cap || s.type === 'city' || s.type === 'castle') && fs >= 7) || selected;
    const g = garrisonSoldiers(world, s.id);
    if (showName) { this.label(s.name, p.x, ly + fs * 0.45, Math.max(9, fs), INK, true); ly += Math.max(9, fs) + 2; }
    if (g > 0 && (fs >= 9 || selected)) this.label(`⚑ ${Math.round(g)}`, p.x, ly + 4, Math.max(9, Math.round(fs * 0.8)), hexToRgba(INK, 0.85));
  }

  drawArmy(a: Army, p: Vec, k: number, selected: boolean, time: number) {
    const { ctx, world } = this;
    const color = world.state.nations[a.nation].color;
    const s = 34 * k;
    if (selected) {
      ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.ellipse(p.x, p.y + s * 0.2, s * 0.75, s * 0.55, 0, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      const r = world.data.balance.army.actionRadiusCells * world.map.cellSize * this.camera.zoom;
      ctx.strokeStyle = hexToRgba(color, 0.55); ctx.setLineDash([2, 6]); ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    }
    drawArmyMark(ctx, p.x, p.y - s * 0.15, s, color, a.soldiers, a.status === 'routing');
    if (a.general) { ctx.fillStyle = '#d6ad42'; ctx.strokeStyle = INK; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(p.x + s * 0.5, p.y - s * 0.95, 3.2 * k, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
    const yb = p.y + s * 0.42;
    const fs = Math.max(9, Math.round(Math.min(20, 13 * k)));
    this.label(`${Math.round(a.soldiers)}`, p.x, yb + fs * 0.5, fs, INK);
    bar(ctx, p.x - Math.max(10, 14 * k), yb + fs + 3, Math.max(20, 28 * k), 3, a.morale / 100, moraleColor(a.morale));
    const low = supplyRatio(world, a) < world.data.balance.army.lowFoodWarning;
    drawGrain(ctx, p.x + Math.max(10, 14 * k) + 6, yb + fs + 4, Math.max(7, 9 * Math.min(1.3, k)), low);
    if (a.status === 'founding') {
      const f = a.foundProgress / world.data.balance.settlement.foundSeconds;
      ctx.strokeStyle = '#b5843a'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(p.x, p.y, s * 0.8, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2); ctx.stroke();
    }
    if (a.status === 'routing') this.label('in rotta', p.x, p.y - s * 1.2, 11, '#a5382f', true);
    void time;
  }

  drawOrders(a: Army, alpha: number) {
    const { ctx, camera: cam, world } = this;
    const pts: Vec[] = [this.armyPos(a, alpha)];
    if (a.path) for (let i = a.pathIndex; i < a.path.length; i++) pts.push(a.path[i]);
    const targetOf = (o: Army['orders'][number]): Vec | null => {
      switch (o.kind) {
        case 'move': case 'found': return o;
        case 'retreat': return o;
        case 'refuge': case 'siege': return getSettlement(world, o.settlementId) ?? null;
        case 'attack': case 'merge': case 'pursue': return getArmy(world, o.targetId) ?? null;
        case 'reinforce': { const b = world.state.battles.find((x) => x.id === o.battleId); return b ? { x: b.x, y: b.y } : null; }
      }
    };
    a.orders.forEach((o, i) => { if (i === 0 && a.path) return; const t = targetOf(o); if (t) pts.push(t); });
    if (pts.length < 2) return;
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    const sp = pts.map((p) => cam.toScreen(p));
    ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.setLineDash([7, 6]);
    ctx.beginPath(); ctx.moveTo(sp[0].x, sp[0].y); for (let i = 1; i < sp.length; i++) ctx.lineTo(sp[i].x, sp[i].y); ctx.stroke();
    ctx.setLineDash([]);
    for (let i = 1; i < sp.length; i++) if (i === sp.length - 1 || a.orders.length > 1) {
      ctx.fillStyle = PAPER; ctx.beginPath(); ctx.arc(sp[i].x, sp[i].y, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    const eta = len / armySpeed(world, a);
    const end = sp[sp.length - 1];
    this.label(`⏱ ${formatTime(eta)}`, end.x, end.y - 14, 12, INK);
  }
}
