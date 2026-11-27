import { emit } from './query';
import type { Army, General, World } from './types';

export function createGeneral(world: World, nation: number, traitId: string): General {
  const n = world.state.nations[nation];
  const names = world.data.generals.names;
  const name = names[(n.generalCounter++ * 7 + nation * 3) % names.length];
  return { id: world.state.nextId++, name, trait: traitId, level: 1, xp: 0 };
}

export function levelForXp(world: World, xp: number): number {
  const lv = world.data.generals.levelXp;
  let level = 1;
  for (let i = 0; i < lv.length; i++) if (xp >= lv[i]) level = i + 1;
  return Math.min(world.data.generals.maxLevel, level);
}

export function createArmyGeneralXp(world: World, a: Army, xp: number) {
  const g = a.general;
  if (!g) return;
  g.xp += xp;
  const lvl = levelForXp(world, g.xp);
  if (lvl > g.level) {
    g.level = lvl;
    emit(world, 'upgraded', [a.nation], `Il generale ${g.name} sale al livello ${lvl}`, { x: a.x, y: a.y, refId: a.id });
  }
}
