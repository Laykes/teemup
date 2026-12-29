import {
  BOSS_CONFIG,
  BOSS_MIN_CONTRIBUTION,
  type BossRotationMode,
} from '../../shared/config.js';
import type { WorldBossState } from '../../shared/types.js';
import type { ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import { OMEGA_CORE_BOSS } from './bosses/omegaCore.js';
import { computeAvgPlayerLevel } from './scaling.js';
import type { BossDefinition, ServerBossRuntimeState } from './types.js';

export function resetBossRuntime(
  bossState: ServerBossRuntimeState,
  bossConfig: typeof BOSS_CONFIG,
  avgLevelTrigger: number = bossConfig.avgLevelTrigger
): void {
  bossState.runPhase = 'FARMING';
  bossState.runElapsedSec = 0;
  bossState.bossEntityId = null;
  bossState.bossPhase = 1;
  bossState.triggeredPhaseThresholds.clear();
  bossState.pylonIds.clear();
  bossState.currentAttackId = null;
  bossState.mechanicHint = null;
  bossState.attackCompleteAt = 0;
  bossState.attackRotationCursor = 0;
  bossState.attackPayload = {};
  bossState.scheduledActions.length = 0;
  bossState.attackCooldowns.clear();
  bossState.countdown = bossConfig.runTimerSec;
  bossState.enrageAt = 0;
  bossState.avgLevelTrigger = avgLevelTrigger;
  bossState.hp = 0;
  bossState.maxHp = 0;
  bossState.shieldActive = false;
  bossState.rewardsGrantedForCurrentKill = false;
  bossState.rewardCallbackInvoked = false;
  bossState.lastQualifiedHumans = [];
}

export function createBossRuntimeState(
  worldConfig?: Partial<typeof BOSS_CONFIG>,
  bossDef: BossDefinition = OMEGA_CORE_BOSS,
  bossRotation: BossRotationMode = 'CYCLE'
): ServerBossRuntimeState {
  const runTimerSec = worldConfig?.runTimerSec ?? BOSS_CONFIG.runTimerSec;
  const avgLevelTrigger =
    worldConfig?.avgLevelTrigger ?? BOSS_CONFIG.avgLevelTrigger;
  return {
    runPhase: 'FARMING',
    runElapsedSec: 0,
    bossDefinition: bossDef,
    bossRotation,
    bossEntityId: null,
    bossPhase: 1,
    triggeredPhaseThresholds: new Set<number>(),
    pylonIds: new Set<string>(),
    currentAttackId: null,
    mechanicHint: null,
    attackCompleteAt: 0,
    attackTargetX: 0,
    attackTargetY: 0,
    attackTargetPlayerId: null,
    attackRotationCursor: 0,
    attackPayload: {},
    scheduledActions: [],
    attackCooldowns: new Map<string, number>(),
    nextAttackReadyAt: 0,
    countdown: runTimerSec,
    enrageAt: 0,
    avgLevelTrigger,
    hp: 0,
    maxHp: 0,
    shieldActive: false,
    rewardsGrantedForCurrentKill: false,
    rewardCallbackInvoked: false,
    lastQualifiedHumans: [],
  };
}

export function getWorldBossState(world: GameWorld): WorldBossState {
  const s = world.bossState;
  const currentAttack = s.currentAttackId
    ? s.bossDefinition.attacks[s.currentAttackId]?.name ?? s.currentAttackId
    : null;

  const avgLevel = Math.round(computeAvgPlayerLevel(world.players) * 10) / 10;

  return {
    runPhase: s.runPhase,
    bossId: s.bossDefinition.id,
    name: s.bossDefinition.name,
    subtitle: s.bossDefinition.subtitle,
    hp: s.hp,
    maxHp: s.maxHp,
    bossPhase: s.bossPhase,
    phaseThresholds: [...s.bossDefinition.phaseThresholds],
    currentAttack,
    mechanicHint: s.mechanicHint,
    countdown: Math.max(0, Math.round(s.countdown * 10) / 10),
    enrageAt: s.enrageAt,
    shieldActive: s.shieldActive,
    activePylonCount: s.pylonIds.size,
    runTimerTotal: world.bossConfig.runTimerSec,
    avgLevel,
    avgLevelTrigger: s.avgLevelTrigger,
  };
}

export function getRequiredBossContribution(world?: GameWorld): number {
  if (
    world?.bossState &&
    world.bossState.maxHp > 0 &&
    world.bossState.maxHp < (world.bossConfig?.baseHp ?? BOSS_CONFIG.baseHp)
  ) {
    const ratio =
      world.bossConfig?.minContributionRatio ?? BOSS_CONFIG.minContributionRatio;
    return Math.round(world.bossState.maxHp * ratio * 1000) / 1000;
  }
  return world?.bossConfig?.minContribution ?? BOSS_MIN_CONTRIBUTION;
}

export function recordBossContribution(
  player: ServerPlayer,
  amount: number
): void {
  if (amount <= 0) return;
  player.bossContribution =
    Math.round(((player.bossContribution ?? 0) + amount) * 1000) / 1000;
}
