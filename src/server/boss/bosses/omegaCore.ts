import { BOSS_CONFIG } from '../../../shared/config.js';
import { coreShieldPylonsAttack } from '../attacks/coreShieldPylons.js';
import { heavyCrushAttack } from '../attacks/heavyCrush.js';
import { voidPulseAttack } from '../attacks/voidPulse.js';
import type { BossDefinition } from '../types.js';

export const OMEGA_CORE_BOSS: BossDefinition = {
  id: BOSS_CONFIG.id,
  name: BOSS_CONFIG.name,
  baseHp: BOSS_CONFIG.baseHp,
  radius: BOSS_CONFIG.radius,
  speed: BOSS_CONFIG.speed,
  meleeDamage: BOSS_CONFIG.meleeDamage,
  meleeCooldown: BOSS_CONFIG.meleeCooldown,
  meleeRange: BOSS_CONFIG.meleeRange,
  phases: [
    {
      phase: 1,
      hpThreshold: 1.0,
      spawnPylonsOnEnter: false,
      attackIds: ['HEAVY_CRUSH', 'VOID_PULSE'],
    },
    {
      phase: 2,
      hpThreshold: BOSS_CONFIG.phaseThresholds[0],
      spawnPylonsOnEnter: true,
      pylonCount: BOSS_CONFIG.pylonCount,
      attackIds: ['HEAVY_CRUSH', 'VOID_PULSE'],
    },
    {
      phase: 3,
      hpThreshold: BOSS_CONFIG.phaseThresholds[1],
      spawnPylonsOnEnter: true,
      pylonCount: BOSS_CONFIG.pylonCount,
      attackIds: ['HEAVY_CRUSH', 'VOID_PULSE'],
    },
  ],
  attacks: {
    HEAVY_CRUSH: heavyCrushAttack,
    VOID_PULSE: voidPulseAttack,
    CORE_SHIELD_PYLONS: coreShieldPylonsAttack,
  },
};

