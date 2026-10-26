import { PERK_CONFIG } from '../../../shared/config.js';
import type { PerkHandler, StatBlock } from '../types.js';

export const multishotHandler: PerkHandler = {
  id: 'dd_multishot',

  modifyStats(stats: StatBlock, stacks: number): void {
    stats.extraProjectiles += PERK_CONFIG.ddMultishotExtraPerStack * stacks;
    stats.projectileSpreadRad = PERK_CONFIG.ddMultishotSpreadStepRad;
  },
};
