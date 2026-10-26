import {
  BOSS_CONFIG,
  BOSS_CRATER_RADIUS,
} from '../../shared/config.js';
import type { GameWorld, ServerEnemy, ServerPlayer } from '../gameWorld.js';
import { registerCombatHook } from '../systems/combat.js';
import { syncBossShieldState } from './attacks/coreShieldPylons.js';
import { triggerBossDefeated } from './rewards.js';
import { recordBossContribution } from './state.js';

export function registerBossCombatHook(): void {
  registerCombatHook('bossSystem', {
    onDamageDealt(ctx) {
      if (ctx.source?.isPlayer && !ctx.target.isPlayer) {
        const player = ctx.source as ServerPlayer;
        const enemy = ctx.target as ServerEnemy;
        const dealt = ctx.hpDamage + ctx.absorbed;
        if (dealt > 0) {
          if (enemy.tier === 'BOSS' || enemy.archetypeId === 'OMEGA_CORE') {
            recordBossContribution(player, dealt);
          } else if (enemy.archetypeId === 'SHIELD_PYLON') {
            recordBossContribution(
              player,
              dealt * BOSS_CONFIG.pylonContributionMultiplier
            );
          }
        }
      }
    },

    onDamageTaken(ctx) {
      if (ctx.target.isPlayer && ctx.source && !ctx.source.isPlayer) {
        const player = ctx.target as ServerPlayer;
        const enemy = ctx.source as ServerEnemy;
        const taken = ctx.hpDamage + ctx.absorbed;
        if (
          taken > 0 &&
          (enemy.tier === 'BOSS' || enemy.archetypeId === 'OMEGA_CORE')
        ) {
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
        const gw = ctx.world as unknown as GameWorld;
        if (enemy.archetypeId === 'SHIELD_PYLON' && gw.bossState) {
          gw.bossState.pylonIds.delete(enemy.id);
          syncBossShieldState(gw);
        }
        if (
          (enemy.tier === 'BOSS' ||
            (gw.bossState && enemy.id === gw.bossState.bossEntityId)) &&
          gw.bossState
        ) {
          triggerBossDefeated(gw, gw.onRewardPlayersBatch);
        }
      }
    },
  });
}
