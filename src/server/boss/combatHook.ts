import {
  BOSS_CRATER_RADIUS,
  ENEMY_ARCHETYPES,
  getBossContributionMultiplier,
} from '../../shared/config.js';
import type { ServerEnemy, ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import type { CombatHook } from '../systems/combat.js';
import { syncBossShieldState } from './attacks/coreShieldPylons.js';
import { triggerBossDefeated } from './rewards.js';
import { recordBossContribution } from './state.js';

export function createBossCombatHook(world: GameWorld): CombatHook {
  const isActiveBoss = (enemy: ServerEnemy): boolean =>
    enemy.tier === 'BOSS' || enemy.id === world.bossState.bossEntityId;

  return {
    onDamageDealt(ctx) {
      if (ctx.source?.isPlayer && !ctx.target.isPlayer) {
        const player = ctx.source as ServerPlayer;
        const enemy = ctx.target as ServerEnemy;
        const dealt = ctx.hpDamage + ctx.absorbed;
        if (dealt > 0) {
          const contribMul = isActiveBoss(enemy)
            ? 1
            : getBossContributionMultiplier(enemy);
          if (contribMul > 0) {
            recordBossContribution(player, dealt * contribMul);
          }
        }
      }
    },

    onDamageTaken(ctx) {
      if (ctx.target.isPlayer && ctx.source && !ctx.source.isPlayer) {
        const player = ctx.target as ServerPlayer;
        const enemy = ctx.source as ServerEnemy;
        const taken = ctx.hpDamage + ctx.absorbed;
        if (taken > 0 && isActiveBoss(enemy)) {
          recordBossContribution(player, taken);
        }
      }
    },

    onHealApplied(ctx) {
      if (
        ctx.source?.isPlayer &&
        ctx.target.isPlayer &&
        ctx.effectiveHeal > 0
      ) {
        const sourcePlayer = ctx.source as ServerPlayer;
        const targetInCrater =
          Math.hypot(ctx.target.x, ctx.target.y) <= BOSS_CRATER_RADIUS;
        const sourceInCrater =
          Math.hypot(ctx.source.x, ctx.source.y) <= BOSS_CRATER_RADIUS;
        if (targetInCrater || sourceInCrater) {
          recordBossContribution(sourcePlayer, ctx.effectiveHeal);
        }
      }
    },

    onKill(ctx) {
      if (!ctx.target.isPlayer) {
        const enemy = ctx.target as ServerEnemy;
        if (ENEMY_ARCHETYPES[enemy.archetypeId]?.bossPart) {
          world.bossState.pylonIds.delete(enemy.id);
          syncBossShieldState(world);
        }
        if (isActiveBoss(enemy) && world.bossState.runPhase === 'BOSS_FIGHT') {
          triggerBossDefeated(world, world.onRewardPlayersBatch);
        }
      }
    },
  };
}
