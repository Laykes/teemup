import { BOSS_ARCHETYPE_PROFILES } from '../../../shared/config.js';
import { heavyCrushAttack } from '../attacks/heavyCrush.js';
import { sectorSweepAttack } from '../attacks/sectorSweep.js';
import { singularityPullAttack } from '../attacks/singularityPull.js';
import { solarConvergenceAttack } from '../attacks/solarConvergence.js';
import { voidPulseAttack } from '../attacks/voidPulse.js';
import type { BossDefinition } from '../types.js';

const profile = BOSS_ARCHETYPE_PROFILES.DREAD_MONOLITH;

export const DREAD_MONOLITH_BOSS: BossDefinition = {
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
      attackIds: ['HEAVY_CRUSH', 'SINGULARITY_PULL'],
    },
    {
      phase: 2,
      hpThreshold: profile.phaseThresholds[0],
      spawnPylonsOnEnter: true,
      pylonCount: 4,
      attackIds: ['SINGULARITY_PULL', 'SECTOR_SWEEP', 'HEAVY_CRUSH'],
    },
    {
      phase: 3,
      hpThreshold: profile.phaseThresholds[1],
      spawnPylonsOnEnter: true,
      pylonCount: 4,
      attackIds: [
        'SINGULARITY_PULL',
        'SECTOR_SWEEP',
        'SOLAR_CONVERGENCE',
        'VOID_PULSE',
      ],
    },
  ],
  attacks: {
    HEAVY_CRUSH: heavyCrushAttack,
    SINGULARITY_PULL: singularityPullAttack,
    SECTOR_SWEEP: sectorSweepAttack,
    SOLAR_CONVERGENCE: solarConvergenceAttack,
    VOID_PULSE: voidPulseAttack,
  },
};
