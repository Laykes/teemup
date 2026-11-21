import { MAX_PROC_DEPTH, PERK_CONFIG } from '../../../shared/config.js';
import type { ServerPlayer } from '../../entities.js';
import {
  applyHeal,
  type CombatWorld,
  type HealHookContext,
} from '../../systems/combat.js';
import type { PerkHandler } from '../types.js';

export interface TetherPerkState {
  targetId?: string;
  nextTickAt: number;
}

export function getTetherState(player: ServerPlayer): TetherPerkState {
  if (!player.perkState) player.perkState = {};
  let state = player.perkState.heal_tether as TetherPerkState | undefined;
  if (!state) {
    state = { nextTickAt: 0 };
    player.perkState.heal_tether = state;
  }
  return state;
}

export function getTetherTargetId(player: ServerPlayer): string | undefined {
  return (
    player.tetherTargetId ??
    (player.perkState?.heal_tether as TetherPerkState | undefined)?.targetId
  );
}

export function findTetherAlly(
  world: CombatWorld,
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

  resetState(player: ServerPlayer): void {
    delete player.perkState?.heal_tether;
    player.tetherTargetId = undefined;
  },

  update(world: CombatWorld, player: ServerPlayer, stacks: number, _dt: number): void {
    const state = getTetherState(player);
    if (player.dead) {
      state.targetId = undefined;
      player.tetherTargetId = undefined;
      return;
    }

    const ally = findTetherAlly(world, player);
    state.targetId = ally?.id;
    player.tetherTargetId = ally?.id;

    if (ally && world.time >= state.nextTickAt) {
      state.nextTickAt = world.time + PERK_CONFIG.healTetherTickIntervalSec;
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

    const world = ctx.world;
    if (!world.players) return;

    const healer = world.players.get(ctx.sourceId);
    if (!healer || healer.dead) return;

    const state = getTetherState(healer);
    const tetherAlly =
      (state.targetId ? world.players.get(state.targetId) : undefined) ??
      findTetherAlly(world, healer);

    if (tetherAlly && !tetherAlly.dead && tetherAlly.id !== healer.id) {
      state.targetId = tetherAlly.id;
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
