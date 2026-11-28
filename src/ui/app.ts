import type { Army, Settlement, SiegeMode, Vec, World } from '../sim/types';
import type { Command } from '../commands/types';
import { issue, toSave } from '../sim/world';
import { validateCommand, recruitCost, canRecruitAt } from '../commands/apply';
import { Renderer } from '../render/renderer';
import { Minimap } from '../render/minimap';
import { GameLoop } from '../platform/loop';
import { saveGame } from '../platform/save';
import { attachInput } from './input';
import { Notifications } from './notifications';
import { Tutorial } from './tutorial';
import { costText, esc, fmt, mmss, rate } from './format';
import { autonomySeconds, distance, garrisonArmies, garrisonSoldiers, getArmy, getSettlement, government, isBesieged, seconds, siegeOf, supplyRatio, trait } from '../sim/query';
import { effectiveForce, quality } from '../sim/quality';
import { capitalOf, isCapital, canFoundAt } from '../sim/settlements';
import { growthPerMinute, settlementProduction, totalSoldiers, upkeepPerMinute, levyDurationTicks } from '../sim/economy';
import { lootFor, assimilationSeconds, settlementDefense } from '../sim/siege';
import { moraleColor } from '../render/icons';
import { armySpeed } from '../sim/armies';
import { ownerAt, targetRadius } from '../sim/influence';
import { populationShares } from '../sim/victory';

type Mode = null | 'merge';
type Selection = { kind: 'army' | 'settlement'; id: number } | null;

const STATUS_TEXT: Record<Army['status'], string> = {
  idle: 'Fermo', moving: 'In marcia', founding: 'Fonda un accampamento', battle: 'In battaglia', routing: 'In rotta', garrison: 'In guarnigione', sieging: 'Assedia',
};
const TYPE_ICON: Record<string, string> = { camp: '⛺', village: '🏠', city: '🏙', castle: '🏰', ruin: '🔥' };

export class App {
  renderer: Renderer;
  minimap: Minimap;
  loop: GameLoop;
  notes: Notifications;
  tutorial: Tutorial;
  selection: Selection = null;
  mode: Mode = null;
  queue = false;
  siegeMode: SiegeMode = 'blockade';
  showMore = false;
  hover: Vec | null = null;
  pings: { x: number; y: number; t: number }[] = [];
  private panelSig = '';
  private lastUi = 0;
  private outcomeShownFor: number | null = null;
  private modalKind: string | null = null;
  private overlayShown = false;
  private splitValue = 0;
  private recruitValue = 0;
  private saveTimer: number | undefined;
  private catchupEl: HTMLElement | null = null;

