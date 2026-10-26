import { PERK_CONFIG } from '../../../shared/config.js';
import type { PerkHandler, StatBlock } from '../types.js';

export const magnetHandler: PerkHandler = {
  id: 'gen_magnet',

  modifyStats(stats: StatBlock, stacks: number): void {
    const bonus = 1 + PERK_CONFIG.genMagnetRadiusBonusPerStack * stacks;
    stats.orbMagnetRadiusMul *= bonus;
    stats.orbPickupRadiusMul *= bonus;
  },
};
