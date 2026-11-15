import type { Role } from '../types.js';

export interface RoleConfig {
  role: Role;
  label: string;
  subtitle: string;
  color: string;
  hp: number;
  speed: number;
  radius: number;
  ability1: {
    name: string;
    description: string;
    cooldown: number;
    damage: number;
    heal: number;
    selfHeal: number;
    projectileSpeed: number;
    projectileRadius: number;
    projectileTtl: number;
    coneRange: number;
    coneHalfAngleRad: number;
    slowMagnitude: number;
    slowDuration: number;
    markMagnitude: number;
    markDuration: number;
  };
  ability2: {
    name: string;
    description: string;
    cooldown: number;
    damage: number;
    heal: number;
    radius: number;
    dashSpeed: number;
    dashDuration: number;
    mineDelay: number;
    pullDistance: number;
    tauntDuration: number;
    shieldAmount: number;
    shieldDuration: number;
    overchargeDuration: number;
    overchargeAttackSpeedBonus: number;
    overchargeMoveSpeedBonus: number;
  };
}

export const ROLE_CONFIGS: Record<Role, RoleConfig> = {
  DD: {
    role: 'DD',
    label: 'DAMAGE DEALER',
    subtitle: 'High Burst, Mobility & AoE Mines',
    color: '#ff2a55',
    hp: 110,
    speed: 290,
    radius: 22,
    ability1: {
      name: 'Plasma Salvo',
      description: 'Rapid plasma projectiles in target direction.',
      cooldown: 0.18,
      damage: 24,
      heal: 0,
      selfHeal: 0,
      projectileSpeed: 920,
      projectileRadius: 7,
      projectileTtl: 1.1,
      coneRange: 0,
      coneHalfAngleRad: 0,
      slowMagnitude: 0,
      slowDuration: 0,
      markMagnitude: 0,
      markDuration: 0,
    },
    ability2: {
      name: 'Phase Dash & Shadow Mine',
      description: 'Short dash in movement/target direction, leaving behind an exploding shadow mine.',
      cooldown: 2.2,
      damage: 62,
      heal: 0,
      radius: 120,
      dashSpeed: 880,
      dashDuration: 0.22,
      mineDelay: 0.45,
      pullDistance: 0,
      tauntDuration: 0,
      shieldAmount: 0,
      shieldDuration: 0,
      overchargeDuration: 0,
      overchargeAttackSpeedBonus: 0,
      overchargeMoveSpeedBonus: 0,
    },
  },
  TANK: {
    role: 'TANK',
    label: 'VANGUARD TANK',
    subtitle: 'Shockwave Control, Magnetic Taunt & Shield',
    color: '#00a8ff',
    hp: 260,
    speed: 240,
    radius: 28,
    ability1: {
      name: 'Shockwave Cleave',
      description: 'Wide frontal cone strike that deals damage and slows enemies.',
      cooldown: 0.38,
      damage: 28,
      heal: 0,
      selfHeal: 0,
      projectileSpeed: 0,
      projectileRadius: 0,
      projectileTtl: 0,
      coneRange: 175,
      coneHalfAngleRad: Math.PI / 3,
      slowMagnitude: 0.35,
      slowDuration: 1.5,
      markMagnitude: 0,
      markDuration: 0,
    },
    ability2: {
      name: 'Magnetic Taunt (Taunt Nova)',
      description: 'Pulls nearby enemies in, taunting them for 3s and granting a protective shield.',
      cooldown: 3.0,
      damage: 18,
      heal: 0,
      radius: 260,
      dashSpeed: 0,
      dashDuration: 0,
      mineDelay: 0,
      pullDistance: 75,
      tauntDuration: 3.0,
      shieldAmount: 65,
      shieldDuration: 4.0,
      overchargeDuration: 0,
      overchargeAttackSpeedBonus: 0,
      overchargeMoveSpeedBonus: 0,
    },
  },
  HEAL: {
    role: 'HEAL',
    label: 'PULSE HEALER',
    subtitle: 'Ally Healing, Target Marking & Overcharge Aura',
    color: '#00ff88',
    hp: 135,
    speed: 275,
    radius: 23,
    ability1: {
      name: 'Pulse Bolt',
      description: 'Heals struck allies (plus slight self-heal) or damages & marks enemies (+15% damage taken).',
      cooldown: 0.24,
      damage: 19,
      heal: 34,
      selfHeal: 10,
      projectileSpeed: 860,
      projectileRadius: 9,
      projectileTtl: 1.15,
      coneRange: 0,
      coneHalfAngleRad: 0,
      slowMagnitude: 0,
      slowDuration: 0,
      markMagnitude: 0.15,
      markDuration: 3.5,
    },
    ability2: {
      name: 'Overcharge Aura',
      description: 'Healing nova around the healer, granting all allies +35% attack speed & +20% move speed.',
      cooldown: 2.8,
      damage: 0,
      heal: 48,
      radius: 240,
      dashSpeed: 0,
      dashDuration: 0,
      mineDelay: 0,
      pullDistance: 0,
      tauntDuration: 0,
      shieldAmount: 0,
      shieldDuration: 0,
      overchargeDuration: 2.5,
      overchargeAttackSpeedBonus: 0.35,
      overchargeMoveSpeedBonus: 0.2,
    },
  },
};

export const GENERIC_PERK_COLOR = '#f59e0b';

export function getRoleColor(role: Role | 'GENERIC'): string {
  if (role === 'GENERIC') return GENERIC_PERK_COLOR;
  return ROLE_CONFIGS[role].color;
}
