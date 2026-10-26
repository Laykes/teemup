import { MAX_PROC_DEPTH, PERK_CONFIG } from '../../../shared/config.js';
import type { GameWorld, ServerEnemy } from '../../gameWorld.js';
import { applyDamage, type HealHookContext } from '../../systems/combat.js';
import type { PerkHandler } from '../types.js';

export const overhealBeamHandler: PerkHandler = {
  id: 'heal_overheal_beam',

  onHealApplied(ctx: HealHookContext, stacks: number): void {
    if (ctx.isProc || ctx.procDepth >= MAX_PROC_DEPTH || ctx.overheal <= 0) {
      return;
    }

    const world = ctx.world as GameWorld;
    if (!world.enemySpatialHash) return;

    const candidates = world.enemySpatialHash.queryRadius(
      ctx.target.x,
      ctx.target.y,
      PERK_CONFIG.healOverhealBeamRadius
    );

    let nearest: ServerEnemy | null = null;
    let nearestDistSq = Infinity;

    for (const enemy of candidates) {
      if (enemy.dead) continue;
      const dx = enemy.x - ctx.target.x;
      const dy = enemy.y - ctx.target.y;
      const distSq = dx * dx + dy * dy;
      if (distSq < nearestDistSq) {
        nearestDistSq = distSq;
        nearest = enemy;
      }
    }

    if (!nearest) return;

    const beamDmg = Math.max(
      1,
      ctx.amount *
        (PERK_CONFIG.healOverhealBeamDamageFactor + 0.2 * (stacks - 1))
    );

    world.events.push({
      type: 'perk_fx',
      fxKind: 'OVERHEAL_BEAM',
      sourceId: ctx.sourceId,
      x: ctx.target.x,
      y: ctx.target.y,
      targetX: nearest.x,
      targetY: nearest.y,
    });

    applyDamage(world, {
      sourceId: ctx.sourceId,
      targetId: nearest.id,
      amount: beamDmg,
      kind: 'PROC',
      isProc: true,
      procDepth: ctx.procDepth + 1,
    });
  },
};
