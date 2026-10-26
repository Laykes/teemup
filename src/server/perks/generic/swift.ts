import { PERK_CONFIG } from '../../../shared/config.js';
import type { PerkHandler, StatBlock } from '../types.js';

export const swiftHandler: PerkHandler = {
  id: 'gen_swift',

  modifyStats(stats: StatBlock, stacks: number): void {
    stats.moveSpeedMul *= 1 + PERK_CONFIG.genSwiftMoveSpeedBonusPerStack * stacks;
  },
};
