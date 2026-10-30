import { BOSS_CRATER_RADIUS } from './core.js';
import { BOT_SCALING_WEIGHT } from './bots.js';

export const BOSS_MIN_CONTRIBUTION = 120;
export const CHAMPION_MAX_STACKS = 3;

export const BOSS_CONFIG = {
  id: 'OMEGA_CORE',
  name: 'OMEGA CORE',
  baseHp: 14000,
  radius: 64,
  speed: 95,
  meleeDamage: 48,
  meleeCooldown: 1.4,
  meleeRange: 28,
  aggroRadius: BOSS_CRATER_RADIUS,
  perParticipantScale: 0.25,
  botScalingWeight: BOT_SCALING_WEIGHT,
  phaseThresholds: [0.65, 0.3] as readonly [number, number],
  pylonContributionMultiplier: 1.5,
  pylonCount: 3,
  pylonHp: 850,
  pylonRadius: 26,
  pylonSpawnRadius: 480,
  coreShieldDamageReduction: 0.9,
  coreShieldDamageTakenMul: 0.1,
  runTimerSec: 480,
  avgLevelTrigger: 10,
  announceSec: 30,
  enrageSec: 360,
  victoryCollapseSec: 15,
  defeatCollapseSec: 10,
  minContributionRatio: 0.02,
  minContribution: BOSS_MIN_CONTRIBUTION,
  championMaxStacks: CHAMPION_MAX_STACKS,
  championBonusPerStack: 0.08,
  tokenReward: 25,
  seasonXpReward: 250,
  victoryOrbCount: 24,
  victoryOrbXp: 65,
  heavyCrushCooldown: 7.5,
  heavyCrushTelegraphSec: 1.2,
  heavyCrushDamage: 165,
  heavyCrushRadius: 115,
  voidPulseCooldown: 10.0,
  voidPulseTelegraphSec: 1.5,
  voidPulseDamage: 55,
  voidPulseRadius: BOSS_CRATER_RADIUS,
  enragePulseDamage: 99999,
};

export const SCALING_CONFIG = {
  perParticipant: 0.25,
  proximityRadius: 350,
  proximityDwellSec: 1.5,
  participantWindowSec: 5.0,
  scaleDownDelaySec: 8.0,
  botScalingWeight: BOT_SCALING_WEIGHT,
};
