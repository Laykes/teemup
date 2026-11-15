import { BOSS_CONFIG, BOSS_MIN_CONTRIBUTION } from '../../shared/config.js';
import type { WorldBossState } from '../../shared/types.js';
import { OMEGA_CORE_BOSS } from './bosses/omegaCore.js';
import type { BossDefinition, ServerBossRuntimeState } from './types.js';
import type { GameWorld, ServerPlayer } from '../gameWorld.js';

export function createBossRuntimeState(
  worldConfig?: Partial<typeof BOSS_CONFIG>,
  bossDef: BossDefinition = OMEGA_CORE_BOSS
): ServerBossRuntimeState {
  const runTimerSec = worldConfig?.runTimerSec ?? BOSS_CONFIG.runTimerSec;
  const avgLevelTrigger =
    worldConfig?.avgLevelTrigger ?? BOSS_CONFIG.avgLevelTrigger;
  return {
    runPhase: 'FARMING',
    runElapsedSec: 0,
    bossDefinition: bossDef,
    bossEntityId: null,
    bossPhase: 1,
    triggeredPhaseThresholds: new Set<number>(),
    pylonIds: new Set<string>(),
    currentAttackId: null,
    attackCompleteAt: 0,
    attackTargetX: 0,
    attackTargetY: 0,
    attackTargetPlayerId: null,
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

  let avgLevel = 0;
  if (world.players.size > 0) {
    let sum = 0;
    for (const p of world.players.values()) {
      sum += p.level;
    }
    avgLevel = Math.round((sum / world.players.size) * 10) / 10;
  }

  return {
    runPhase: s.runPhase,
    name: s.bossDefinition.name,
    hp: s.hp,
    maxHp: s.maxHp,
    bossPhase: s.bossPhase,
    currentAttack,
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
