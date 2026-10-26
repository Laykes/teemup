import { PERK_CONFIG } from '../../../shared/config.js';
import type { PerkHandler, StatBlock } from '../types.js';

export const powerHandler: PerkHandler = {
  id: 'gen_power',

  modifyStats(stats: StatBlock, stacks: number): void {
    const bonus = 1 + PERK_CONFIG.genPowerDamageHealBonusPerStack * stacks;
    stats.damageMul *= bonus;
    stats.healMul *= bonus;
  },
};
