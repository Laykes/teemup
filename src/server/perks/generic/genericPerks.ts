import { PERK_CONFIG } from '../../../shared/config.js';
import type { PerkHandler, StatBlock } from '../types.js';

export const vitalityHandler: PerkHandler = {
  id: 'gen_vitality',

  modifyStats(stats: StatBlock, stacks: number): void {
    stats.maxHpMul *= 1 + PERK_CONFIG.genVitalityMaxHpBonusPerStack * stacks;
  },
};

export const swiftHandler: PerkHandler = {
  id: 'gen_swift',

  modifyStats(stats: StatBlock, stacks: number): void {
    stats.moveSpeedMul *= 1 + PERK_CONFIG.genSwiftMoveSpeedBonusPerStack * stacks;
  },
};

export const powerHandler: PerkHandler = {
  id: 'gen_power',

  modifyStats(stats: StatBlock, stacks: number): void {
    const bonus = 1 + PERK_CONFIG.genPowerDamageHealBonusPerStack * stacks;
    stats.damageMul *= bonus;
    stats.healMul *= bonus;
  },
};

export const hasteHandler: PerkHandler = {
  id: 'gen_haste',

  modifyStats(stats: StatBlock, stacks: number): void {
    stats.attackSpeedMul *= 1 + PERK_CONFIG.genHasteAttackSpeedBonusPerStack * stacks;
  },
};

export const magnetHandler: PerkHandler = {
  id: 'gen_magnet',

  modifyStats(stats: StatBlock, stacks: number): void {
    const bonus = 1 + PERK_CONFIG.genMagnetRadiusBonusPerStack * stacks;
    stats.orbMagnetRadiusMul *= bonus;
    stats.orbPickupRadiusMul *= bonus;
  },
};
