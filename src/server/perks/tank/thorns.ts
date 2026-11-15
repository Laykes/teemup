import { PERK_CONFIG } from '../../../shared/config.js';
import type { ServerPlayer } from '../../entities.js';
import {
  applyDamage,
  type CombatWorld,
  type DamageHookContext,
} from '../../systems/combat.js';
import type { PerkHandler } from '../types.js';

export interface ThornsPerkState {
  storedDamage: number;
  nextNovaAt: number;
}

export function getThornsState(player: ServerPlayer): ThornsPerkState {
  if (!player.perkState) player.perkState = {};
  let state = player.perkState.tank_thorns as ThornsPerkState | undefined;
  if (!state) {
    state = { storedDamage: 0, nextNovaAt: 0 };
    player.perkState.tank_thorns = state;
  }
  return state;
}

export const thornsHandler: PerkHandler = {
  id: 'tank_thorns',

  resetState(player: ServerPlayer): void {
    delete player.perkState?.tank_thorns;
  },

  onDamageTaken(ctx: DamageHookContext, _stacks: number): void {
    if (!ctx.target.isPlayer) return;

    const player = ctx.target as ServerPlayer;
    const state = getThornsState(player);
    const cap = player.maxHp * PERK_CONFIG.tankThornsMaxCapRatio;
    state.storedDamage = Math.min(cap, state.storedDamage + ctx.modifiedAmount);
  },

  update(world: CombatWorld, player: ServerPlayer, stacks: number, _dt: number): void {
    if (player.dead) return;

    const state = getThornsState(player);
    if (state.nextNovaAt <= 0) {
      state.nextNovaAt = world.time + PERK_CONFIG.tankThornsIntervalSec;
    }

    if (world.time >= state.nextNovaAt) {
      state.nextNovaAt = world.time + PERK_CONFIG.tankThornsIntervalSec;

      if (state.storedDamage > 0) {
        const factor =
          PERK_CONFIG.tankThornsReflectBaseFactor +
          PERK_CONFIG.tankThornsReflectPerStackFactor * (stacks - 1);
        const dmg = Math.max(1, state.storedDamage * factor);
        state.storedDamage = 0;

        world.events.push({
          type: 'perk_fx',
          fxKind: 'THORNS_NOVA',
          sourceId: player.id,
          x: player.x,
          y: player.y,
          radius: PERK_CONFIG.tankThornsRadius,
        });

        if (world.enemySpatialHash) {
          const enemies = world.enemySpatialHash.queryRadius(
            player.x,
            player.y,
            PERK_CONFIG.tankThornsRadius
          );
          for (const enemy of enemies) {
            if (enemy.dead) continue;
            applyDamage(world, {
              sourceId: player.id,
              targetId: enemy.id,
              amount: dmg,
              kind: 'PROC',
              isProc: true,
              procDepth: 1,
            });
          }
        }
      }
    }
  },
};
