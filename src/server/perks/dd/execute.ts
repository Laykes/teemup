import { MAX_PROC_DEPTH, PERK_CONFIG } from '../../../shared/config.js';
import { applyDamage, type DamageHookContext } from '../../systems/combat.js';
import type { PerkHandler } from '../types.js';

export const executeHandler: PerkHandler = {
  id: 'dd_execute',

  onDamageDealt(ctx: DamageHookContext, stacks: number): void {
    if (ctx.isProc || ctx.procDepth >= MAX_PROC_DEPTH) {
      return;
    }

    const hpBefore = ctx.target.hp + ctx.hpDamage;
    if (hpBefore / Math.max(1, ctx.target.maxHp) <= PERK_CONFIG.ddExecuteHpThreshold) {
      ctx.world.events.push({
        type: 'perk_fx',
        fxKind: 'EXECUTE_CRIT',
        sourceId: ctx.sourceId,
        x: ctx.target.x,
        y: ctx.target.y,
      });

      if (!ctx.target.dead) {
        const bonusDmg = Math.max(
          1,
          ctx.rawAmount * PERK_CONFIG.ddExecuteCritBonusPerStack * stacks
        );
        applyDamage(ctx.world, {
          sourceId: ctx.sourceId,
          targetId: ctx.targetId,
          amount: bonusDmg,
          kind: 'PROC',
          isProc: true,
          procDepth: ctx.procDepth + 1,
        });
      }
    }
  },
};
