import { BOSS_ARCHETYPE_PROFILES } from '../../../shared/config.js';
import { heavyCrushAttack } from '../attacks/heavyCrush.js';
import { voidPulseAttack } from '../attacks/voidPulse.js';
import type { BossDefinition } from '../types.js';

const profile = BOSS_ARCHETYPE_PROFILES.OMEGA_CORE;

export const OMEGA_CORE_BOSS: BossDefinition = {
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
      attackIds: ['HEAVY_CRUSH', 'VOID_PULSE'],
    },
    {
      phase: 2,
      hpThreshold: profile.phaseThresholds[0],
      spawnPylonsOnEnter: true,
      attackIds: ['HEAVY_CRUSH', 'VOID_PULSE'],
    },
    {
      phase: 3,
      hpThreshold: profile.phaseThresholds[1],
      spawnPylonsOnEnter: true,
      attackIds: ['HEAVY_CRUSH', 'VOID_PULSE'],
    },
  ],
  attacks: {
    HEAVY_CRUSH: heavyCrushAttack,
    VOID_PULSE: voidPulseAttack,
  },
};

