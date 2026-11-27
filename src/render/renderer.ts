import type { Army, Settlement, Vec, World } from '../sim/types';
import { Camera } from './camera';
import { BorderCache } from './borders';
import { renderStaticMap } from './mapLayer';
import { INK, MAP_SCALE, PAPER, hexToRgba } from './palette';
import { bar, drawCastle, drawCity, drawFlag, drawFoodIcon, drawHouse, drawRuin, drawSwords, drawTent, moraleColor } from './icons';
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
  mapCanvas: HTMLCanvasElement;
  borders = new BorderCache();
  dpr = 1;
  prevPos = new Map<number, Vec>();
  curPos = new Map<number, Vec>();

  composed: HTMLCanvasElement;
  private composedVersion = -1;
  private view = document.createElement('canvas');
  private viewKey = '';

  constructor(public canvas: HTMLCanvasElement, public world: World) {
    this.ctx = canvas.getContext('2d')!;
    this.camera = new Camera(world.map.width, world.map.height);
    this.mapCanvas = renderStaticMap(world.map, world.state.seed, world.data);
    this.composed = document.createElement('canvas');
    this.composed.width = this.mapCanvas.width; this.composed.height = this.mapCanvas.height;
    this.resize();
  }

  /** Rebuilds map+borders only when the influence version changes (borders are event driven). */
  private compose() {
    if (!this.borders.update(this.world) && this.composedVersion === this.world.state.influenceVersion) return false;
    this.composedVersion = this.world.state.influenceVersion;
    const c = this.composed.getContext('2d')!;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(this.mapCanvas, 0, 0);
    c.setTransform(MAP_SCALE, 0, 0, MAP_SCALE, 0, 0);
    c.lineJoin = 'round';
    for (const b of this.borders.borders) { c.fillStyle = hexToRgba(b.color, 0.17); c.fill(b.path, 'evenodd'); }
    for (const b of this.borders.borders) {
      c.strokeStyle = hexToRgba(b.color, 0.35); c.lineWidth = 5; c.stroke(b.path);
      c.strokeStyle = b.color; c.lineWidth = 1.8; c.stroke(b.path);
    }
    return true;
  }

  private drawStaticLayer() {
    const { ctx, camera: cam, world } = this;
    const recomposed = this.compose();
    const W = cam.width, H = cam.height;
    const key = `${cam.x.toFixed(2)},${cam.y.toFixed(2)},${cam.zoom.toFixed(4)},${W},${H},${this.dpr}`;
    if (recomposed || key !== this.viewKey) {
      this.viewKey = key;
      if (this.view.width !== this.canvas.width || this.view.height !== this.canvas.height) { this.view.width = this.canvas.width; this.view.height = this.canvas.height; }
      const v = this.view.getContext('2d')!;
      v.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      v.fillStyle = '#cdb98c'; v.fillRect(0, 0, W, H);
      const tl = cam.toWorld({ x: 0, y: 0 }), br = cam.toWorld({ x: W, y: H });
      const sx = Math.max(0, tl.x), sy = Math.max(0, tl.y), ex = Math.min(world.map.width, br.x), ey = Math.min(world.map.height, br.y);
      if (ex > sx && ey > sy) {
        const d0 = cam.toScreen({ x: sx, y: sy }), d1 = cam.toScreen({ x: ex, y: ey });
        v.imageSmoothingEnabled = true;
        v.drawImage(this.composed, sx * MAP_SCALE, sy * MAP_SCALE, (ex - sx) * MAP_SCALE, (ey - sy) * MAP_SCALE, d0.x, d0.y, d1.x - d0.x, d1.y - d0.y);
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
    const near = this.world.state.settlements.some((s) => Math.abs(s.x - a.x) < 12 && Math.abs(s.y - a.y) < 12);
    if (near) p.x += 24 * this.iconScale();
    return p;
  }

  iconScale(): number { return Math.max(0.7, Math.min(1.6, 0.55 + this.camera.zoom * 0.9)); }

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
      const r = 30 * k;
      const col = world.state.nations[sg.nation].color;
      ctx.lineWidth = 7 * k; ctx.strokeStyle = 'rgba(43,33,24,0.25)';
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = col; ctx.lineWidth = 5 * k;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, -Math.PI / 2, -Math.PI / 2 + (sg.progress / 100) * Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 1; ctx.strokeStyle = INK;
      ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.arc(p.x, p.y, r + 5 * k, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      this.label(`${Math.floor(sg.progress)}%${sg.mode === 'assault' ? ' ⚔' : ''}${sg.rate < 0 ? ' ↓' : ''}`, p.x, p.y - r - 8 * k, 11, col);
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
      ctx.fillStyle = 'rgba(236,220,181,0.85)';
      ctx.beginPath(); ctx.arc(p.x, p.y - 26 * k, 14 * k, 0, Math.PI * 2); ctx.fill();
      drawSwords(ctx, p.x, p.y - 26 * k, 20 * k * pulse);
      const fA = effectiveForce(world, A, defends(world, b, A)), fB = effectiveForce(world, B, defends(world, b, B));
      const w = 70 * k;
      const cA = world.state.nations[A.nation].color, cB = world.state.nations[B.nation].color;
      bar(ctx, p.x - w - 4, p.y - 52 * k, w, 6 * k, A.morale / 100, cA);
      bar(ctx, p.x + 4, p.y - 52 * k, w, 6 * k, B.morale / 100, cB);
      const ratio = fA >= fB ? `${(fA / Math.max(fB, 1e-6)).toFixed(1)} : 1` : `1 : ${(fB / Math.max(fA, 1e-6)).toFixed(1)}`;
      this.label(ratio, p.x, p.y - 60 * k, 12, INK);
    }

    // order-target hint
    if (sel && view.hoverWorld && view.pendingMode) {
      const p = cam.toScreen(view.hoverWorld);
      ctx.strokeStyle = INK; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.arc(p.x, p.y, 10, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    }
  }

  label(text: string, x: number, y: number, size: number, color: string, italic = false) {
    const ctx = this.ctx;
    ctx.font = `${italic ? 'italic ' : ''}600 ${size}px Georgia, 'Times New Roman', serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(236,220,181,0.9)'; ctx.strokeText(text, x, y);
    ctx.fillStyle = color; ctx.fillText(text, x, y);
  }

  drawSettlement(s: Settlement, p: Vec, k: number, time: number, selected: boolean) {
    const { ctx, world } = this;
    const color = s.owner !== null ? world.state.nations[s.owner].color : '#7a6a55';
    const cap = isCapital(world, s);
    if (selected) {
      ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.arc(p.x, p.y, 24 * k, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    }
    switch (s.type) {
      case 'camp': drawTent(ctx, p.x, p.y, 18 * k, color); break;
      case 'village': drawHouse(ctx, p.x, p.y, 20 * k, color); break;
      case 'city': drawCity(ctx, p.x, p.y, 26 * k, color, cap); break;
      case 'castle': drawCastle(ctx, p.x, p.y, 24 * k, color, cap); break;
      case 'ruin': drawRuin(ctx, p.x, p.y, 20 * k, s.burningUntil !== null, time); break;
    }
    if (cap && s.type === 'village') {
      ctx.fillStyle = '#d8b23a'; ctx.strokeStyle = INK; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(p.x, p.y - 16 * k, 4 * k, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    const g = garrisonSoldiers(world, s.id);
    if (g > 0) {
      ctx.fillStyle = color; ctx.strokeStyle = INK; ctx.lineWidth = 1;
      const bx = p.x + 14 * k, by = p.y + 10 * k;
      ctx.beginPath(); ctx.roundRect(bx - 2, by - 7, 30, 14, 3); ctx.fill(); ctx.stroke();
      ctx.font = `bold 10px Georgia, serif`; ctx.fillStyle = PAPER; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(`${Math.round(g)}`, bx + 13, by + 0.5);
    }
    if (s.upgrade) {
      const f = (world.state.tick - s.upgrade.startedAt) / Math.max(1, s.upgrade.endsAt - s.upgrade.startedAt);
      bar(ctx, p.x - 16 * k, p.y + 18 * k, 32 * k, 4, f, '#c08a2e');
    }
    if (s.assimilation) {
      const f = (world.state.tick - s.assimilation.start) / Math.max(1, s.assimilation.end - s.assimilation.start);
      bar(ctx, p.x - 16 * k, p.y + 24 * k, 32 * k, 3, f, '#8a56a8');
    }
    if (s.pendingOutcome) {
      const a = 0.5 + 0.5 * Math.sin(time * 8);
      ctx.strokeStyle = `rgba(184,70,63,${a})`; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(p.x, p.y, 20 * k, 0, Math.PI * 2); ctx.stroke();
    }
    if (this.camera.zoom > 0.55 || cap) this.label(s.name, p.x, p.y + (s.upgrade ? 32 : 26) * k, 11, INK, true);
  }

  drawArmy(a: Army, p: Vec, k: number, selected: boolean, time: number) {
    const { ctx, world } = this;
    const color = world.state.nations[a.nation].color;
    const s = 20 * k;
    if (selected) {
      ctx.fillStyle = hexToRgba(color, 0.18);
      ctx.beginPath(); ctx.arc(p.x, p.y, 20 * k, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.stroke();
      // action radius
      const r = world.data.balance.army.actionRadiusCells * world.map.cellSize * this.camera.zoom;
      ctx.strokeStyle = hexToRgba(color, 0.5); ctx.setLineDash([2, 6]); ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    }
    drawFlag(ctx, p.x - 4 * k, p.y, s, color, a.status === 'routing');
    if (a.general) {
      ctx.fillStyle = '#d8b23a'; ctx.strokeStyle = INK; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(p.x + 10 * k, p.y - 13 * k, 3.5 * k, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    // number of soldiers
    ctx.font = `bold ${Math.round(11 * Math.min(k, 1.3))}px Georgia, serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const txt = `${Math.round(a.soldiers)}`;
    const tw = ctx.measureText(txt).width + 6;
    ctx.fillStyle = PAPER; ctx.strokeStyle = INK; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(p.x - tw / 2, p.y + 10 * k, tw, 13, 3); ctx.fill(); ctx.stroke();
    ctx.fillStyle = INK; ctx.fillText(txt, p.x, p.y + 10 * k + 7);
    // morale bar + food icon
    bar(ctx, p.x - 15 * k, p.y + 10 * k + 15, 30 * k, 4, a.morale / 100, moraleColor(a.morale));
    const low = supplyRatio(world, a) < world.data.balance.army.lowFoodWarning;
    drawFoodIcon(ctx, p.x + 15 * k + 7, p.y + 10 * k + 17, 10, low);
    if (a.status === 'founding') {
      const f = a.foundProgress / world.data.balance.settlement.foundSeconds;
      ctx.strokeStyle = '#c08a2e'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(p.x, p.y, 24 * k, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2); ctx.stroke();
    }
    if (a.status === 'routing') this.label('in rotta', p.x, p.y - 26 * k, 10, '#b8463f', true);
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