  constructor(public world: World, private onNewGame: () => void) {
    const canvas = document.getElementById('map') as HTMLCanvasElement;
    this.renderer = new Renderer(canvas, world);
    this.minimap = new Minimap(document.getElementById('minimap') as HTMLCanvasElement, this.renderer);
    this.notes = new Notifications(document.getElementById('toasts')!, (x, y) => this.renderer.camera.flyTo({ x, y }, Math.max(this.renderer.camera.zoom, 0.7)));
    this.tutorial = new Tutorial(document.getElementById('tutorial')!);
    this.tutorial.snapshot(world, this.player);
    const cap = capitalOf(world, this.player);
    this.renderer.camera.zoom = 0.5;
    if (cap) this.renderer.camera.centerOn(cap);
    this.loop = new GameLoop(world, (alpha, now) => this.frame(alpha, now), () => this.renderer.snapshot());
    attachInput(canvas, {
      tap: (p, shift) => this.onTap(p, shift),
      dragStart: (p) => this.beginDrag(p),
      dragMove: (p) => { if (this.drag) this.drag.to = p; },
      dragEnd: (p, shift) => this.endDrag(p, shift),
      pan: (dx, dy) => this.renderer.camera.pan(dx, dy),
      zoom: (p, f) => this.renderer.camera.zoomAt(p, f),
      hover: (p) => { this.hover = p ? this.renderer.camera.toWorld(p) : null; },
    });
    const mm = document.getElementById('minimap') as HTMLCanvasElement;
    const mmMove = (e: PointerEvent) => { const r = mm.getBoundingClientRect(); this.renderer.camera.centerOn(this.minimap.toWorld(e.clientX - r.left, e.clientY - r.top)); };
    mm.addEventListener('pointerdown', (e) => { mm.setPointerCapture(e.pointerId); mmMove(e); });
    mm.addEventListener('pointermove', (e) => { if (e.buttons || e.pointerType !== 'mouse') mmMove(e); });
    window.addEventListener('resize', () => this.renderer.resize());
    const panel = document.getElementById('panel')!;
    panel.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('[data-a]') as HTMLElement | null;
      if (b && !(b as HTMLButtonElement).disabled) this.action(b.dataset.a!);
    });
    panel.addEventListener('input', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.dataset.slider === 'split') this.splitValue = Number(t.value);
      if (t.dataset.slider === 'recruit') this.recruitValue = Number(t.value);
      this.refreshPanel(true);
    });
    document.getElementById('topbar')!.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('[data-a]') as HTMLElement | null;
      if (b) this.action(b.dataset.a!);
    });
    document.getElementById('modal')!.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('[data-a]') as HTMLElement | null;
      if (b && !(b as HTMLButtonElement).disabled) this.action(b.dataset.a!);
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { if (this.mode) this.mode = null; else this.select(null); this.refreshPanel(true); }
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.save(); });
    this.saveTimer = window.setInterval(() => this.save(), world.data.balance.time.autosaveSeconds * 1000);
    this.buildTopbar();
  }

  get player() { return this.world.state.options.playerNation; }

  start() { this.loop.start(); }
  destroy() { this.loop.stop(); window.clearInterval(this.saveTimer); }

  save() { saveGame(toSave(this.world, Date.now())).catch(() => { /* storage unavailable */ }); }

  send(cmd: Command): boolean {
    const v = validateCommand(this.world, cmd);
    if (!v.ok) { this.notes.show({ type: 'commandRejected', tick: 0, nations: [this.player], text: v.reason }, 'bad'); return false; }
    issue(this.world, cmd);
    return true;
  }

  // ---------------------------------------------------------------- selection & taps
  select(sel: Selection) { this.selection = sel; this.mode = null; this.splitValue = 0; this.panelSig = ''; this.refreshPanel(true); }

  selectedArmy(): Army | undefined { return this.selection?.kind === 'army' ? getArmy(this.world, this.selection.id) : undefined; }
  selectedSettlement(): Settlement | undefined { return this.selection?.kind === 'settlement' ? getSettlement(this.world, this.selection.id) : undefined; }

  hitArmy(screen: Vec): Army | undefined {
    let best: Army | undefined, bd = Math.max(26, 20 * this.renderer.iconScale());
    for (const a of this.world.state.armies) {
      if (a.status === 'garrison') continue;
      const p = this.renderer.armyScreen(a, 1);
      const d = Math.hypot(p.x - screen.x, p.y - (screen.y + 4));
      if (d < bd) { bd = d; best = a; }
    }
    return best;
  }
  hitSettlement(screen: Vec): Settlement | undefined {
    let best: Settlement | undefined, bd = Math.max(28, 26 * this.renderer.iconScale());
    for (const s of this.world.state.settlements) {
      const p = this.renderer.camera.toScreen(s);
      const d = Math.hypot(p.x - screen.x, p.y - screen.y);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }

  ping(p: Vec) { this.pings.push({ x: p.x, y: p.y, t: performance.now() }); }

  /** What dropping/tapping at `screen` would order the army to do (used for taps, drags and the drag preview). */
  orderAt(sel: Army, screen: Vec, queue: boolean): { cmd: Command | null; label: string; point: Vec; select?: Selection } {
    const me = this.player;
    const wpos = this.renderer.camera.toWorld(screen);
    const hitA = this.hitArmy(screen), hitS = this.hitSettlement(screen);
    if (this.mode === 'merge') {
      if (hitA && hitA.nation === me && hitA.id !== sel.id) return { cmd: { type: 'merge', nation: me, armyId: sel.id, targetId: hitA.id, queue }, label: '⊕ Unisci', point: hitA };
      return { cmd: null, label: 'Scegli un tuo esercito', point: wpos };
    }
    if (hitA && hitA.id !== sel.id) {
      if (hitA.nation === me) return { cmd: { type: 'merge', nation: me, armyId: sel.id, targetId: hitA.id, queue }, label: '⊕ Unisci', point: hitA };
      return { cmd: { type: 'attack', nation: me, armyId: sel.id, targetId: hitA.id, queue }, label: '⚔ Attacca', point: hitA };
    }
    if (hitS) {
      if (hitS.owner === me) {
        const sg = siegeOf(this.world, hitS.id);
        if (sg && isBesieged(this.world, hitS.id)) {
          const target = sg.armyIds.map((id) => getArmy(this.world, id)).filter((x): x is Army => !!x).sort((p, q) => distance(p, sel) - distance(q, sel))[0];
          if (target) return { cmd: { type: 'attack', nation: me, armyId: sel.id, targetId: target.id, queue }, label: '⚔ Rompi l\'assedio', point: target };
          return { cmd: null, label: 'Assediata: non si entra', point: hitS };
        }
        return { cmd: { type: 'refuge', nation: me, armyId: sel.id, settlementId: hitS.id, queue }, label: '🏠 Rifugio', point: hitS };
      }
      if (hitS.owner !== null) return { cmd: { type: 'siege', nation: me, armyId: sel.id, settlementId: hitS.id, mode: this.siegeMode, queue }, label: this.siegeMode === 'assault' ? '🏰 Assalto' : '🏰 Assedia', point: hitS };
      if (hitS.type === 'ruin') return { cmd: { type: 'found', nation: me, armyId: sel.id, x: hitS.x, y: hitS.y, queue }, label: '⛺ Rifonda', point: hitS };
    }
    return { cmd: { type: 'move', nation: me, armyId: sel.id, x: wpos.x, y: wpos.y, queue }, label: '➜ Muovi', point: wpos };
  }

  /** Drag-to-order: press on one of your armies and drag to the target. */
  drag: { armyId: number; to: Vec } | null = null;
  beginDrag(screen: Vec): boolean {
    const a = this.hitArmy(screen);
    if (!a || a.nation !== this.player) return false;
    this.drag = { armyId: a.id, to: screen };
    if (this.selection?.kind !== 'army' || this.selection.id !== a.id) this.select({ kind: 'army', id: a.id });
    return true;
  }
  endDrag(screen: Vec, shift: boolean) {
    const d = this.drag; this.drag = null;
    const a = d && getArmy(this.world, d.armyId);
    if (!a) return;
    const o = this.orderAt(a, screen, shift || this.queue);
    this.mode = null;
    if (o.cmd && this.send(o.cmd)) this.ping(o.point);
    this.refreshPanel(true);
  }

  onTap(screen: Vec, shift: boolean) {
    const me = this.player;
    const hitA = this.hitArmy(screen), hitS = this.hitSettlement(screen);
    const sel = this.selectedArmy();
    if (sel && sel.nation === me) {
      if (hitA && hitA.id === sel.id) { this.select(hitS ? { kind: 'settlement', id: hitS.id } : null); return; }
      // tapping another of your own armies selects it (drag onto it to merge)
      if (hitA && hitA.nation === me && this.mode !== 'merge') { this.select({ kind: 'army', id: hitA.id }); return; }
      const o = this.orderAt(sel, screen, shift || this.queue);
      this.mode = null;
      if (o.cmd && this.send(o.cmd)) this.ping(o.point);
      this.refreshPanel(true);
      return;
    }
    if (hitA && hitS && this.selection?.kind === 'army' && this.selection.id === hitA.id) this.select({ kind: 'settlement', id: hitS.id });
    else if (hitA) this.select({ kind: 'army', id: hitA.id });
    else if (hitS) this.select({ kind: 'settlement', id: hitS.id });
    else this.select(null);
  }

  // ---------------------------------------------------------------- actions
  action(a: string) {
    const me = this.player, w = this.world;
    const army = this.selectedArmy(), st = this.selectedSettlement();
    const [k, v] = a.split(':');
    switch (k) {
      case 'close': this.select(null); return;
      case 'mode': this.mode = this.mode === v ? null : (v as Mode); break;
      case 'queue': this.queue = !this.queue; break;
      case 'found': {
        if (!army) break;
        const dest = [...army.orders].reverse().find((o) => o.kind === 'move');
        if (dest && dest.kind === 'move') this.send({ type: 'found', nation: me, armyId: army.id, x: dest.x, y: dest.y });
        else this.send({ type: 'found', nation: me, armyId: army.id });
        break;
      }
      case 'postureNext': {
        if (!army) break;
        const order: Army['posture'][] = ['aggressive', 'defensive', 'evade'];
        this.send({ type: 'posture', nation: me, armyId: army.id, posture: order[(order.indexOf(army.posture) + 1) % order.length] });
        break;
      }
      case 'more': this.showMore = !this.showMore; break;
      case 'refugeNearest': if (army) this.send({ type: 'refuge', nation: me, armyId: army.id }); break;
      case 'retreat': if (army) this.send({ type: 'retreat', nation: me, armyId: army.id }); break;
      case 'posture': if (army) this.send({ type: 'posture', nation: me, armyId: army.id, posture: v as Army['posture'] }); break;
      case 'split': if (army && this.splitValue > 0) this.send({ type: 'split', nation: me, armyId: army.id, soldiers: this.splitValue }); this.splitValue = 0; break;
      case 'siegeMode':
        this.siegeMode = v as SiegeMode;
        if (army && army.orders.some((o) => o.kind === 'siege')) this.send({ type: 'siegeMode', nation: me, armyId: army.id, mode: this.siegeMode });
        break;
      case 'general': this.openGeneralModal(); return;
      case 'hire': if (army) this.send({ type: 'recruitGeneral', nation: me, armyId: army.id, trait: v }); this.closeModal(); break;
      case 'upgrade': if (st) this.send({ type: 'upgrade', nation: me, settlementId: st.id, to: v as Settlement['type'] }); break;
      case 'recruit': if (this.recruitValue > 0 && st) this.send({ type: 'recruit', nation: me, soldiers: this.recruitValue, settlementId: st.id }); this.recruitValue = 0; break;
      case 'gov': this.openGovModal(); return;
      case 'setGov': this.send({ type: 'government', nation: me, governmentId: v }); this.closeModal(); break;
      case 'selArmy': this.select({ kind: 'army', id: Number(v) }); return;
      case 'outcome': {
        const s = getSettlement(w, Number(a.split(':')[2]));
        if (s) this.send({ type: 'chooseOutcome', nation: me, settlementId: s.id, outcome: v as 'assimilate' | 'destroy' });
        this.closeModal(); this.outcomeShownFor = null; break;
      }
      case 'menu': this.openMenu(); return;
      case 'closeModal': this.closeModal(); return;
      case 'newGame': this.closeModal(); this.onNewGame(); return;
      case 'tutorial': this.tutorial.reset(); this.tutorial.snapshot(w, me); this.closeModal(); return;
      case 'home': { const c = capitalOf(w, me); if (c) this.renderer.camera.flyTo(c, Math.max(this.renderer.camera.zoom, 0.6)); return; }
      case 'nextArmy': {
        const mine = w.state.armies.filter((x) => x.nation === me).sort((p, q) => {
          const rank = (x: Army) => (x.status === 'idle' ? 0 : x.status === 'garrison' ? 2 : 1);
          return rank(p) - rank(q) || p.id - q.id;
        });
        if (!mine.length) return;
        const cur = this.selectedArmy();
        const i = cur ? mine.findIndex((x) => x.id === cur.id) : -1;
        const next = mine[(i + 1) % mine.length];
        this.select({ kind: 'army', id: next.id });
        this.renderer.camera.flyTo(next, Math.max(this.renderer.camera.zoom, 0.7));
        return;
      }
    }
    this.refreshPanel(true);
  }

  // ---------------------------------------------------------------- frame
  frame(alpha: number, now: number) {
    const t = now / 1000;
    this.renderer.camera.update(now);
    this.renderer.draw({ selectedArmyId: this.selection?.kind === 'army' ? this.selection.id : null, selectedSettlementId: this.selection?.kind === 'settlement' ? this.selection.id : null, hoverWorld: this.hover, pendingMode: this.mode }, alpha, t);
    this.drawPings(now);
    this.drawDrag();
    if (now - this.lastUi > 250) {
      this.lastUi = now;
      this.minimap.draw();
      this.updateTopbar();
      this.refreshPanel(false);
      this.notes.pump(this.world, this.player);
      this.tutorial.update(this.world, this.player);
      this.checkOutcomeModal();
      this.updateModal();
      this.checkGameOver();
      this.updateCatchup();
    }
  }

  drawDrag() {
    const d = this.drag;
    const a = d && getArmy(this.world, d.armyId);
    if (!d || !a) return;
    const ctx = this.renderer.ctx;
    const from = this.renderer.armyScreen(a, this.loop.alpha);
    const o = this.orderAt(a, d.to, this.queue);
    const to = o.cmd && o.cmd.type !== 'move' ? this.renderer.camera.toScreen(o.point) : d.to;
    const color = o.cmd?.type === 'attack' || o.cmd?.type === 'siege' ? '#b8463f' : o.cmd ? '#2b2118' : 'rgba(43,33,24,0.4)';
    const ang = Math.atan2(to.y - from.y, to.x - from.x);
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 3; ctx.setLineDash([9, 6]);
    ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); ctx.stroke(); ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(to.x, to.y); ctx.lineTo(to.x - 14 * Math.cos(ang - 0.4), to.y - 14 * Math.sin(ang - 0.4)); ctx.lineTo(to.x - 14 * Math.cos(ang + 0.4), to.y - 14 * Math.sin(ang + 0.4)); ctx.closePath(); ctx.fill();
    if (o.cmd && o.cmd.type !== 'move') { ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(to.x, to.y, 26, 0, Math.PI * 2); ctx.stroke(); }
    const eta = Math.hypot(o.point.x - a.x, o.point.y - a.y) / armySpeed(this.world, a);
    this.renderer.label(`${o.label} · ${mmss(eta)}`, to.x, to.y - 36, 14, color);
  }

  drawPings(now: number) {
    const ctx = this.renderer.ctx;
    this.pings = this.pings.filter((p) => now - p.t < 600);
    for (const p of this.pings) {
      const f = (now - p.t) / 600;
      const s = this.renderer.camera.toScreen(p);
      ctx.strokeStyle = `rgba(43,33,24,${1 - f})`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(s.x, s.y, 6 + f * 18, 0, Math.PI * 2); ctx.stroke();
    }
  }

  updateCatchup() {
    if (this.loop.catchingUp && !this.catchupEl) {
      this.catchupEl = document.createElement('div');
      this.catchupEl.className = 'catchup parch';
      this.catchupEl.textContent = 'Il mondo è andato avanti mentre eri via… recupero del tempo trascorso';
      document.body.appendChild(this.catchupEl);
    } else if (!this.loop.catchingUp && this.catchupEl) { this.catchupEl.remove(); this.catchupEl = null; }
  }

  // ---------------------------------------------------------------- top bar
  buildTopbar() {
    const el = document.getElementById('topbar')!;
    const cell = (id: string, icon: string, label: string) => `<div class="res res-${id}"><span class="lbl">${icon}<span class="word"> ${label}</span></span><b data-r="${id}">0</b><small data-r="${id}R"></small></div>`;
    el.innerHTML = cell('gold', '🪙', 'Oro') + cell('food', '🌾', 'Cibo') + cell('materials', '🪵', 'Materiali') + cell('pool', '👥', 'Reclutabili') + cell('soldiers', '⚔', 'Soldati')
      + `<div class="res res-gov"><span class="lbl">📜 Governo</span><b data-r="gov" style="font-size:13px"></b><small data-r="clock"></small></div><div class="spacer"></div>`
      + `<div class="res res-dom" title="Quota della popolazione mondiale (60% per 5 minuti = vittoria) · capitali rivali conquistate"><span class="lbl">🏆<span class="word"> Dominio</span></span><b data-r="dom">0%</b><small data-r="domR"></small></div>`
      + `<button data-a="nextArmy" title="Prossimo esercito">⚑</button><button data-a="home" title="Capitale">👑</button><button data-a="menu" title="Menu">☰</button>`;
  }
  updateTopbar() {
    const w = this.world, n = w.state.nations[this.player];
    const set = (k: string, v: string, cls = '') => { const e = document.querySelector(`[data-r="${k}"]`) as HTMLElement; if (e) { e.innerHTML = v; e.className = cls; } };
    set('gold', fmt(n.res.gold)); set('goldR', rate(n.rates.gold), n.rates.gold < 0 ? 'neg' : 'pos');
    set('food', fmt(n.res.food)); set('foodR', rate(n.rates.food), n.rates.food < 0 ? 'neg' : 'pos');
    set('materials', fmt(n.res.materials)); set('materialsR', rate(n.rates.materials), 'pos');
    set('pool', fmt(Math.floor(n.recruitPool))); set('poolR', rate(n.rates.pool), 'pos');
    const up = upkeepPerMinute(w, this.player);
    set('soldiers', fmt(totalSoldiers(w, this.player))); set('soldiersR', `−${fmt(up.gold)} oro, −${fmt(up.food)} cibo/min`, 'neg');
    set('gov', esc(government(w, this.player).name) + (n.govTransition ? ` → ${esc(w.data.governments[n.govTransition.to].name)} (${mmss(seconds(w, n.govTransition.endsAt - w.state.tick))})` : ''));
    set('clock', `⏳ ${mmss(seconds(w, w.state.tick))}`);
    const share = populationShares(w).get(this.player) ?? 0;
    const target = w.data.balance.victory.populationShare;
    const rivals = w.state.nations.filter((o) => o.kind !== 'tribe' && o.id !== this.player);
    const taken = rivals.filter((o) => !o.alive || getSettlement(w, o.originalCapitalId)?.owner === this.player || getSettlement(w, o.originalCapitalId)?.capturedBy === this.player && getSettlement(w, o.originalCapitalId)?.type === 'ruin').length;
    const pc = w.state.popControl;
    set('dom', `${Math.round(share * 100)}%`, share >= target ? 'pos' : '');
    set('domR', pc && pc.nation === this.player ? `vittoria tra ${mmss(w.data.balance.victory.populationHoldSeconds - seconds(w, w.state.tick - pc.since))}` : `👑 ${taken}/${rivals.length} capitali`);
  }

  // ---------------------------------------------------------------- bottom panel
  refreshPanel(force: boolean) {
    const el = document.getElementById('panel')!;
    const a = this.selectedArmy(), s = this.selectedSettlement();
    if (this.selection && !a && !s) this.selection = null;
    if (!this.selection) { el.classList.add('hidden'); this.panelSig = ''; return; }
    const built = a ? this.armyPanel(a) : this.settlementPanel(s!);
    if (force || built.sig !== this.panelSig) {
      if (built.sig !== this.panelSig || !el.querySelector('input[type=range]:active')) el.innerHTML = built.html;
      this.panelSig = built.sig;
    }
    for (const [k, v] of Object.entries(built.fields)) {
      const f = el.querySelector(`[data-f="${k}"]`);
      if (f && f.innerHTML !== v) f.innerHTML = v;
    }
    el.classList.remove('hidden');
  }

  private mbar(v: number, color: string) { return `<span class="mbar"><i style="width:${Math.max(0, Math.min(100, v))}%;background:${color}"></i></span>`; }

  armyPanel(a: Army): { html: string; sig: string; fields: Record<string, string> } {
    const w = this.world, me = this.player, own = a.nation === me;
    const n = w.state.nations[a.nation];
    const q = quality(w, a, false);
    const cap = capitalOf(w, me);
    const atCapital = own && !!cap && distance(cap, a) <= w.map.cellSize * w.data.balance.army.contactCells;
    const locked = w.state.tick < a.routUntil;
    const inBattle = a.status === 'battle';
    const sieging = a.orders.some((o) => o.kind === 'siege');
    const garrisonAt = a.status === 'garrison' ? getSettlement(w, a.garrisonOf) : undefined;
    const t = trait(w, a);
    const ratio = supplyRatio(w, a);
    let statusText = STATUS_TEXT[a.status];
    if (garrisonAt) statusText += ` a ${esc(garrisonAt.name)}`;
    if (a.status === 'founding') statusText += ` (${Math.floor(a.foundProgress)}/${w.data.balance.settlement.foundSeconds} s)`;
    if (a.status === 'sieging') { const o = a.orders[0]; if (o?.kind === 'siege') { const s = getSettlement(w, o.settlementId); const sg = s && siegeOf(w, s.id); statusText += ` ${esc(s?.name ?? '')}${sg ? ` · ${Math.floor(sg.progress)}% (${sg.mode === 'assault' ? 'assalto' : 'blocco'})` : ''}`; } }
    if (locked) statusText += ` · ordini bloccati ${mmss(seconds(w, a.routUntil - w.state.tick))}`;
    if (a.orders.length > 1) statusText += ` · ${a.orders.length} ordini in coda`;
    const fields: Record<string, string> = {
      title: `${fmt(a.soldiers)} soldati`,
      status: statusText,
      morale: `${this.mbar(a.morale, moraleColor(a.morale))} ${Math.round(a.morale)}`,
      food: `<span class="${ratio < w.data.balance.army.lowFoodWarning ? 'neg' : ''}">${mmss(autonomySeconds(w, a))}</span>`,
      quality: `${fmt(effectiveForce(w, a))} (×${q.total.toFixed(2)})`,
      exp: `${Math.round(a.victories * 10) / 10} vitt. · ${Math.round(a.sieges * 10) / 10} assedi · ${Math.round(a.defeats * 10) / 10} sconf. (×${q.experience.toFixed(2)})`,
      general: a.general ? `${esc(a.general.name)} (${esc(t?.name ?? '')}, liv. ${a.general.level})` : '—',
      split: `${fmt(this.splitValue)}`,
    };
    const sig = ['army', a.id, own, a.status, locked, inBattle, !!a.general, atCapital, a.posture, this.mode, this.queue, sieging, this.siegeMode, Math.floor(a.soldiers), this.showMore, a.orders.length, canFoundAt(w, me, a.x, a.y).ok].join('|');
    if (!own) {
      const html = `<div class="ph"><span class="swatch" style="background:${n.color}"></span><h2>⚑ ${esc(n.name)} · <span data-f="title"></span></h2><button class="close" data-a="close">✕</button></div>
        <div class="status" data-f="status"></div>
        <div class="stats"><div><span>Morale</span> <b data-f="morale"></b></div><div><span>Qualità</span> <b data-f="quality"></b></div><div><span>Esperienza</span> <span data-f="exp"></span></div><div><span>Generale</span> <span data-f="general"></span></div></div>
        <div class="sub">Seleziona un tuo esercito e tocca questo per attaccarlo.</div>`;
      return { html, sig, fields };
    }
    const dis = (b: boolean) => (b ? 'disabled' : '');
    const lockAll = locked || inBattle;
    const maxSplit = Math.max(1, Math.floor(a.soldiers) - 1);
    if (this.splitValue <= 0 || this.splitValue > maxSplit) this.splitValue = Math.max(1, Math.floor(a.soldiers / 2));
    const on = (b: boolean) => (b ? 'on' : '');
    const dest = [...a.orders].reverse().find((o) => o.kind === 'move');
    const foundAt = dest && dest.kind === 'move' ? dest : a;
    const foundOk = canFoundAt(w, me, foundAt.x, foundAt.y);
    const postureName = { aggressive: '⚔ Aggressiva', defensive: '🛡 Difensiva', evade: '💨 Evita' }[a.posture];
    const html = `<div class="ph"><span class="swatch" style="background:${n.color}"></span><h2>⚑ <span data-f="title"></span></h2><button class="close" data-a="close">✕</button></div>
      <div class="status" data-f="status"></div>
      <div class="stats compact">
        <div><span>Morale</span> <b data-f="morale"></b></div>
        <div><span>Cibo</span> <b data-f="food"></b></div>
        <div><span>Forza</span> <b data-f="quality"></b></div>
        <div><span>Generale</span> <span data-f="general"></span></div>
      </div>
      <div class="btns main">
        <button data-a="found" ${dis(lockAll || !foundOk.ok)}>⛺ Fonda${dest ? ' lì' : ''}</button>
        <button data-a="refugeNearest" ${dis(lockAll || a.status === 'garrison')}>🏠 Rifugio</button>
        <button data-a="retreat" ${dis(locked)}>🏳 Ritirati</button>
        <button data-a="postureNext" title="Aggressiva: intercetta · Difensiva: combatte se attaccata · Evita: si ritira dai più forti">${postureName}</button>
        <button class="${on(this.showMore)}" data-a="more">⋯ Altro</button>
      </div>
      ${!foundOk.ok && !lockAll ? `<div class="sub">Fonda: ${esc(foundOk.reason).toLowerCase()}</div>` : ''}
      ${sieging ? `<div class="row"><span class="sub">Assedio:</span><button class="${on(this.siegeMode === 'blockade')}" data-a="siegeMode:blockade">Blocco</button><button class="${on(this.siegeMode === 'assault')}" data-a="siegeMode:assault">Assalto ×2</button></div>` : ''}
      ${this.showMore ? `<div class="more">
        <div class="row"><span class="sub">Dividi:</span><input type="range" min="1" max="${maxSplit}" value="${this.splitValue}" data-slider="split" ${dis(lockAll || a.soldiers < 2)} /><b data-f="split"></b><button data-a="split" ${dis(lockAll || a.soldiers < 2)}>✂ Dividi</button></div>
        <div class="btns">
          <button class="${on(this.mode === 'merge')}" data-a="mode:merge" ${dis(lockAll)}>⊕ Unisci a…</button>
          <button class="${on(this.queue)}" data-a="queue">⋯ Coda ordini</button>
          ${sieging ? '' : `<button class="${on(this.siegeMode === 'assault')}" data-a="siegeMode:${this.siegeMode === 'assault' ? 'blockade' : 'assault'}">🏰 Assedi: ${this.siegeMode === 'assault' ? 'assalto' : 'blocco'}</button>`}
          ${atCapital && !a.general ? `<button class="primary" data-a="general" ${dis(lockAll)}>🎖 Generale (${costText(w.data.generals.cost)})</button>` : ''}
        </div>
        <div class="sub">Esperienza: <span data-f="exp"></span></div>
      </div>` : (atCapital && !a.general ? `<div class="btns"><button class="primary" data-a="general" ${dis(lockAll)}>🎖 Nomina un generale (${costText(w.data.generals.cost)})</button></div>` : '')}
      <div class="sub hint">${this.mode === 'merge' ? 'Tocca un tuo esercito da raggiungere.' : 'Trascina l\'esercito (o tocca la mappa) verso la meta: muovi, attacca, assedia o rifugiati.'}</div>`;
    return { html, sig, fields };
  }

  settlementPanel(s: Settlement): { html: string; sig: string; fields: Record<string, string> } {
    const w = this.world, me = this.player, own = s.owner === me;
    const n = s.owner !== null ? w.state.nations[s.owner] : null;
    const tdef = w.data.settlementTypes[s.type];
    const capital = isCapital(w, s);
    const sg = siegeOf(w, s.id);
    const { D } = settlementDefense(w, s);
    const prod = { gold: settlementProduction(w, s, 'gold'), food: settlementProduction(w, s, 'food'), materials: settlementProduction(w, s, 'materials') };
    const gar = garrisonArmies(w, s.id);
    const fields: Record<string, string> = {
      pop: `${fmt(s.population)} / ${fmt(tdef.popMax)} (${rate(growthPerMinute(w, s))})`,
      prod: `${prod.gold.toFixed(1)} oro · ${prod.food.toFixed(1)} cibo · ${prod.materials.toFixed(1)} mat. /min`,
      def: `${D.toFixed(1)} · guarnigione ${fmt(garrisonSoldiers(w, s.id))}/${fmt(tdef.garrisonCapacity)}`,
      store: `${mmss(s.foodStore)}`,
      infl: (() => { const base = (w.data.balance.influence.radius as Record<string, number>)[s.type] ?? 0; return base ? `${Math.round((targetRadius(w, s) / base) * 100)}% del raggio · cresce con la popolazione` : '—'; })(),
      upgrade: s.upgrade ? `→ ${w.data.settlementTypes[s.upgrade.to].name} tra ${mmss(seconds(w, s.upgrade.endsAt - w.state.tick))}` : '—',
      assim: s.assimilation ? `${Math.round(((w.state.tick - s.assimilation.start) / Math.max(1, s.assimilation.end - s.assimilation.start)) * 100)}% (fine tra ${mmss(seconds(w, s.assimilation.end - w.state.tick))})` : '—',
      siege: sg ? `${Math.floor(sg.progress)}% · ${sg.mode === 'assault' ? 'assalto' : 'blocco'} · ${sg.rate >= 0 ? `${mmss((100 - sg.progress) / Math.max(sg.rate, 1e-6))} rimasti` : 'in calo'}` : '—',
      burn: s.burningUntil !== null ? `brucia ancora ${mmss(seconds(w, s.burningUntil - w.state.tick))}` : 'spenta: rifondabile con un accampamento',
      recruitN: `${fmt(this.recruitValue)}`,
      recruitCost: '',
      levies: '',
    };
    const nation = w.state.nations[me];
    const levyMax = Math.min(Math.floor(nation.recruitPool), w.data.balance.army.maxSoldiers);
    const recruitsHere = own && canRecruitAt(w, s);
    if (recruitsHere) {
      if (this.recruitValue > levyMax) this.recruitValue = levyMax;
      if (this.recruitValue <= 0) this.recruitValue = Math.min(levyMax, 100);
      const c = recruitCost(w, this.recruitValue);
      fields.recruitCost = `${costText(c)} · ${mmss(seconds(w, levyDurationTicks(w, nation, this.recruitValue)))}`;
      fields.levies = nation.levies.filter((l) => l.settlementId === s.id).map((l) => `⚑ ${fmt(l.soldiers)} soldati — ${mmss(seconds(w, l.endsAt - w.state.tick))}`).join('<br>') || '';
    }
    const upgrades = (Object.entries(w.data.balance.settlement.upgrades) as [string, { from: string; seconds: number; cost: { gold: number; food: number; materials: number } }][]).filter(([, u]) => u.from === s.type);
    const sig = ['set', s.id, own, s.type, !!s.upgrade, capital, gar.map((g) => g.id).join(','), levyMax > 0, !!sg, s.owner, nation.res.gold >= 1].join('|');
    const title = `${TYPE_ICON[s.type]} ${esc(s.name)} · ${tdef.name}${capital ? ' (capitale)' : ''}`;
    const besieged = isBesieged(w, s.id);
    let html = `<div class="ph">${n ? `<span class="swatch" style="background:${n.color}"></span>` : ''}<h2>${title}</h2><button class="close" data-a="close">✕</button></div>
      <div class="status">${n ? esc(n.name) : 'Nessun proprietario'} · ${w.data.biomes.biomes[s.biome].name}${s.nearRiver ? ' · fiume (+25% oro)' : ''}${besieged ? ' · <b class="neg">ASSEDIATA</b>' : ''}</div>`;
    if (s.type === 'ruin') {
      html += `<div class="stats"><div><span>Rovina</span> <b data-f="burn"></b></div></div>`;
      return { html, sig, fields };
    }
    html += `<div class="stats">
        <div><span>Popolazione</span> <b data-f="pop"></b></div>
        <div><span>Produzione</span> <span data-f="prod"></span></div>
        <div><span>Difesa</span> <b data-f="def"></b></div>
        <div><span>Scorte d'assedio</span> <span data-f="store"></span></div>
        ${tdef.emitsInfluence && s.owner !== null ? `<div><span>Influenza</span> <span data-f="infl"></span></div>` : ''}
        ${own ? `<div><span>Potenziamento</span> <span data-f="upgrade"></span></div>` : ''}
        ${s.assimilation ? `<div><span>Assimilazione</span> <span data-f="assim"></span></div>` : ''}
        ${sg ? `<div><span>Assedio</span> <b data-f="siege"></b></div>` : ''}
      </div>`;
    if (own) {
      if (!s.upgrade && upgrades.length) {
        html += `<div class="btns">${upgrades.map(([to, u]) => {
          const chk = validateCommand(w, { type: 'upgrade', nation: me, settlementId: s.id, to: to as Settlement['type'] });
          return `<button data-a="upgrade:${to}" ${chk.ok ? '' : 'disabled'} title="${chk.ok ? '' : esc(chk.reason)}">⬆ ${w.data.settlementTypes[to as Settlement['type']].name} · ${costText(u.cost)} · ${mmss(u.seconds)}</button>`;
        }).join('')}</div>${upgrades.length > 1 ? '<div class="sub">La scelta tra città e castello è definitiva.</div>' : ''}`;
      }
      if (gar.length) html += `<div class="row"><span class="sub">Guarnigione:</span>${gar.map((g) => `<button data-a="selArmy:${g.id}">⚑ ${fmt(g.soldiers)} (morale ${Math.round(g.morale)})</button>`).join('')}</div>`;
      if (recruitsHere) {
        const block = besieged ? 'disabled' : '';
        html += `<div class="row"><span class="sub">Leva (${fmt(levyMax)} disponibili):</span><input type="range" min="1" max="${Math.max(1, levyMax)}" value="${this.recruitValue}" data-slider="recruit" ${levyMax < 1 ? 'disabled' : ''} /><b data-f="recruitN"></b><button class="primary" data-a="recruit" ${levyMax < 1 ? 'disabled' : block}>⚑ Recluta</button></div>
          <div class="sub" data-f="recruitCost"></div><div class="sub" data-f="levies"></div>
          ${besieged ? `<div class="sub neg">${esc(s.name)} è assediata: non si può reclutare né entrare. Attacca gli assedianti per liberarla.</div>` : ''}`;
      } else if (s.type === 'village' || s.type === 'camp') {
        html += `<div class="sub">Si recluta nella capitale, nelle città e nei castelli.</div>`;
      }
      if (capital) html += `<div class="row"><button data-a="gov">📜 Governo: ${esc(government(w, me).name)}</button></div>`;
    } else if (s.owner !== null) {
      html += `<div class="sub">Seleziona un tuo esercito e tocca questo insediamento per assediarlo.</div>`;
    }
    return { html, sig, fields };
  }

  // ---------------------------------------------------------------- modals
  showModal(kind: string, html: string) {
    const m = document.getElementById('modal')!;
    m.innerHTML = `<div class="box parch">${html}</div>`;
    m.classList.remove('hidden');
    this.modalKind = kind;
  }
  closeModal() { document.getElementById('modal')!.classList.add('hidden'); this.modalKind = null; }

  checkOutcomeModal() {
    const w = this.world;
    const pending = w.state.settlements.find((s) => s.pendingOutcome && s.pendingOutcome.nation === this.player);
    if (!pending) { if (this.modalKind === 'outcome') this.closeModal(); this.outcomeShownFor = null; return; }
    if (this.outcomeShownFor === pending.id && this.modalKind === 'outcome') return;
    if (this.modalKind && this.modalKind !== 'outcome') return;
    this.outcomeShownFor = pending.id;
    const la = lootFor(w, pending, false), ld = lootFor(w, pending, true);
    const asec = assimilationSeconds(w, this.player, pending);
    const p0 = Math.round(w.data.balance.siege.assimilationStartProduction * 100);
    this.showModal('outcome', `<h2>⚖ ${esc(pending.name)} è caduta!</h2>
      <div class="sub">Il gioco continua mentre decidi. Senza scelta entro <span class="countdown" data-f="cd"></span> l'insediamento viene assimilato.</div>
      <div class="choice">
        <div><b>⚑ Assimila</b><span>Bottino: ${costText(la)}</span><span>Produce al ${p0}% e torna al 100% in ${mmss(asec)}</span><span>Leva dimezzata durante l'assimilazione</span><button class="primary" data-a="outcome:assimilate:${pending.id}">Assimila</button></div>
        <div><b>🔥 Distruggi</b><span>Bottino subito: ${costText(ld)}</span><span>Diventa una rovina in fiamme per ${mmss(w.data.balance.siege.ruinBurnSeconds)}, senza influenza</span><span>Poi chiunque può rifondarla</span><button class="danger" data-a="outcome:destroy:${pending.id}">Distruggi</button></div>
      </div>`);
  }

  updateModal() {
    if (this.modalKind === 'outcome' && this.outcomeShownFor !== null) {
      const s = getSettlement(this.world, this.outcomeShownFor);
      const cd = document.querySelector('#modal [data-f="cd"]');
      if (s?.pendingOutcome && cd) cd.textContent = mmss(seconds(this.world, s.pendingOutcome.deadline - this.world.state.tick));
    }
  }

  openGeneralModal() {
    const w = this.world;
    this.showModal('general', `<h2>🎖 Nomina un generale</h2><div class="sub">Costo: ${costText(w.data.generals.cost)}. Il tratto è scelto ora e non cambia. Sale di livello (1–5) con vittorie e assedi.</div>
      <div class="traits">${Object.entries(w.data.generals.traits).map(([id, t]) => `<button data-a="hire:${id}"><b>${esc(t.name)}</b><br><span class="sub">${esc(t.description)}</span></button>`).join('')}</div>
      <div class="btns"><button data-a="closeModal">Chiudi</button></div>`);
  }

  openGovModal() {
    const w = this.world, n = w.state.nations[this.player];
    const c = w.data.balance.economy.governmentChangeCost;
    const rows = Object.entries(w.data.governments).map(([id, g]) => {
      const cur = id === n.governmentId;
      const prod = g.production.gold === g.production.food && g.production.food === g.production.materials ? `×${g.production.gold}` : `oro ×${g.production.gold}, cibo ×${g.production.food}, mat. ×${g.production.materials}`;
      const chk = validateCommand(w, { type: 'government', nation: this.player, governmentId: id });
      return `<div class="gov ${cur ? 'cur' : ''}"><div><b>${esc(g.name)}</b> — ${esc(g.description)}<br>
        Reclutabili ${Math.round(g.recruitFraction * 100)}% · produzione ${prod} · morale ×${g.baseMorale} · mantenimento ×${g.upkeep} · assimilazione ×${g.assimilationDuration}${g.armySpeed !== 1 ? ` · velocità ×${g.armySpeed}` : ''}${g.allowCastle ? '' : ' · niente castelli'}</div>
        ${cur ? '<i>attuale</i>' : `<button data-a="setGov:${id}" ${chk.ok ? '' : 'disabled'}>Adotta</button>`}</div>`;
    }).join('');
    this.showModal('gov', `<h2>📜 Governo</h2><div class="sub">Cambiare governo costa ${costText(c)} e richiede ${mmss(w.data.balance.economy.governmentTransitionSeconds)} di transizione con produzione −${Math.round((1 - w.data.balance.economy.governmentTransitionProduction) * 100)}%.</div>
      <div class="govs">${rows}</div><div class="btns"><button data-a="closeModal">Chiudi</button></div>`);
  }

  openMenu() {
    this.showModal('menu', `<h2>☰ Menu</h2><div class="sub">Il gioco non si ferma mai: il tempo scorre anche con il menu aperto. Salvataggio automatico ogni ${this.world.data.balance.time.autosaveSeconds} s.</div>
      <div class="btns"><button data-a="gov">📜 Governo</button><button data-a="tutorial">❓ Rivedi tutorial</button><button class="danger" data-a="newGame">Nuova partita</button><button data-a="closeModal">Chiudi</button></div>
      <div class="sub">Comandi: tocca/clic per selezionare e dare ordini · trascina per spostare la mappa · pizzica o rotella per lo zoom · Maiusc+clic per mettere in coda un ordine · Esc per annullare.</div>`);
  }

  checkGameOver() {
    const o = this.world.state.outcome;
    if (!o || this.overlayShown) return;
    this.overlayShown = true;
    const win = o.winner === this.player;
    const ov = document.getElementById('overlay')!;
    ov.classList.remove('titlemode');
    ov.innerHTML = `<div class="box parch"><h1>${win ? '👑 Vittoria!' : '☠ Sconfitta'}</h1><p>${esc(o.reason)}${o.winner !== null && !win ? ` — ${esc(this.world.state.nations[o.winner].name)}` : ''}</p>
      <p class="sub">Tempo di gioco: ${mmss(seconds(this.world, o.tick))}</p>
      <button class="big primary" data-o="new">Nuova partita</button><button class="big" data-o="watch">Continua a guardare</button></div>`;
    ov.classList.remove('hidden');
    ov.querySelector('[data-o=new]')!.addEventListener('click', () => { ov.classList.add('hidden'); this.onNewGame(); });
    ov.querySelector('[data-o=watch]')!.addEventListener('click', () => ov.classList.add('hidden'));
  }
}

export { ownerAt };
