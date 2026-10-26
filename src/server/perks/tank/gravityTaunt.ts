import { PERK_CONFIG, ROLE_CONFIGS } from '../../../shared/config.js';
import type { GameWorld, ServerPlayer, ServerZone } from '../../gameWorld.js';
import { applyDamage } from '../../systems/combat.js';
import { addEffect } from '../../systems/effectSystem.js';
import type { AbilityCastContext, PerkHandler, StatBlock } from '../types.js';

export const gravityTauntHandler: PerkHandler = {
  id: 'tank_gravity_taunt',

  modifyStats(stats: StatBlock, stacks: number): void {
    stats.tauntRadiusMul *=
      1 + PERK_CONFIG.tankGravityRadiusBonusPerStack * stacks;
    stats.pullDistanceMul *= PERK_CONFIG.tankGravityPullMultiplier;
  },

  onAbilityCast(ctx: AbilityCastContext, stacks: number): void {
    if (ctx.slot !== 2) return;

    const world = ctx.world;
    if (!world.zones || !world.spawnZone) return;

    let ownCount = 0;
    let oldestZone: ServerZone | null = null;

    for (const zone of world.zones.values()) {
      if (zone.kind === 'GRAVITY_ZONE' && zone.ownerId === ctx.player.id) {
        ownCount++;
        if (!oldestZone || zone.createdAt < oldestZone.createdAt) {
          oldestZone = zone;
        }
      }
    }

    if (ownCount >= PERK_CONFIG.maxGravityZonesPerPlayer && oldestZone) {
      world.zones.delete(oldestZone.id);
    }

    world.spawnZone({
      ownerId: ctx.player.id,
      kind: 'GRAVITY_ZONE',
      x: ctx.player.x,
      y: ctx.player.y,
      radius: ROLE_CONFIGS.TANK.ability2.radius * ctx.stats.tauntRadiusMul,
      duration: PERK_CONFIG.tankGravityZoneDurationSec,
      damage: PERK_CONFIG.tankGravityZoneDamagePerTick * stacks,
      tickInterval: PERK_CONFIG.tankGravityZoneTickIntervalSec,
      nextTickAt: world.time + PERK_CONFIG.tankGravityZoneTickIntervalSec,
      triggered: false,
    });
  },

  update(world: GameWorld, player: ServerPlayer, _stacks: number, _dt: number): void {
    for (const zone of world.zones.values()) {
      if (zone.kind !== 'GRAVITY_ZONE' || zone.ownerId !== player.id) continue;

      const interval =
        zone.tickInterval ?? PERK_CONFIG.tankGravityZoneTickIntervalSec;
      let nextTick = zone.nextTickAt ?? zone.createdAt + interval;

      while (world.time >= nextTick && world.time < zone.expiresAt) {
        nextTick += interval;
        zone.nextTickAt = nextTick;

        if (world.enemySpatialHash) {
          const enemies = world.enemySpatialHash.queryRadius(
            zone.x,
            zone.y,
            zone.radius
          );
          for (const enemy of enemies) {
            if (enemy.dead) continue;
            addEffect(enemy, {
              type: 'SLOW',
              sourceId: player.id,
              magnitude: PERK_CONFIG.tankGravityZoneSlowMagnitude,
              stacks: 1,
              expiresAt: world.time + 1.0,
              stackRule: 'MAX',
            });
            applyDamage(world, {
              sourceId: player.id,
              targetId: enemy.id,
              amount: zone.damage,
              kind: 'ZONE',
              isProc: true,
              procDepth: 1,
            });
          }
        }
      }
    }
  },
};
