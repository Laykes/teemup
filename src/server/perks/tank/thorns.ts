import { PERK_CONFIG } from '../../../shared/config.js';
import type { GameWorld, ServerPlayer } from '../../gameWorld.js';
import { applyDamage, type DamageHookContext } from '../../systems/combat.js';
import type { PerkHandler } from '../types.js';

export const thornsHandler: PerkHandler = {
  id: 'tank_thorns',

  onDamageTaken(ctx: DamageHookContext, _stacks: number): void {
    if (!ctx.target.isPlayer) return;

    const player = ctx.target as ServerPlayer;
    const cap = player.maxHp * PERK_CONFIG.tankThornsMaxCapRatio;
    player.thornsStoredDamage = Math.min(
      cap,
      (player.thornsStoredDamage ?? 0) + ctx.modifiedAmount
    );
  },

  update(world: GameWorld, player: ServerPlayer, stacks: number, _dt: number): void {
    if (player.dead) return;

    if (!player.thornsNextNovaAt || player.thornsNextNovaAt <= 0) {
      player.thornsNextNovaAt = world.time + PERK_CONFIG.tankThornsIntervalSec;
    }

    if (world.time >= player.thornsNextNovaAt) {
      player.thornsNextNovaAt = world.time + PERK_CONFIG.tankThornsIntervalSec;

      if ((player.thornsStoredDamage ?? 0) > 0) {
        const factor =
          PERK_CONFIG.tankThornsReflectBaseFactor +
          PERK_CONFIG.tankThornsReflectPerStackFactor * (stacks - 1);
        const dmg = Math.max(1, player.thornsStoredDamage * factor);
        player.thornsStoredDamage = 0;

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
