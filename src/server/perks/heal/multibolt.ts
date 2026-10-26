import { PERK_CONFIG } from '../../../shared/config.js';
import type { PerkHandler, StatBlock } from '../types.js';

export const multiboltHandler: PerkHandler = {
  id: 'heal_multibolt',

  modifyStats(stats: StatBlock, stacks: number): void {
    stats.extraProjectiles +=
      PERK_CONFIG.healMultiboltExtraProjectilesBase + (stacks - 1);
    stats.projectileSpreadRad = PERK_CONFIG.healMultiboltSpreadRad;
    stats.projectileBounceCount += stacks;
    stats.projectileHoming = true;
  },
};
