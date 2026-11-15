import { MAX_PROC_DEPTH, PERK_CONFIG } from '../../../shared/config.js';
import type { ServerZone } from '../../entities.js';
import type { HealHookContext } from '../../systems/combat.js';
import type { PerkHandler } from '../types.js';

export const hotZoneHandler: PerkHandler = {
  id: 'heal_hot_zone',

  onHealApplied(ctx: HealHookContext, stacks: number): void {
    if (ctx.isProc || ctx.procDepth >= MAX_PROC_DEPTH) {
      return;
    }

    const world = ctx.world;
    if (!world.zones || !world.spawnZone) return;

    let mergedZone: ServerZone | null = null;
    for (const zone of world.zones.values()) {
      if (zone.kind === 'HOT_ZONE' && zone.ownerId === ctx.sourceId) {
        const dx = zone.x - ctx.target.x;
        const dy = zone.y - ctx.target.y;
        if (
          dx * dx + dy * dy <=
          PERK_CONFIG.hotZoneMergeRadius * PERK_CONFIG.hotZoneMergeRadius
        ) {
          mergedZone = zone;
          break;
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
};
