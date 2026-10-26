import type { EnemyTier, Role } from './types.js';

export const CONFIG_VERSION = '1.0.0';

export const SERVER_PORT = 3001;
export const TICK_RATE = 25;
export const TICK_DT = 1 / TICK_RATE; // 0.04s
export const MAX_TICK_WARN_MS = 40;

export const MAP_RADIUS = 3200;
export const BOSS_CRATER_RADIUS = 700;
export const MIDDLE_RING_RADIUS = 1900;
export const OUTER_RING_RADIUS = 3200;
export const PLAYER_SPAWN_RADIUS = 2400;
export const PLAYER_SPAWN_JITTER = 220;

export const AOI_RADIUS = 1600;
export const SPATIAL_CELL_SIZE = 128;
export const MAX_PLAYERS_PER_ROOM = 30;
export const MAX_PROC_DEPTH = 1;

export const INTERPOLATION_DELAY_MS = 100;
export const MAX_INPUTS_PER_SECOND = TICK_RATE * 2;
export const PLAYER_RESPAWN_SEC = 3.0;

export interface RoleConfig {
  role: Role;
  label: string;
  subtitle: string;
  color: string;
  hp: number;
  speed: number;
  radius: number;
  ability1: {
    name: string;
    description: string;
    cooldown: number;
    damage: number;
    heal: number;
    selfHeal: number;
    projectileSpeed: number;
    projectileRadius: number;
    projectileTtl: number;
    coneRange: number;
    coneHalfAngleRad: number;
    slowMagnitude: number;
    slowDuration: number;
    markMagnitude: number;
    markDuration: number;
  };
  ability2: {
    name: string;
    description: string;
    cooldown: number;
    damage: number;
    heal: number;
    radius: number;
    dashSpeed: number;
    dashDuration: number;
    mineDelay: number;
    pullDistance: number;
    tauntDuration: number;
    shieldAmount: number;
    shieldDuration: number;
    overchargeDuration: number;
    overchargeAttackSpeedBonus: number;
    overchargeMoveSpeedBonus: number;
  };
}

export const ROLE_CONFIGS: Record<Role, RoleConfig> = {
  DD: {
    role: 'DD',
    label: 'DAMAGE DEALER',
    subtitle: 'Hoher Burst, Mobilität & AoE-Minen',
    color: '#ff2a55',
    hp: 110,
    speed: 290,
    radius: 22,
    ability1: {
      name: 'Plasma-Salve',
      description: 'Schnelle Plasma-Projektile in Zielrichtung.',
      cooldown: 0.18,
      damage: 24,
      heal: 0,
      selfHeal: 0,
      projectileSpeed: 920,
      projectileRadius: 7,
      projectileTtl: 1.1,
      coneRange: 0,
      coneHalfAngleRad: 0,
      slowMagnitude: 0,
      slowDuration: 0,
      markMagnitude: 0,
      markDuration: 0,
    },
    ability2: {
      name: 'Phase-Dash & Schattenmine',
      description: 'Kurzer Dash in Bewegungs-/Zielrichtung, hinterlässt eine explodierende Schattenmine.',
      cooldown: 2.2,
      damage: 62,
      heal: 0,
      radius: 120,
      dashSpeed: 880,
      dashDuration: 0.22,
      mineDelay: 0.45,
      pullDistance: 0,
      tauntDuration: 0,
      shieldAmount: 0,
      shieldDuration: 0,
      overchargeDuration: 0,
      overchargeAttackSpeedBonus: 0,
      overchargeMoveSpeedBonus: 0,
    },
  },
  TANK: {
    role: 'TANK',
    label: 'VANGUARD TANK',
    subtitle: 'Schockwellen-Kontrolle, Magnet-Spott & Schild',
    color: '#00a8ff',
    hp: 260,
    speed: 240,
    radius: 28,
    ability1: {
      name: 'Schockwellen-Hieb',
      description: 'Breiter Kegel-Hieb vor dem Tank, verursacht Schaden und verlangsamt Gegner.',
      cooldown: 0.38,
      damage: 28,
      heal: 0,
      selfHeal: 0,
      projectileSpeed: 0,
      projectileRadius: 0,
      projectileTtl: 0,
      coneRange: 175,
      coneHalfAngleRad: Math.PI / 3,
      slowMagnitude: 0.35,
      slowDuration: 1.5,
      markMagnitude: 0,
      markDuration: 0,
    },
    ability2: {
      name: 'Magnet-Spott (Taunt-Nova)',
      description: 'Zieht nahe Gegner heran, zwingt sie 3s lang auf den Tank und aktiviert ein Schild.',
      cooldown: 3.0,
      damage: 18,
      heal: 0,
      radius: 260,
      dashSpeed: 0,
      dashDuration: 0,
      mineDelay: 0,
      pullDistance: 75,
      tauntDuration: 3.0,
      shieldAmount: 65,
      shieldDuration: 4.0,
      overchargeDuration: 0,
      overchargeAttackSpeedBonus: 0,
      overchargeMoveSpeedBonus: 0,
    },
  },
  HEAL: {
    role: 'HEAL',
    label: 'PULSE HEALER',
    subtitle: 'Verbündeten-Heilung, Ziel-Markierung & Overcharge-Aura',
    color: '#00ff88',
    hp: 135,
    speed: 275,
    radius: 23,
    ability1: {
      name: 'Puls-Bolt',
      description: 'Heilt getroffene Verbündete stark (und dich selbst leicht) oder schadet & markiert Gegner (+15% Schaden).',
      cooldown: 0.24,
      damage: 19,
      heal: 34,
      selfHeal: 10,
      projectileSpeed: 860,
      projectileRadius: 9,
      projectileTtl: 1.15,
      coneRange: 0,
      coneHalfAngleRad: 0,
      slowMagnitude: 0,
      slowDuration: 0,
      markMagnitude: 0.15,
      markDuration: 3.5,
    },
    ability2: {
      name: 'Overcharge-Aura',
      description: 'Heil-Nova um den Heiler, gewährt allen Verbündeten +35% Attack-Speed & +20% Move-Speed.',
      cooldown: 2.8,
      damage: 0,
      heal: 48,
      radius: 240,
      dashSpeed: 0,
      dashDuration: 0,
      mineDelay: 0,
      pullDistance: 0,
      tauntDuration: 0,
      shieldAmount: 0,
      shieldDuration: 0,
      overchargeDuration: 2.5,
      overchargeAttackSpeedBonus: 0.35,
      overchargeMoveSpeedBonus: 0.2,
    },
  },
};

