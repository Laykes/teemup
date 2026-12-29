import type { BossArchetypeId, BossRotationMode } from '../../shared/config.js';
import type { RunPhase } from '../../shared/types.js';
import type { ServerEnemy, ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';

export interface BossScheduledAction {
  executeAt: number;
  run: (world: GameWorld, boss: ServerEnemy) => void;
}

export interface BossAttackHandler {
  id: string;
  name: string;
  mechanicHint?: string;
  cooldown: number;
  telegraphDuration: number;
  getCooldown?(world: GameWorld): number;
  getTelegraphDuration?(world: GameWorld): number;
  canStart?(world: GameWorld, boss: ServerEnemy): boolean;
  telegraph(world: GameWorld, boss: ServerEnemy): void;
  execute(world: GameWorld, boss: ServerEnemy): void;
}

export interface BossPhaseDefinition {
  phase: number;
  hpThreshold: number;
  spawnPylonsOnEnter: boolean;
  pylonCount?: number;
  attackIds: string[];
}

export interface BossDefinition {
  id: BossArchetypeId;
  name: string;
  subtitle: string;
  phaseThresholds: readonly [number, number];
  baseHp: number;
  radius: number;
  speed: number;
  meleeDamage: number;
  meleeCooldown: number;
  meleeRange: number;
  phases: BossPhaseDefinition[];
  attacks: Record<string, BossAttackHandler>;
}

export type OnRewardPlayersBatchCallback = (
  qualifiedHumanPlayers: ServerPlayer[],
  reward: { bossTokens: number; seasonXp: number; globalXp?: number }
) => void;

export interface ServerBossRuntimeState {
  runPhase: RunPhase;
  runElapsedSec: number;
  bossDefinition: BossDefinition;
  bossRotation: BossRotationMode;
  bossEntityId: string | null;
  bossPhase: number;
  triggeredPhaseThresholds: Set<number>;
  pylonIds: Set<string>;
  currentAttackId: string | null;
  mechanicHint: string | null;
  attackCompleteAt: number;
  attackTargetX: number;
  attackTargetY: number;
  attackTargetPlayerId: string | null;
  attackRotationCursor: number;
  attackPayload: Record<string, unknown>;
  scheduledActions: BossScheduledAction[];
  attackCooldowns: Map<string, number>;
  nextAttackReadyAt: number;
  countdown: number;
  enrageAt: number;
  avgLevelTrigger: number;
  hp: number;
  maxHp: number;
  shieldActive: boolean;
  rewardsGrantedForCurrentKill: boolean;
  rewardCallbackInvoked: boolean;
  lastQualifiedHumans: ServerPlayer[];
}

