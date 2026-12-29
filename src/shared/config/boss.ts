import { BOSS_CRATER_RADIUS } from './core.js';
import { BOT_SCALING_WEIGHT } from './bots.js';

export const BOSS_MIN_CONTRIBUTION = 120;
export const CHAMPION_MAX_STACKS = 3;

export type BossArchetypeId =
  | 'OMEGA_CORE'
  | 'PYROCLAST_TITAN'
  | 'LABYRINTH_WEAVER'
  | 'TEMPEST_SERAPH'
  | 'DREAD_MONOLITH';

export const BOSS_ARCHETYPE_IDS: readonly BossArchetypeId[] = [
  'OMEGA_CORE',
  'PYROCLAST_TITAN',
  'LABYRINTH_WEAVER',
  'TEMPEST_SERAPH',
  'DREAD_MONOLITH',
] as const;

export type BossRotationMode = 'FIXED' | 'CYCLE' | 'RANDOM';

export interface BossArchetypeProfile {
  id: BossArchetypeId;
  name: string;
  subtitle: string;
  accentColor: string;
  baseHp: number;
  radius: number;
  speed: number;
  meleeDamage: number;
  meleeCooldown: number;
  meleeRange: number;
  phaseThresholds: readonly [number, number];
}

export const BOSS_CONFIG = {
  id: 'OMEGA_CORE' as BossArchetypeId,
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
  globalXpReward: 350,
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

export const BOSS_ATTACK_CONFIG = {
  emberBarrage: {
    cooldown: 8.5,
    castDuration: 1.65,
    waves: 3,
    waveIntervalSec: 0.52,
    circlesPerWave: 6,
    p3CirclesPerWave: 8,
    radius: 60,
    telegraphSec: 0.95,
    damage: 52,
  },
  lightningScatter: {
    cooldown: 7.2,
    castDuration: 1.3,
    waves: 2,
    waveIntervalSec: 0.55,
    circlesPerWave: 7,
    p3CirclesPerWave: 9,
    radius: 52,
    telegraphSec: 0.85,
    damage: 46,
  },
  labyrinthWave: {
    cooldown: 16.5,
    telegraphDuration: 5.2,
    wallWarmupSec: 1.15,
    wallTickIntervalSec: 0.35,
    wallTickDamage: 26,
    wallSlowMagnitude: 0.42,
    wallSlowDurationSec: 0.55,
    wallThickness: 52,
    ringOuterRadii: [240, 425, 605] as readonly [number, number, number],
    ringGapAnglesRad: [1.15, 0.72, 0.52] as readonly [number, number, number],
    spokeHalfWidth: 24,
    safePocketRadius: 138,
    safePocketDist: 495,
    purgeDamage: 155,
  },
  solarConvergence: {
    cooldown: 11.5,
    telegraphSec: 2.5,
    radius: 145,
    totalSplitDamage: 300,
    minPerPlayerDamage: 45,
    unsoakedBacklashDamage: 145,
  },
  ringCataclysm: {
    cooldown: 9.5,
    telegraphSec: 1.55,
    innerSafeRadius: 225,
    innerNovaRadius: 295,
    outerRadius: BOSS_CRATER_RADIUS,
    damage: 115,
    p3SecondBeatDelaySec: 1.65,
  },
  crosshairSweep: {
    cooldown: 10.5,
    castDuration: 2.7,
    steps: 3,
    stepIntervalSec: 0.85,
    armCount: 4,
    rotationStepRad: Math.PI / 6,
    beamLength: BOSS_CRATER_RADIUS,
    halfWidth: 44,
    telegraphSec: 1.05,
    damage: 88,
  },
  singularityPull: {
    cooldown: 12.0,
    telegraphSec: 1.9,
    pullDurationSec: 1.55,
    pullTickSec: 0.1,
    pullSpeed: 155,
    blastRadius: 265,
    damage: 145,
  },
  sectorSweep: {
    cooldown: 10.0,
    castDuration: 2.6,
    sliceCount: 8,
    wave2DelaySec: 1.35,
    telegraphSec: 1.3,
    radius: BOSS_CRATER_RADIUS,
    damage: 105,
  },
};

export const BOSS_ARCHETYPE_PROFILES: Record<BossArchetypeId, BossArchetypeProfile> = {
  OMEGA_CORE: {
    id: 'OMEGA_CORE',
    name: BOSS_CONFIG.name,
    subtitle: 'Core Shield & Void Pulses',
    accentColor: '#c084fc',
    baseHp: BOSS_CONFIG.baseHp,
    radius: BOSS_CONFIG.radius,
    speed: BOSS_CONFIG.speed,
    meleeDamage: BOSS_CONFIG.meleeDamage,
    meleeCooldown: BOSS_CONFIG.meleeCooldown,
    meleeRange: BOSS_CONFIG.meleeRange,
    phaseThresholds: BOSS_CONFIG.phaseThresholds,
  },
  PYROCLAST_TITAN: {
    id: 'PYROCLAST_TITAN',
    name: 'PYROCLAST TITAN',
    subtitle: 'Ember Barrages & Team Soak',
    accentColor: '#fb923c',
    baseHp: 15200,
    radius: 68,
    speed: 82,
    meleeDamage: 56,
    meleeCooldown: 1.55,
    meleeRange: 30,
    phaseThresholds: [0.7, 0.35] as readonly [number, number],
  },
  LABYRINTH_WEAVER: {
    id: 'LABYRINTH_WEAVER',
    name: 'LABYRINTH WEAVER',
    subtitle: 'Labyrinth Waves & Laser Lanes',
    accentColor: '#fbbf24',
    baseHp: 13200,
    radius: 60,
    speed: 108,
    meleeDamage: 40,
    meleeCooldown: 1.3,
    meleeRange: 26,
    phaseThresholds: [0.65, 0.3] as readonly [number, number],
  },
  TEMPEST_SERAPH: {
    id: 'TEMPEST_SERAPH',
    name: 'TEMPEST SERAPH',
    subtitle: 'Safe-Ring Storms & Rapid AoEs',
    accentColor: '#38bdf8',
    baseHp: 12800,
    radius: 56,
    speed: 128,
    meleeDamage: 38,
    meleeCooldown: 1.1,
    meleeRange: 26,
    phaseThresholds: [0.65, 0.3] as readonly [number, number],
  },
  DREAD_MONOLITH: {
    id: 'DREAD_MONOLITH',
    name: 'DREAD MONOLITH',
    subtitle: 'Singularity Pull & Sector Cleaves',
    accentColor: '#f43f5e',
    baseHp: 16500,
    radius: 72,
    speed: 74,
    meleeDamage: 64,
    meleeCooldown: 1.65,
    meleeRange: 32,
    phaseThresholds: [0.7, 0.35] as readonly [number, number],
  },
};

export const SCALING_CONFIG = {
  perParticipant: 0.25,
  proximityRadius: 350,
  proximityDwellSec: 1.5,
  participantWindowSec: 5.0,
  scaleDownDelaySec: 8.0,
  botScalingWeight: BOT_SCALING_WEIGHT,
};
