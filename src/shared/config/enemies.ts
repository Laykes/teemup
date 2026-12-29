import type { EnemyTier } from '../types.js';
import {
  BOSS_ARCHETYPE_IDS,
  BOSS_CONFIG,
  type BossArchetypeId,
} from './boss.js';

export type NonBossEnemyArchetypeId =
  | 'SWARMER'
  | 'BRUISER'
  | 'SPITTER'
  | 'GOLIATH'
  | 'SHIELD_PYLON'
  | 'RIFT_RUNNER';

export type EnemyArchetypeId = NonBossEnemyArchetypeId | BossArchetypeId;

export const ENEMY_ARCHETYPE_IDS: readonly EnemyArchetypeId[] = [
  'SWARMER',
  'BRUISER',
  'SPITTER',
  'GOLIATH',
  'SHIELD_PYLON',
  'RIFT_RUNNER',
  ...BOSS_ARCHETYPE_IDS,
] as const;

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
  excludeFromPopulation?: boolean;
  bossPart?: boolean;
  bossContributionMul?: number;
}

export const ENEMY_ARCHETYPES: Record<string, EnemyArchetypeConfig> = {
  SWARMER: {
    id: 'SWARMER',
    name: 'Swarmer',
    tier: 'SMALL',
    targetCount: 28,
    minSpawnRadius: 1950,
    maxSpawnRadius: 3100,
    hp: 120,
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
    hp: 520,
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
    hp: 380,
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
    hp: 1650,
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
    hp: 850,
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
    excludeFromPopulation: true,
    bossPart: true,
    bossContributionMul: BOSS_CONFIG.pylonContributionMultiplier,
  },
  RIFT_RUNNER: {
    id: 'RIFT_RUNNER',
    name: 'Rift Runner',
    tier: 'LARGE',
    targetCount: 0,
    minSpawnRadius: 960,
    maxSpawnRadius: 2600,
    hp: 950,
    speed: 255,
    radius: 25,
    damage: 0,
    attackCooldown: 999,
    attackRange: 0,
    aggroRadius: 950,
    xpDrop: 0,
    specialKind: 'NONE',
    specialCooldown: 0,
    specialDamage: 0,
    specialRadius: 0,
    telegraphDuration: 0,
    excludeFromPopulation: true,
  },
};

export function isBossOrPart(enemy: {
  tier: EnemyTier;
  archetypeId: string;
}): boolean {
  return (
    enemy.tier === 'BOSS' ||
    Boolean(ENEMY_ARCHETYPES[enemy.archetypeId]?.bossPart)
  );
}

export function isExcludedFromPopulation(enemy: {
  tier: EnemyTier;
  archetypeId: string;
}): boolean {
  return (
    enemy.tier === 'BOSS' ||
    Boolean(ENEMY_ARCHETYPES[enemy.archetypeId]?.excludeFromPopulation)
  );
}

export function getBossContributionMultiplier(enemy: {
  tier: EnemyTier;
  archetypeId: string;
}): number {
  if (enemy.tier === 'BOSS') return 1;
  return ENEMY_ARCHETYPES[enemy.archetypeId]?.bossContributionMul ?? 0;
}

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
