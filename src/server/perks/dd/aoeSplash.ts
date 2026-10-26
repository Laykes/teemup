import { MAX_PROC_DEPTH, PERK_CONFIG } from '../../../shared/config.js';
import type { GameWorld } from '../../gameWorld.js';
import { applyDamage, type DamageHookContext } from '../../systems/combat.js';
import type { PerkHandler } from '../types.js';

export const aoeSplashHandler: PerkHandler = {
  id: 'dd_aoe_splash',

  onDamageDealt(ctx: DamageHookContext, stacks: number): void {
    if (ctx.isProc || ctx.procDepth >= MAX_PROC_DEPTH || ctx.kind !== 'ABILITY_1') {
      return;
    }

    const splashFactor =
      PERK_CONFIG.ddSplashBaseFactor +
      PERK_CONFIG.ddSplashPerStackFactor * (stacks - 1);
    const splashDmg = Math.max(1, ctx.rawAmount * splashFactor);

    ctx.world.events.push({
      type: 'perk_fx',
      fxKind: 'AOE_SPLASH',
      sourceId: ctx.sourceId,
      x: ctx.target.x,
      y: ctx.target.y,
      radius: PERK_CONFIG.ddSplashRadius,
    });

    const world = ctx.world as GameWorld;
    if (!world.enemySpatialHash) return;

    const nearbyEnemies = world.enemySpatialHash.queryRadius(
      ctx.target.x,
      ctx.target.y,
      PERK_CONFIG.ddSplashRadius
    );

    for (const enemy of nearbyEnemies) {
      if (enemy.dead || enemy.id === ctx.targetId) continue;
      applyDamage(world, {
        sourceId: ctx.sourceId,
        targetId: enemy.id,
        amount: splashDmg,
        kind: 'PROC',
        isProc: true,
        procDepth: ctx.procDepth + 1,
      });
    }
  },
};