export type EnemySpecialKind = 'NONE' | 'CLEAVE' | 'HAZARD_TELEGRAPH';

export interface EnemyArchetypeConfig {
  id: string;
  name: string;
  tier: EnemyTier;
  targetCount: number;
  minSpawnRadius: number;
  maxSpawnRadius: number;
  hp: number;
  speed: number;
  radius: number;
  damage: number;
  attackCooldown: number;
  attackRange: number;
  aggroRadius: number;
  xpDrop: number;
  specialKind: EnemySpecialKind;
  specialCooldown: number;
  specialDamage: number;
  specialRadius: number;
  telegraphDuration: number;
}

export const ENEMY_ARCHETYPES: Record<string, EnemyArchetypeConfig> = {
  SWARMER: {
    id: 'SWARMER',
    name: 'Swarmer',
    tier: 'SMALL',
    targetCount: 28,
    minSpawnRadius: 1950,
    maxSpawnRadius: 3100,
    hp: 90,
    speed: 195,
    radius: 18,
    damage: 14,
    attackCooldown: 0.9,
    attackRange: 10,
    aggroRadius: 650,
    xpDrop: 18,
    specialKind: 'NONE',
    specialCooldown: 0,
    specialDamage: 0,
    specialRadius: 0,
    telegraphDuration: 0,
  },
  BRUISER: {
    id: 'BRUISER',
    name: 'Bruiser',
    tier: 'MEDIUM',
    targetCount: 10,
    minSpawnRadius: 1200,
    maxSpawnRadius: 1880,
    hp: 260,
    speed: 165,
    radius: 26,
    damage: 26,
    attackCooldown: 1.15,
    attackRange: 14,
    aggroRadius: 700,
    xpDrop: 45,
    specialKind: 'CLEAVE',
    specialCooldown: 5.0,
    specialDamage: 38,
    specialRadius: 95,
    telegraphDuration: 0.8,
  },
  SPITTER: {
    id: 'SPITTER',
    name: 'Spitter',
    tier: 'MEDIUM',
    targetCount: 8,
    minSpawnRadius: 1250,
    maxSpawnRadius: 1880,
    hp: 190,
    speed: 175,
    radius: 23,
    damage: 22,
    attackCooldown: 1.25,
    attackRange: 180,
    aggroRadius: 720,
    xpDrop: 42,
    specialKind: 'HAZARD_TELEGRAPH',
    specialCooldown: 6.0,
    specialDamage: 34,
    specialRadius: 85,
    telegraphDuration: 0.9,
  },
  GOLIATH: {
    id: 'GOLIATH',
    name: 'Goliath',
    tier: 'LARGE',
    targetCount: 4,
    minSpawnRadius: 760,
    maxSpawnRadius: 1150,
    hp: 780,
    speed: 135,
    radius: 38,
    damage: 44,
    attackCooldown: 1.45,
    attackRange: 20,
    aggroRadius: 800,
    xpDrop: 120,
    specialKind: 'HAZARD_TELEGRAPH',
    specialCooldown: 5.5,
    specialDamage: 75,
    specialRadius: 140,
    telegraphDuration: 1.1,
  },
  SHIELD_PYLON: {
    id: 'SHIELD_PYLON',
    name: 'Shield Pylon',
    tier: 'MEDIUM',
    targetCount: 0,
    minSpawnRadius: 480,
    maxSpawnRadius: 480,
    hp: 450,
    speed: 0,
    radius: 26,
    damage: 0,
    attackCooldown: 999,
    attackRange: 0,
    aggroRadius: 0,
    xpDrop: 35,
    specialKind: 'NONE',
    specialCooldown: 0,
    specialDamage: 0,
    specialRadius: 0,
    telegraphDuration: 0,
  },
};

