import type { Posture, SiegeMode } from '../sim/types';
import type { SettlementType } from '../sim/data';

/** Every action of the player or of an AI is one of these serialisable commands. */
export type Command =
  | { type: 'move'; nation: number; armyId: number; x: number; y: number; queue?: boolean }
  | { type: 'attack'; nation: number; armyId: number; targetId: number; queue?: boolean }
  | { type: 'merge'; nation: number; armyId: number; targetId: number; queue?: boolean }
  | { type: 'split'; nation: number; armyId: number; soldiers: number }
  | { type: 'found'; nation: number; armyId: number; x?: number; y?: number; queue?: boolean }
  | { type: 'upgrade'; nation: number; settlementId: number; to: SettlementType }
  | { type: 'refuge'; nation: number; armyId: number; settlementId?: number; queue?: boolean }
  | { type: 'siege'; nation: number; armyId: number; settlementId: number; mode: SiegeMode; queue?: boolean }
  | { type: 'siegeMode'; nation: number; armyId: number; mode: SiegeMode }
  | { type: 'retreat'; nation: number; armyId: number }
  | { type: 'posture'; nation: number; armyId: number; posture: Posture }
  | { type: 'recruit'; nation: number; soldiers: number; settlementId?: number }
  | { type: 'recruitGeneral'; nation: number; armyId: number; trait: string }
  | { type: 'chooseOutcome'; nation: number; settlementId: number; outcome: 'assimilate' | 'destroy' }
  | { type: 'government'; nation: number; governmentId: string };

export type CommandType = Command['type'];
