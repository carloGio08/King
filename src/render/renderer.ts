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
  private bordersVersion = -1;

  constructor(public canvas: HTMLCanvasElement, public world: World) {
    this.ctx = canvas.getContext('2d')!;
    this.camera = new Camera(world.map.width, world.map.height);
    this.tiles = new TiledMap(world.map, world.state.seed, world.data);
    this.tiles.overlay = (c, scale) => this.paintBorders(c, scale);
    this.resize();
  }

  /** Map overview canvas (minimap). */
  get overview(): HTMLCanvasElement { return this.tiles.overview; }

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
    const bordersChanged = this.borders.update(this.world) || this.bordersVersion !== this.world.state.influenceVersion;
    this.bordersVersion = this.world.state.influenceVersion;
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
      if (!res.tiled) { // zoomed-out overview: borders drawn live on top
        v.setTransform(this.dpr * cam.zoom, 0, 0, this.dpr * cam.zoom, this.dpr * (W / 2 - cam.x * cam.zoom), this.dpr * (H / 2 - cam.y * cam.zoom));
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
    const showName = this.camera.zoom > 0.35 || cap || s.type === 'city' || s.type === 'castle';
    const g = garrisonSoldiers(world, s.id);
    if (showName) { this.label(s.name, p.x, ly + 6, Math.round(11 + 2 * Math.min(1, k)), INK, true); ly += 14; }
    if (g > 0 && (this.camera.zoom > 0.3 || selected)) this.label(`⚑ ${Math.round(g)}`, p.x, ly + 4, 10, hexToRgba(INK, 0.85));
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
    this.label(`${Math.round(a.soldiers)}`, p.x, yb + 6, Math.round(12 + 2 * Math.min(1, k)), INK);
    bar(ctx, p.x - 14 * k, yb + 14, 28 * k, 3, a.morale / 100, moraleColor(a.morale));
    const low = supplyRatio(world, a) < world.data.balance.army.lowFoodWarning;
    drawGrain(ctx, p.x + 14 * k + 6, yb + 15, 9, low);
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
