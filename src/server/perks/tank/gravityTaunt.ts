import { PERK_CONFIG, ROLE_CONFIGS } from '../../../shared/config.js';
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
};
