import { MAX_PROC_DEPTH, PERK_CONFIG } from '../../../shared/config.js';
import type { GameWorld, ServerPlayer, ServerZone } from '../../gameWorld.js';
import { applyHeal, type HealHookContext } from '../../systems/combat.js';
import type { PerkHandler } from '../types.js';

export const hotZoneHandler: PerkHandler = {
  id: 'heal_hot_zone',

  onHealApplied(ctx: HealHookContext, stacks: number): void {
    if (ctx.isProc || ctx.procDepth >= MAX_PROC_DEPTH) {
      return;
    }

    const world = ctx.world as GameWorld;
    if (!world.zones || !world.spawnZone) return;

    let mergedZone: ServerZone | null = null;
    let ownCount = 0;
    let oldestZone: ServerZone | null = null;

    for (const zone of world.zones.values()) {
      if (zone.kind === 'HOT_ZONE' && zone.ownerId === ctx.sourceId) {
        ownCount++;
        if (!oldestZone || zone.createdAt < oldestZone.createdAt) {
          oldestZone = zone;
        }
        const dx = zone.x - ctx.target.x;
        const dy = zone.y - ctx.target.y;
        if (dx * dx + dy * dy <= PERK_CONFIG.hotZoneMergeRadius * PERK_CONFIG.hotZoneMergeRadius) {
          mergedZone = zone;
        }
      }
    }

    const healAmount =
      PERK_CONFIG.healHotZoneHealPerTickBase +
      PERK_CONFIG.healHotZoneHealPerTickStack * (stacks - 1);

    if (mergedZone) {
      mergedZone.expiresAt = world.time + PERK_CONFIG.healHotZoneDurationSec;
      mergedZone.duration = PERK_CONFIG.healHotZoneDurationSec;
      mergedZone.x = ctx.target.x;
      mergedZone.y = ctx.target.y;
      mergedZone.healAmount = healAmount;
      return;
    }

    if (ownCount >= PERK_CONFIG.maxHotZonesPerPlayer && oldestZone) {
      world.zones.delete(oldestZone.id);
    }

    world.spawnZone({
      ownerId: ctx.sourceId,
      kind: 'HOT_ZONE',
      x: ctx.target.x,
      y: ctx.target.y,
      radius: PERK_CONFIG.healHotZoneRadius,
      duration: PERK_CONFIG.healHotZoneDurationSec,
      damage: 0,
      healAmount,
      tickInterval: PERK_CONFIG.healHotZoneTickIntervalSec,
      nextTickAt: world.time + PERK_CONFIG.healHotZoneTickIntervalSec,
      triggered: false,
    });
  },

  update(world: GameWorld, player: ServerPlayer, _stacks: number, _dt: number): void {
    for (const zone of world.zones.values()) {
      if (zone.kind !== 'HOT_ZONE' || zone.ownerId !== player.id) continue;

      const interval = zone.tickInterval ?? PERK_CONFIG.healHotZoneTickIntervalSec;
      let nextTick = zone.nextTickAt ?? zone.createdAt + interval;

      while (world.time >= nextTick && world.time < zone.expiresAt) {
        nextTick += interval;
        zone.nextTickAt = nextTick;

        const allies = world.playerSpatialHash.queryRadius(
          zone.x,
          zone.y,
          zone.radius
        );

        for (const ally of allies) {
          if (ally.dead) continue;
          applyHeal(world, {
            sourceId: player.id,
            targetId: ally.id,
            amount: zone.healAmount ?? PERK_CONFIG.healHotZoneHealPerTickBase,
            isProc: true,
            procDepth: 1,
          });
        }
      }
    }
  },
};
