import { BOSS_ARCHETYPE_PROFILES } from '../../../shared/config.js';
import { emberBarrageAttack } from '../attacks/emberBarrage.js';
import { heavyCrushAttack } from '../attacks/heavyCrush.js';
import { ringCataclysmAttack } from '../attacks/ringCataclysm.js';
import { solarConvergenceAttack } from '../attacks/solarConvergence.js';
import type { BossDefinition } from '../types.js';

const profile = BOSS_ARCHETYPE_PROFILES.PYROCLAST_TITAN;

export const PYROCLAST_TITAN_BOSS: BossDefinition = {
  id: profile.id,
  name: profile.name,
  subtitle: profile.subtitle,
  phaseThresholds: profile.phaseThresholds,
  baseHp: profile.baseHp,
  radius: profile.radius,
  speed: profile.speed,
  meleeDamage: profile.meleeDamage,
  meleeCooldown: profile.meleeCooldown,
  meleeRange: profile.meleeRange,
  phases: [
    {
      phase: 1,
      hpThreshold: 1.0,
      spawnPylonsOnEnter: false,
      attackIds: ['EMBER_BARRAGE', 'HEAVY_CRUSH'],
    },
    {
      phase: 2,
      hpThreshold: profile.phaseThresholds[0],
      spawnPylonsOnEnter: true,
      pylonCount: 2,
      attackIds: ['EMBER_BARRAGE', 'SOLAR_CONVERGENCE', 'HEAVY_CRUSH'],
    },
    {
      phase: 3,
      hpThreshold: profile.phaseThresholds[1],
      spawnPylonsOnEnter: true,
      pylonCount: 3,
      attackIds: ['EMBER_BARRAGE', 'SOLAR_CONVERGENCE', 'RING_CATACLYSM'],
    },
  ],
  attacks: {
    EMBER_BARRAGE: emberBarrageAttack,
    HEAVY_CRUSH: heavyCrushAttack,
    SOLAR_CONVERGENCE: solarConvergenceAttack,
    RING_CATACLYSM: ringCataclysmAttack,
  },
};
