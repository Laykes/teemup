import { AOI_RADIUS } from './core.js';

export const XP_CONFIG = {
  baseXp: 60,
  exponent: 1.85,
  maxLevel: 20,
  deathDropRatio: 0.5,
  corpseRunProtectionSec: 60.0,
  orbLifetimeSec: 60.0,
  orbRadius: 10,
  orbPickupRadius: 28,
  orbMagnetRadius: 150,
  orbMagnetSpeed: 420,
  xpShareRadius: AOI_RADIUS,
};

export function xpForLevel(level: number): number {
  if (level <= 0) return 0;
  return Math.round(XP_CONFIG.baseXp * Math.pow(level, XP_CONFIG.exponent));
}

export function xpThresholdForLevel(level: number): number {
  if (level <= 1) return 0;
  return xpForLevel(level - 1);
}

export function levelFromXp(totalXp: number): number {
  let lvl = 1;
  while (lvl < XP_CONFIG.maxLevel && totalXp >= xpForLevel(lvl)) {
    lvl++;
  }
  return lvl;
}
