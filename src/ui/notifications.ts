import type { SimEvent, World } from '../sim/types';
import { esc } from './format';

const KIND: Partial<Record<SimEvent['type'], 'bad' | 'good' | 'info'>> = {
  attacked: 'bad', siegeStarted: 'bad', battleWon: 'good', battleLost: 'bad', rout: 'bad', upgraded: 'good', noFood: 'bad',
  outcomePending: 'good', settlementLost: 'bad', settlementTaken: 'good', settlementDestroyed: 'info', capitalLost: 'bad',
  capitalMoved: 'info', campFounded: 'good', armyRaised: 'good', generalLost: 'bad', armyDestroyed: 'bad', governmentChanged: 'info',
  victory: 'good', defeat: 'bad', siegeLifted: 'info', nationEliminated: 'info', commandRejected: 'bad',
};
const ICON: Partial<Record<SimEvent['type'], string>> = {
  attacked: '⚔', siegeStarted: '🏰', battleWon: '🏆', battleLost: '✖', rout: '🏳', upgraded: '⬆', noFood: '🍞', outcomePending: '⚖',
  settlementLost: '🔥', settlementTaken: '⚑', settlementDestroyed: '🔥', capitalLost: '👑', capitalMoved: '👑', campFounded: '⛺',
  armyRaised: '⚑', generalLost: '☠', armyDestroyed: '☠', governmentChanged: '📜', victory: '👑', defeat: '☠', siegeLifted: '🏰',
  nationEliminated: '☠', commandRejected: '⚠',
};

/** Short toasts for events concerning the player. */
export class Notifications {
  private cursor = 0;
  constructor(private el: HTMLElement, private onClick: (x: number, y: number) => void) {}
  reset() { this.cursor = 0; this.el.innerHTML = ''; }
  pump(world: World, player: number) {
    const ev = world.events;
    if (this.cursor > ev.length) this.cursor = 0;
    const fresh = ev.slice(this.cursor);
    this.cursor = ev.length;
    // collapse duplicates within the same batch
    const seen = new Set<string>();
    for (const e of fresh) {
      if (!e.nations.includes(player)) continue;
      // the player's own rout/upgrade messages from other nations' perspective are skipped
      if (e.type === 'rout' && e.nations[0] !== player) { this.show({ ...e, text: 'Il nemico è in rotta!' }, 'good'); continue; }
      if (e.type === 'generalLost' && e.nations[0] !== player) continue;
      if ((e.type === 'settlementDestroyed' || e.type === 'settlementTaken') && e.nations[0] !== player) { this.show(e, 'bad'); continue; }
      if (e.type === 'siegeStarted' && e.nations[0] !== player) continue;
      if (e.type === 'siegeLifted' && e.nations[0] !== player) continue;
      const key = e.type + e.text;
      if (seen.has(key)) continue; seen.add(key);
      this.show(e, KIND[e.type] ?? 'info');
    }
  }
  show(e: SimEvent, kind: 'bad' | 'good' | 'info') {
    const d = document.createElement('div');
    d.className = `toast ${kind}`;
    d.innerHTML = `${ICON[e.type] ?? '•'} ${esc(e.text)}`;
    if (e.x !== undefined && e.y !== undefined) d.addEventListener('click', () => this.onClick(e.x!, e.y!));
    this.el.prepend(d);
    while (this.el.children.length > 5) this.el.lastElementChild!.remove();
    setTimeout(() => d.remove(), 5000);
  }
}
