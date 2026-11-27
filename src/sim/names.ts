import { nextRandom } from './rng';
import type { World } from './types';

const PRE = ['Val', 'Monte', 'Roc', 'Castel', 'Borgo', 'Pietra', 'Fonte', 'Selva', 'Campo', 'Torre', 'Lago', 'Ponte', 'Colle', 'Prato', 'Serra', 'Villa', 'Rio', 'Ripa', 'Sasso', 'Poggio'];
const MID = ['bruna', 'verde', 'alta', 'fredda', 'rossa', 'nera', 'chiara', 'lunga', 'antica', 'dorata', 'bella', 'scura', 'franca', 'grande', 'piana', 'secca', 'forte', 'santa', 'vecchia', 'nova'];

export function settlementName(world: World): string {
  const used = new Set(world.state.settlements.map((s) => s.name));
  for (let k = 0; k < 50; k++) {
    const a = PRE[Math.floor(nextRandom(world.state) * PRE.length)];
    const b = MID[Math.floor(nextRandom(world.state) * MID.length)];
    const name = `${a}${b}`;
    if (!used.has(name)) return name;
  }
  return `Borgo ${world.state.nextId}`;
}

export const PLAYER_NAME = 'Il tuo Regno';
export const AI_NAMES = ['Impero di Ferrante', 'Principato di Ombra', 'Ducato del Grifo', 'Signoria d\'Argento'];
export const TRIBE_NAMES = ['Tribù dei Lupi', 'Tribù del Corvo', 'Clan dell\'Orso', 'Tribù della Volpe', 'Clan del Cervo', 'Tribù del Falco', 'Clan del Cinghiale', 'Tribù della Lince', 'Clan della Quercia', 'Tribù del Fiume', 'Clan delle Rocce', 'Tribù della Luna', 'Clan del Toro', 'Tribù dell\'Airone', 'Clan della Vipera', 'Tribù del Vento', 'Clan del Gufo', 'Tribù della Brina', 'Clan dell\'Ariete', 'Tribù del Sole'];

/** Soft, well-separated nation colours (player first). */
export const MAJOR_COLORS = ['#3f6fb5', '#b8463f', '#4f8f4a', '#8a56a8', '#c08a2e'];
export const TRIBE_COLORS = ['#8c7b6b', '#6f8f8f', '#a07a8f', '#7d8c5a', '#9a7d55', '#5f7a99', '#99705f', '#7a6f99', '#5f998a', '#998f5f', '#8f5f75', '#6b8c6b', '#8c6b52', '#5f8599', '#94875c', '#7f6b8f', '#6b947f', '#946b6b', '#6b7f94', '#8a8a6a'];
