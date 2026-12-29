import { BOSS_ARCHETYPE_PROFILES } from '../../../shared/config.js';
import { crosshairSweepAttack } from '../attacks/crosshairSweep.js';
import { lightningScatterAttack } from '../attacks/lightningScatter.js';
import { ringCataclysmAttack } from '../attacks/ringCataclysm.js';
import type { BossDefinition } from '../types.js';

const profile = BOSS_ARCHETYPE_PROFILES.TEMPEST_SERAPH;

export const TEMPEST_SERAPH_BOSS: BossDefinition = {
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
      attackIds: ['RING_CATACLYSM', 'LIGHTNING_SCATTER'],
    },
    {
      phase: 2,
      hpThreshold: profile.phaseThresholds[0],
      spawnPylonsOnEnter: true,
      pylonCount: 3,
      attackIds: ['RING_CATACLYSM', 'CROSSHAIR_SWEEP', 'LIGHTNING_SCATTER'],
    },
    {
      phase: 3,
      hpThreshold: profile.phaseThresholds[1],
      spawnPylonsOnEnter: true,
      pylonCount: 3,
      attackIds: ['RING_CATACLYSM', 'CROSSHAIR_SWEEP', 'LIGHTNING_SCATTER'],
    },
  ],
  attacks: {
    RING_CATACLYSM: ringCataclysmAttack,
    LIGHTNING_SCATTER: lightningScatterAttack,
    CROSSHAIR_SWEEP: crosshairSweepAttack,
  },
};
