import { PERK_CONFIG } from '../../../shared/config.js';
import type { ServerPlayer } from '../../gameWorld.js';
import type { KillHookContext } from '../../systems/combat.js';
import type { PerkHandler, StatBlock } from '../types.js';

export const dashResetHandler: PerkHandler = {
  id: 'dd_dash_reset',

  modifyStats(stats: StatBlock, stacks: number): void {
    stats.mineRadiusMul *=
      1 + PERK_CONFIG.ddDashResetMineRadiusBonusPerStack * stacks;
  },

  onKill(ctx: KillHookContext, stacks: number): void {
    if (ctx.killer && ctx.killer.isPlayer) {
      const player = ctx.killer as ServerPlayer;
      player.cd2Until = Math.max(
        ctx.world.time,
        player.cd2Until - PERK_CONFIG.ddDashResetCdReductionPerStack * stacks
      );
    }
  },
};
