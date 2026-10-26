import { MAX_PROC_DEPTH, PERK_CONFIG } from '../../../shared/config.js';
import type { HealHookContext } from '../../systems/combat.js';
import { addEffect } from '../../systems/effectSystem.js';
import type { PerkHandler } from '../types.js';

export const cdrAuraHandler: PerkHandler = {
  id: 'heal_cdr_aura',

  onHealApplied(ctx: HealHookContext, stacks: number): void {
    if (ctx.isProc || ctx.procDepth >= MAX_PROC_DEPTH || !ctx.target.isPlayer) {
      return;
    }

    const bonus = Math.min(
      0.7,
      PERK_CONFIG.healCdrAuraBonus + 0.1 * (stacks - 1)
    );
    const expiresAt = ctx.world.time + PERK_CONFIG.healCdrAuraDurationSec;

    addEffect(ctx.target, {
      type: 'HASTE',
      sourceId: ctx.sourceId,
      magnitude: bonus,
      stacks: 1,
      expiresAt,
      stackRule: 'REFRESH',
    });

    addEffect(ctx.target, {
      type: 'CDR',
      sourceId: ctx.sourceId,
      magnitude: bonus,
      stacks: 1,
      expiresAt,
      stackRule: 'REFRESH',
    });
  },
};
