import {
  BOSS_CRATER_RADIUS,
  CHAMPION_MAX_STACKS,
} from '../../shared/config.js';
import type { ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import {
  invalidatePlayerStats,
  syncDerivedPlayerStats,
} from '../systems/statPipeline.js';
import { computeGlobalXpGain } from '../systems/talentSystem.js';
import { cleanupBossEntities } from './scaling.js';
import { getRequiredBossContribution } from './state.js';
import type { OnRewardPlayersBatchCallback } from './types.js';

export function triggerBossDefeated(
  world: GameWorld,
  onRewardPlayersBatchCallback?: OnRewardPlayersBatchCallback
): ServerPlayer[] {
  cleanupBossEntities(world);

  world.bossState.hp = 0;
  world.bossState.currentAttackId = null;
  world.bossState.runPhase = 'VICTORY_COLLAPSE';
  world.bossState.countdown = world.bossConfig.victoryCollapseSec;

  if (!world.bossState.rewardsGrantedForCurrentKill) {
    world.bossState.rewardsGrantedForCurrentKill = true;

    for (let i = 0; i < world.bossConfig.victoryOrbCount; i++) {
      const angle = world.random() * Math.PI * 2;
      const r = world.random() * (BOSS_CRATER_RADIUS * 0.7);
      world.spawnXpOrb({
        x: Math.cos(angle) * r,
        y: Math.sin(angle) * r,
        value: world.bossConfig.victoryOrbXp,
      });
    }

    const reqContrib = getRequiredBossContribution(world);
    const qualifiedHumans: ServerPlayer[] = [];

    for (const player of world.players.values()) {
      if (player.bossContribution >= reqContrib) {
        player.crowns = (player.crowns ?? 0) + 1;
        player.championStacks = Math.min(CHAMPION_MAX_STACKS, player.crowns);
        invalidatePlayerStats(player);
        syncDerivedPlayerStats(player);

        if (!player.isBot) {
          player.sessionBossTokensEarned =
            (player.sessionBossTokensEarned ?? 0) + world.bossConfig.tokenReward;
          player.sessionSeasonXpEarned =
            (player.sessionSeasonXpEarned ?? 0) + world.bossConfig.seasonXpReward;
          if (player.userId) {
            player.sessionGlobalXpEarned =
              (player.sessionGlobalXpEarned ?? 0) +
              computeGlobalXpGain(player, world.bossConfig.globalXpReward);
          }
          qualifiedHumans.push(player);
        }
      }
    }
    world.bossState.lastQualifiedHumans = qualifiedHumans;
  }

  const cb = onRewardPlayersBatchCallback ?? world.onRewardPlayersBatch;
  if (cb && !world.bossState.rewardCallbackInvoked) {
    world.bossState.rewardCallbackInvoked = true;
    cb(world.bossState.lastQualifiedHumans, {
      bossTokens: world.bossConfig.tokenReward,
      seasonXp: world.bossConfig.seasonXpReward,
      globalXp: world.bossConfig.globalXpReward,
    });
  }

  world.flushPendingGlobalXp?.();
  return world.bossState.lastQualifiedHumans;
}
