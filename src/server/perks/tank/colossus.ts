import { PERK_CONFIG } from '../../../shared/config.js';
import type { PerkHandler, StatBlock } from '../types.js';

export const colossusHandler: PerkHandler = {
  id: 'tank_colossus',

  modifyStats(stats: StatBlock, stacks: number): void {
    stats.maxHpMul *= 1 + PERK_CONFIG.tankColossusMaxHpBonusPerStack * stacks;
    stats.radiusMul *= 1 + PERK_CONFIG.tankColossusRadiusBonusPerStack * stacks;
    stats.shieldMul *= 1 + PERK_CONFIG.tankColossusShieldBonusPerStack * stacks;
  },
};
