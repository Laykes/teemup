import { MAX_PROC_DEPTH, PERK_CONFIG } from '../../../shared/config.js';
import type { GameWorld, ServerEnemy } from '../../gameWorld.js';
import { applyDamage, type DamageHookContext } from '../../systems/combat.js';
import type { PerkHandler } from '../types.js';

export const chainHandler: PerkHandler = {
  id: 'dd_chain',

  onDamageDealt(ctx: DamageHookContext, stacks: number): void {
    if (ctx.isProc || ctx.procDepth >= MAX_PROC_DEPTH) {
      return;
    }

    const world = ctx.world as GameWorld;
    if (!world.enemySpatialHash) return;

    const maxJumps =
      PERK_CONFIG.ddChainBaseJumps +
      PERK_CONFIG.ddChainExtraJumpsPerStack * (stacks - 1);
    const visited = new Set<string>([ctx.targetId]);

    let cx = ctx.target.x;
    let cy = ctx.target.y;

    for (let jump = 0; jump < maxJumps; jump++) {
      const candidates = world.enemySpatialHash.queryRadius(
        cx,
        cy,
        PERK_CONFIG.ddChainRadius
      );

      let closest: ServerEnemy | null = null;
      let closestDistSq = Infinity;

      for (const enemy of candidates) {
        if (enemy.dead || visited.has(enemy.id)) continue;
        const dx = enemy.x - cx;
        const dy = enemy.y - cy;
        const distSq = dx * dx + dy * dy;
        if (distSq < closestDistSq) {
          closestDistSq = distSq;
          closest = enemy;
        }
      }

      if (!closest) break;

      visited.add(closest.id);

      ctx.world.events.push({
        type: 'perk_fx',
        fxKind: 'CHAIN_LIGHTNING',
        sourceId: ctx.sourceId,
        x: cx,
        y: cy,
        targetX: closest.x,
        targetY: closest.y,
      });

      applyDamage(world, {
        sourceId: ctx.sourceId,
        targetId: closest.id,
        amount: Math.max(1, ctx.rawAmount * PERK_CONFIG.ddChainDamageFactor),
        kind: 'PROC',
        isProc: true,
        procDepth: ctx.procDepth + 1,
      });

      cx = closest.x;
      cy = closest.y;
    }
  },
};
