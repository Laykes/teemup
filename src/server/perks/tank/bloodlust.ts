import { MAX_PROC_DEPTH, PERK_CONFIG } from '../../../shared/config.js';
import type { ServerPlayer } from '../../entities.js';
import { applyHeal, type DamageHookContext } from '../../systems/combat.js';
import type { PerkHandler, StatBlock } from '../types.js';

export const bloodlustHandler: PerkHandler = {
  id: 'tank_bloodlust',
  dependsOnHp: true,

  modifyStats(stats: StatBlock, _stacks: number, player: ServerPlayer): void {
    const missingRatio = Math.max(
      0,
      Math.min(1, 1 - player.hp / Math.max(1, player.maxHp))
    );
    const bonus = missingRatio * PERK_CONFIG.tankBloodlustMaxScalingBonus;
    stats.attackSpeedMul *= 1 + bonus;
    stats.damageMul *= 1 + bonus;
  },

  onDamageDealt(ctx: DamageHookContext, stacks: number): void {
    if (ctx.isProc || ctx.procDepth >= MAX_PROC_DEPTH || ctx.hpDamage <= 0) {
      return;
    }

    const factor =
      PERK_CONFIG.tankBloodlustBaseLifesteal +
      PERK_CONFIG.tankBloodlustPerStackLifesteal * (stacks - 1);
    const healAmt = Math.round(ctx.hpDamage * factor * 1000) / 1000;

    if (healAmt > 0) {
      applyHeal(ctx.world, {
        sourceId: ctx.sourceId,
        targetId: ctx.sourceId,
        amount: healAmt,
        isProc: true,
        procDepth: ctx.procDepth + 1,
      });
    }
  },
};
