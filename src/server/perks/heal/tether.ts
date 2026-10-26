import { MAX_PROC_DEPTH, PERK_CONFIG } from '../../../shared/config.js';
import type { GameWorld, ServerPlayer } from '../../gameWorld.js';
import { applyHeal, type HealHookContext } from '../../systems/combat.js';
import type { PerkHandler } from '../types.js';

export function findTetherAlly(
  world: GameWorld,
  player: ServerPlayer
): ServerPlayer | undefined {
  if (!world.playerSpatialHash) return undefined;
  const candidates = world.playerSpatialHash.queryRadius(
    player.x,
    player.y,
    PERK_CONFIG.healTetherRadius
  );

  let nearest: ServerPlayer | undefined;
  let nearestDistSq = Infinity;

  for (const ally of candidates) {
    if (ally.id === player.id || ally.dead) continue;
    const dx = ally.x - player.x;
    const dy = ally.y - player.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < nearestDistSq) {
      nearestDistSq = distSq;
      nearest = ally;
    }
  }

  return nearest;
}

export const tetherHandler: PerkHandler = {
  id: 'heal_tether',

  update(world: GameWorld, player: ServerPlayer, stacks: number, _dt: number): void {
    if (player.dead) {
      player.tetherTargetId = undefined;
      return;
    }

    const ally = findTetherAlly(world, player);
    player.tetherTargetId = ally?.id;

    if (ally && world.time >= player.tetherNextTickAt) {
      player.tetherNextTickAt = world.time + PERK_CONFIG.healTetherTickIntervalSec;
      const passiveHeal = PERK_CONFIG.healTetherPassiveHealPerTick * stacks;
      applyHeal(world, {
        sourceId: player.id,
        targetId: player.id,
        amount: passiveHeal,
        isProc: true,
        procDepth: 1,
      });
      applyHeal(world, {
        sourceId: player.id,
        targetId: ally.id,
        amount: passiveHeal,
        isProc: true,
        procDepth: 1,
      });
    }
  },

  onHealApplied(ctx: HealHookContext, stacks: number): void {
    if (ctx.isProc || ctx.procDepth >= MAX_PROC_DEPTH) {
      return;
    }

    const world = ctx.world as GameWorld;
    if (!world.players) return;

    const healer = world.players.get(ctx.sourceId);
    if (!healer || healer.dead) return;

    const tetherAlly =
      (healer.tetherTargetId ? world.players.get(healer.tetherTargetId) : undefined) ??
      findTetherAlly(world, healer);

    if (tetherAlly && !tetherAlly.dead && tetherAlly.id !== healer.id) {
      healer.tetherTargetId = tetherAlly.id;
      const shareAmount = Math.max(
        1,
        ctx.amount * (PERK_CONFIG.healTetherShareFactor + 0.1 * (stacks - 1))
      );

      if (ctx.targetId === healer.id) {
        applyHeal(world, {
          sourceId: healer.id,
          targetId: tetherAlly.id,
          amount: shareAmount,
          isProc: true,
          procDepth: ctx.procDepth + 1,
        });
      } else {
        const otherTargetId =
          tetherAlly.id !== ctx.targetId ? tetherAlly.id : healer.id;
        applyHeal(world, {
          sourceId: healer.id,
          targetId: otherTargetId,
          amount: shareAmount,
          isProc: true,
          procDepth: ctx.procDepth + 1,
        });
      }
    }
  },
};
