import type {
  BossArchetypeId,
  BossRotationMode,
} from '../../../shared/config.js';
import type { BossDefinition } from '../types.js';
import { DREAD_MONOLITH_BOSS } from './dreadMonolith.js';
import { LABYRINTH_WEAVER_BOSS } from './labyrinthWeaver.js';
import { OMEGA_CORE_BOSS } from './omegaCore.js';
import { PYROCLAST_TITAN_BOSS } from './pyroclastTitan.js';
import { TEMPEST_SERAPH_BOSS } from './tempestSeraph.js';

export const BOSS_REGISTRY: Record<BossArchetypeId, BossDefinition> = {
  OMEGA_CORE: OMEGA_CORE_BOSS,
  PYROCLAST_TITAN: PYROCLAST_TITAN_BOSS,
  LABYRINTH_WEAVER: LABYRINTH_WEAVER_BOSS,
  TEMPEST_SERAPH: TEMPEST_SERAPH_BOSS,
  DREAD_MONOLITH: DREAD_MONOLITH_BOSS,
};

export const BOSS_ROSTER: readonly BossDefinition[] = [
  OMEGA_CORE_BOSS,
  PYROCLAST_TITAN_BOSS,
  LABYRINTH_WEAVER_BOSS,
  TEMPEST_SERAPH_BOSS,
  DREAD_MONOLITH_BOSS,
];

export function getBossDefinition(id: BossArchetypeId): BossDefinition {
  return BOSS_REGISTRY[id] ?? OMEGA_CORE_BOSS;
}

export function selectInitialBossDefinition(
  bossId: BossArchetypeId | undefined,
  rotation: BossRotationMode,
  rng: () => number = Math.random
): BossDefinition {
  if (bossId) {
    return getBossDefinition(bossId);
  }
  if (rotation === 'RANDOM' && BOSS_ROSTER.length > 0) {
    const idx = Math.floor(rng() * BOSS_ROSTER.length) % BOSS_ROSTER.length;
    return BOSS_ROSTER[idx];
  }
  return OMEGA_CORE_BOSS;
}

export function selectNextBossDefinition(
  currentBossId: BossArchetypeId,
  rotation: BossRotationMode,
  rng: () => number = Math.random
): BossDefinition {
  if (rotation === 'FIXED' || BOSS_ROSTER.length <= 1) {
    return getBossDefinition(currentBossId);
  }

  if (rotation === 'RANDOM') {
    const candidates = BOSS_ROSTER.filter((b) => b.id !== currentBossId);
    const idx = Math.floor(rng() * candidates.length) % candidates.length;
    return candidates[idx];
  }

  const currentIdx = BOSS_ROSTER.findIndex((b) => b.id === currentBossId);
  const nextIdx = (currentIdx + 1) % BOSS_ROSTER.length;
  return BOSS_ROSTER[nextIdx];
}

export {
  OMEGA_CORE_BOSS,
  PYROCLAST_TITAN_BOSS,
  LABYRINTH_WEAVER_BOSS,
  TEMPEST_SERAPH_BOSS,
  DREAD_MONOLITH_BOSS,
};
