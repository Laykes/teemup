import { PERK_CONFIG } from '../../../shared/config.js';
import { applyDamage } from '../../systems/combat.js';
import { addEffect } from '../../systems/effectSystem.js';
import type { AbilityCastContext, PerkHandler } from '../types.js';

export const seismicHandler: PerkHandler = {
  id: 'tank_seismic',

  onAbilityCast(ctx: AbilityCastContext, stacks: number): void {
    if (ctx.slot !== 1) return;

    ctx.world.events.push({
      type: 'perk_fx',
      fxKind: 'SEISMIC_CLEAVE',
      sourceId: ctx.player.id,
      x: ctx.player.x,
      y: ctx.player.y,
      dirX: ctx.player.aimX,
      dirY: ctx.player.aimY,
      radius: PERK_CONFIG.tankSeismicRange,
      angleRad: PERK_CONFIG.tankSeismicConeHalfAngleRad * 2,
    });

    if (!ctx.world.enemySpatialHash) return;

    const enemies = ctx.world.enemySpatialHash.queryCone(
      ctx.player.x,
      ctx.player.y,
      ctx.player.aimX,
      ctx.player.aimY,
      PERK_CONFIG.tankSeismicRange,
      PERK_CONFIG.tankSeismicConeHalfAngleRad
    );

    for (const enemy of enemies) {
      if (enemy.dead) continue;

      applyDamage(ctx.world, {
        sourceId: ctx.player.id,
        targetId: enemy.id,
        amount:
          PERK_CONFIG.tankSeismicDamageBase * stacks * ctx.stats.damageMul,
        kind: 'PROC',
        isProc: true,
        procDepth: 1,
      });

      if (!enemy.dead) {
        addEffect(enemy, {
          type: 'STUN',
          sourceId: ctx.player.id,
          magnitude: 1,
          stacks: 1,
          expiresAt: ctx.world.time + PERK_CONFIG.tankSeismicStunDurationSec,
          stackRule: 'REFRESH',
        });

        addEffect(enemy, {
          type: 'SLOW',
          sourceId: ctx.player.id,
          magnitude: PERK_CONFIG.tankSeismicSlowMagnitude,
          stacks: 1,
          expiresAt: ctx.world.time + PERK_CONFIG.tankSeismicSlowDurationSec,
          stackRule: 'MAX',
        });
      }
    }
  },
};
