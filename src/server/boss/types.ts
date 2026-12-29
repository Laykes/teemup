import type { RunPhase } from '../../shared/types.js';
import type { ServerEnemy, ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';

export interface BossAttackHandler {
  id: string;
  name: string;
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
  id: string;
  name: string;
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
  bossEntityId: string | null;
  bossPhase: number;
  triggeredPhaseThresholds: Set<number>;
  pylonIds: Set<string>;
  currentAttackId: string | null;
  attackCompleteAt: number;
  attackTargetX: number;
  attackTargetY: number;
  attackTargetPlayerId: string | null;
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