export const SWARMER_CONFIG = ENEMY_ARCHETYPES.SWARMER;

export const THREAT_CONFIG = {
  damageMultiplier: 1.0,
  tankDamageMultiplier: 4.0,
  healMultiplier: 0.5,
  tauntBonusRatio: 0.1,
  minTauntThreat: 10,
  decayDistance: 900,
  decayRatePerSec: 0.1,
  minThreatThreshold: 0.1,
};

export const BOT_SCALING_WEIGHT = 1.0;

export const BOSS_MIN_CONTRIBUTION = 120;
export const CHAMPION_MAX_STACKS = 3;

export const BOSS_CONFIG = {
  id: 'OMEGA_CORE',
  name: 'OMEGA CORE',
  baseHp: 6000,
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
  pylonHp: 450,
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
export const MIN_ARENA_POPULATION = 10;
export const SHOW_BOT_TAG = true;

export type BotDifficulty = 'EASY' | 'NORMAL' | 'HARD';

export interface BotDifficultyPreset {
  reactionDelayMinSec: number;
  reactionDelayMaxSec: number;
  aimSpreadBaseRad: number;
  aimSpreadPerDistRad: number;
  hesitationChance: number;
}

export const BOT_DIFFICULTY_PRESETS: Record<BotDifficulty, BotDifficultyPreset> = {
  EASY: {
    reactionDelayMinSec: 0.24,
    reactionDelayMaxSec: 0.35,
    aimSpreadBaseRad: 0.09,
    aimSpreadPerDistRad: 0.00022,
    hesitationChance: 0.08,
  },
  NORMAL: {
    reactionDelayMinSec: 0.15,
    reactionDelayMaxSec: 0.3,
    aimSpreadBaseRad: 0.04,
    aimSpreadPerDistRad: 0.00012,
    hesitationChance: 0.03,
  },
  HARD: {
    reactionDelayMinSec: 0.08,
    reactionDelayMaxSec: 0.16,
    aimSpreadBaseRad: 0.015,
    aimSpreadPerDistRad: 0.00005,
    hesitationChance: 0.005,
  },
};

export const BOT_CONFIG = {
  minArenaPopulation: MIN_ARENA_POPULATION,
  showBotTag: SHOW_BOT_TAG,
  decisionHz: 5,
  decisionIntervalTicks: Math.max(1, Math.round(TICK_RATE / 5)),
  difficulty: 'NORMAL' as BotDifficulty,
  reactionDelayMinSec: 0.15,
  reactionDelayMaxSec: 0.3,
  aimSpreadBaseRad: 0.04,
  aimSpreadPerDistRad: 0.00012,
  hesitationChance: 0.03,
  retreatHpRatio: 0.28,
  reengageHpRatio: 0.6,
  supportAllyHpRatio: 0.78,
  criticalAllyHpRatio: 0.45,
  overchargeGroupHpRatio: 0.82,
  buddyMaxBotsPerHuman: 2,
  buddyTargetDist: 170,
  buddyMaxDist: 420,
  buddyUnbindDist: 2200,
  squadSizeMax: 3,
  despawnCombatCooldownSec: 4.0,
  hazardSafetyMargin: 42,
  orbSearchRadius: 550,
  engageRadius: 780,
  separationRadius: 68,
  ddPreferredRange: 260,
  ddMinRange: 150,
  healPreferredRange: 220,
  healMinRange: 130,
  tankInterceptDist: 65,
  maxTickBudgetMs: 2.0,
  presets: BOT_DIFFICULTY_PRESETS,
};

export const SCALING_CONFIG = {
  perParticipant: 0.25,
  proximityRadius: 350,
  proximityDwellSec: 1.5,
  participantWindowSec: 5.0,
  scaleDownDelaySec: 8.0,
  botScalingWeight: BOT_SCALING_WEIGHT,
};

export const XP_CONFIG = {
  baseXp: 40,
  exponent: 1.5,
  maxLevel: 20,
  deathDropRatio: 0.5,
  corpseRunProtectionSec: 15.0,
  orbLifetimeSec: 60.0,
  orbRadius: 10,
  orbPickupRadius: 28,
  orbMagnetRadius: 150,
  orbMagnetSpeed: 420,
};

export function xpForLevel(level: number): number {
  if (level <= 0) return 0;
  return Math.round(XP_CONFIG.baseXp * Math.pow(level, XP_CONFIG.exponent));
}

export function xpThresholdForLevel(level: number): number {
  if (level <= 1) return 0;
  return xpForLevel(level - 1);
}

export function levelFromXp(totalXp: number): number {
  let lvl = 1;
  while (lvl < XP_CONFIG.maxLevel && totalXp >= xpForLevel(lvl)) {
    lvl++;
  }
  return lvl;
}

export const MINIMAP_BROADCAST_INTERVAL_TICKS = 5;

export const ROLE_PERK_WEIGHT = 3;
export const GENERIC_PERK_WEIGHT = 1;

export const PERK_CONFIG = {
  draftChoicesCount: 3,
  rolePerkWeight: ROLE_PERK_WEIGHT,
  genericPerkWeight: GENERIC_PERK_WEIGHT,
  maxProjectilesPerPlayer: 60,
  maxHotZonesPerPlayer: 3,
  hotZoneMergeRadius: 80,
  maxGravityZonesPerPlayer: 2,
  maxMinesPerPlayer: 2,
  botChooseDelaySec: 0.5,

  // Generic
  genVitalityMaxHpBonusPerStack: 0.1,
  genSwiftMoveSpeedBonusPerStack: 0.06,
  genPowerDamageHealBonusPerStack: 0.08,
  genHasteAttackSpeedBonusPerStack: 0.07,
  genMagnetRadiusBonusPerStack: 0.25,

  // DD
  ddSplashRadius: 95,
  ddSplashBaseFactor: 0.35,
  ddSplashPerStackFactor: 0.2,
  ddMultishotExtraPerStack: 2,
  ddMultishotSpreadStepRad: 0.11,
  ddChainBaseJumps: 2,
  ddChainExtraJumpsPerStack: 1,
  ddChainRadius: 240,
  ddChainDamageFactor: 0.5,
  ddDashResetCdReductionPerStack: 1.0,
  ddDashResetMineRadiusBonusPerStack: 0.4,
  ddExecuteHpThreshold: 0.5,
  ddExecuteCritBonusPerStack: 0.4,

  // HEAL
  healHotZoneRadius: 110,
  healHotZoneDurationSec: 4.5,
  healHotZoneTickIntervalSec: 1.0,
  healHotZoneHealPerTickBase: 16,
  healHotZoneHealPerTickStack: 8,
  healOverhealBeamRadius: 360,
  healOverhealBeamDamageFactor: 1.2,
  healTetherRadius: 320,
  healTetherTickIntervalSec: 0.5,
  healTetherPassiveHealPerTick: 8,
  healTetherShareFactor: 0.4,
  healCdrAuraBonus: 0.3,
  healCdrAuraDurationSec: 3.0,
  healMultiboltExtraProjectilesBase: 1,
  healMultiboltSpreadRad: 0.14,
  healMultiboltBounceRadius: 260,
  healMultiboltHomingTurnRateRadPerSec: 3.5,
  healMultiboltHomingRadius: 280,

  // TANK
  tankBloodlustBaseLifesteal: 0.12,
  tankBloodlustPerStackLifesteal: 0.06,
  tankBloodlustMaxScalingBonus: 0.6,
  tankThornsMaxCapRatio: 1.5,
  tankThornsIntervalSec: 2.5,
  tankThornsRadius: 190,
  tankThornsReflectBaseFactor: 1.0,
  tankThornsReflectPerStackFactor: 0.25,
  tankGravityRadiusBonusPerStack: 0.4,
  tankGravityPullMultiplier: 2.0,
  tankGravityZoneDurationSec: 4.0,
  tankGravityZoneTickIntervalSec: 0.5,
  tankGravityZoneDamagePerTick: 12,
  tankGravityZoneSlowMagnitude: 0.45,
  tankColossusMaxHpBonusPerStack: 0.35,
  tankColossusRadiusBonusPerStack: 0.15,
  tankColossusShieldBonusPerStack: 0.35,
  tankSeismicRange: 290,
  tankSeismicConeHalfAngleRad: Math.PI / 5,
  tankSeismicDamageBase: 18,
  tankSeismicStunDurationSec: 0.6,
  tankSeismicSlowMagnitude: 0.5,
  tankSeismicSlowDurationSec: 2.0,
};

