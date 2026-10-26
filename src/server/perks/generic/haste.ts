import { PERK_CONFIG } from '../../../shared/config.js';
import type { PerkHandler, StatBlock } from '../types.js';

export const hasteHandler: PerkHandler = {
  id: 'gen_haste',

  modifyStats(stats: StatBlock, stacks: number): void {
    stats.attackSpeedMul *= 1 + PERK_CONFIG.genHasteAttackSpeedBonusPerStack * stacks;
  },
};
