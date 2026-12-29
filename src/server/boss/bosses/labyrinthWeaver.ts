import { BOSS_ARCHETYPE_PROFILES } from '../../../shared/config.js';
import { crosshairSweepAttack } from '../attacks/crosshairSweep.js';
import { emberBarrageAttack } from '../attacks/emberBarrage.js';
import { labyrinthWaveAttack } from '../attacks/labyrinthWave.js';
import { lightningScatterAttack } from '../attacks/lightningScatter.js';
import type { BossDefinition } from '../types.js';

const profile = BOSS_ARCHETYPE_PROFILES.LABYRINTH_WEAVER;

export const LABYRINTH_WEAVER_BOSS: BossDefinition = {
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
      attackIds: ['LABYRINTH_WAVE', 'LIGHTNING_SCATTER'],
    },
    {
      phase: 2,
      hpThreshold: profile.phaseThresholds[0],
      spawnPylonsOnEnter: true,
      pylonCount: 3,
      attackIds: ['LABYRINTH_WAVE', 'CROSSHAIR_SWEEP', 'LIGHTNING_SCATTER'],
    },
    {
      phase: 3,
      hpThreshold: profile.phaseThresholds[1],
      spawnPylonsOnEnter: true,
      pylonCount: 4,
      attackIds: ['LABYRINTH_WAVE', 'CROSSHAIR_SWEEP', 'EMBER_BARRAGE'],
    },
  ],
  attacks: {
    LABYRINTH_WAVE: labyrinthWaveAttack,
    LIGHTNING_SCATTER: lightningScatterAttack,
    CROSSHAIR_SWEEP: crosshairSweepAttack,
    EMBER_BARRAGE: emberBarrageAttack,
  },
};
