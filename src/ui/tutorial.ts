import type { World } from '../sim/types';

interface Step { title: string; text: string; done: (w: World, p: number, base: Baseline) => boolean }
interface Baseline { armies: number; camps: number; levies: number }

const STEPS: Step[] = [
  { title: 'Muovere', text: 'Trascina il tuo esercito (la bandiera) verso un punto della mappa, oppure toccalo e poi tocca la meta. La freccia dice cosa farà: muovere, attaccare, assediare o rifugiarsi.',
    done: (w, p) => w.state.armies.some((a) => a.nation === p && (a.orders.length > 0 || a.status === 'moving')) },
  { title: 'Fondare un accampamento', text: 'Muovi un esercito verso una zona libera (fuori dai confini altrui) e premi «Fonda»: fonda lì appena arriva. Resta fermo 20 secondi (30 oro, 50 materiali).',
    done: (w, p, b) => w.state.settlements.filter((s) => s.owner === p && s.type === 'camp').length > b.camps || w.state.settlements.some((s) => s.owner === p && s.upgrade) },
  { title: 'Potenziare', text: 'Tocca l\'accampamento e premi «Potenzia → Villaggio». Solo i villaggi, le città e i castelli spostano il confine.',
    done: (w, p) => w.state.settlements.some((s) => s.owner === p && s.upgrade !== null) },
  { title: 'Reclutare', text: 'Tocca la capitale o un\'altra tua città (o castello), scegli quanti soldati con il cursore e premi «Recluta». Reclutare toglie popolazione alla produzione.',
    done: (w, p, b) => w.state.nations[p].levies.length > 0 || w.state.armies.filter((a) => a.nation === p).length > b.armies },
  { title: 'Assediare', text: 'Trascina un esercito su un insediamento nemico: inizia l\'assedio. L\'anello mostra l\'avanzamento. Battaglie e assedi si vincono col morale.',
    done: (w, p) => w.state.sieges.some((s) => s.nation === p) },
];

const KEY = 'king-rts-tutorial';

export class Tutorial {
  step = 0;
  base: Baseline = { armies: 0, camps: 0, levies: 0 };
  constructor(private el: HTMLElement) {
    try { this.step = Number(localStorage.getItem(KEY) ?? '0') || 0; } catch { this.step = 0; }
  }
  reset() { this.step = 0; this.persist(); }
  private persist() { try { localStorage.setItem(KEY, String(this.step)); } catch { /* private mode */ } }
  snapshot(w: World, p: number) {
    this.base = {
      armies: w.state.armies.filter((a) => a.nation === p).length,
      camps: w.state.settlements.filter((s) => s.owner === p && s.type === 'camp').length,
      levies: w.state.nations[p].levies.length,
    };
  }
  update(w: World, p: number) {
    if (this.step >= STEPS.length) { this.el.classList.add('hidden'); return; }
    if (STEPS[this.step].done(w, p, this.base)) { this.step++; this.persist(); this.snapshot(w, p); }
    if (this.step >= STEPS.length) { this.el.classList.add('hidden'); return; }
    const s = STEPS[this.step];
    const html = `<h3>Tutorial ${this.step + 1}/${STEPS.length} · ${s.title}</h3><div>${s.text}</div><div class="tb"><button data-t="skip">Salta tutorial</button><button data-t="next">Avanti</button></div>`;
    if (this.el.dataset.step !== String(this.step)) {
      this.el.innerHTML = html; this.el.dataset.step = String(this.step);
      this.el.querySelector('[data-t=skip]')!.addEventListener('click', () => { this.step = STEPS.length; this.persist(); this.el.classList.add('hidden'); });
      this.el.querySelector('[data-t=next]')!.addEventListener('click', () => { this.step++; this.persist(); this.snapshot(w, p); this.update(w, p); });
    }
    this.el.classList.remove('hidden');
    this.el.classList.add('parch');
  }
}
