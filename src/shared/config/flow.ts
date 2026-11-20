import type { Role } from '../types.js';

export type FlowTier = 0 | 1 | 2 | 3;

export interface FlowTierSpec {
  tier: FlowTier;
  minChain: number;
  label: '' | 'x1' | 'x5' | 'x10';
  orbMagnetRadiusMul: number;
  orbMagnetSpeedMul: number;
  attackSpeedMul: number;
  moveSpeedMul: number;
  cooldownMul: number;
  audioIntensity: number;
}

export const FLOW_TIER_SPECS: readonly FlowTierSpec[] = [
  {
    tier: 0,
    minChain: 0,
    label: '',
    orbMagnetRadiusMul: 1.0,
    orbMagnetSpeedMul: 1.0,
    attackSpeedMul: 1.0,
    moveSpeedMul: 1.0,
    cooldownMul: 1.0,
    audioIntensity: 0.0,
  },
  {
    tier: 1,
    minChain: 1,
    label: 'x1',
    orbMagnetRadiusMul: 1.12,
    orbMagnetSpeedMul: 1.08,
    attackSpeedMul: 1.04,
    moveSpeedMul: 1.02,
    cooldownMul: 1.0,
    audioIntensity: 0.28,
  },
  {
    tier: 2,
    minChain: 5,
    label: 'x5',
    orbMagnetRadiusMul: 1.28,
    orbMagnetSpeedMul: 1.2,
    attackSpeedMul: 1.09,
    moveSpeedMul: 1.05,
    cooldownMul: 0.96,
    audioIntensity: 0.58,
  },
  {
    tier: 3,
    minChain: 10,
    label: 'x10',
    orbMagnetRadiusMul: 1.48,
    orbMagnetSpeedMul: 1.35,
    attackSpeedMul: 1.15,
    moveSpeedMul: 1.08,
    cooldownMul: 0.93,
    audioIntensity: 0.82,
  },
] as const;

export const FLOW_OVERDRIVE_BONUSES = {
  orbMagnetRadiusMul: 1.75,
  orbMagnetSpeedMul: 1.6,
  attackSpeedMul: 1.28,
  moveSpeedMul: 1.15,
  cooldownMul: 0.86,
  audioIntensity: 1.0,
} as const;

export const FLOW_CONFIG = {
  timerDurationSec: 5.0,
  postOverdriveGraceSec: 4.0,
  maxMeter: 100,
  overdriveDurationSec: 6.0,
  trinityOverdriveDurationSec: 7.5,
  trinitySynergyRadius: 750,
  trinityRoleWindowSec: 8.0,
  killChainGain: 1,
  eliteKillChainGain: 2,
  bossKillChainGain: 4,
  killMeterGain: 14,
  eliteKillMeterGain: 24,
  bossKillMeterGain: 45,
  healChainGain: 1,
  healMeterGain: 12,
  healMinEffective: 5,
  healThrottleSec: 0.45,
  tauntChainGain: 1,
  tauntBaseMeterGain: 12,
  tauntPerEnemyMeterGain: 3,
  tauntMaxMeterGain: 24,
  blockChainGain: 1,
  blockMeterGain: 11,
  blockThrottleSec: 0.5,
  bossHitMeterGain: 5,
  bossHitThrottleSec: 0.9,
} as const;

export const TRINITY_ROLES: readonly Role[] = ['DD', 'TANK', 'HEAL'] as const;

export function getFlowTier(chain: number): FlowTier {
  if (chain >= 10) return 3;
  if (chain >= 5) return 2;
  if (chain >= 1) return 1;
  return 0;
}

export interface FlowBonuses {
  tier: FlowTier;
  label: '' | 'x1' | 'x5' | 'x10' | 'OVERDRIVE';
  orbMagnetRadiusMul: number;
  orbMagnetSpeedMul: number;
  attackSpeedMul: number;
  moveSpeedMul: number;
  cooldownMul: number;
  audioIntensity: number;
}

export function getFlowBonuses(
  chain: number,
  overdriveActive: boolean
): FlowBonuses {
  const tier = getFlowTier(chain);
  if (overdriveActive) {
    return {
      tier,
      label: 'OVERDRIVE',
      ...FLOW_OVERDRIVE_BONUSES,
    };
  }
  const spec = FLOW_TIER_SPECS[tier];
  return {
    tier,
    label: spec.label,
    orbMagnetRadiusMul: spec.orbMagnetRadiusMul,
    orbMagnetSpeedMul: spec.orbMagnetSpeedMul,
    attackSpeedMul: spec.attackSpeedMul,
    moveSpeedMul: spec.moveSpeedMul,
    cooldownMul: spec.cooldownMul,
    audioIntensity: spec.audioIntensity,
  };
}
