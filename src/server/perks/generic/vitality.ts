import { PERK_CONFIG } from '../../../shared/config.js';
import type { PerkHandler, StatBlock } from '../types.js';

export const vitalityHandler: PerkHandler = {
  id: 'gen_vitality',

  modifyStats(stats: StatBlock, stacks: number): void {
    stats.maxHpMul *= 1 + PERK_CONFIG.genVitalityMaxHpBonusPerStack * stacks;
  },
};
