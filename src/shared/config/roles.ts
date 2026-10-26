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
    subtitle: 'Hoher Burst, Mobilität & AoE-Minen',
    color: '#ff2a55',
    hp: 110,
    speed: 290,
    radius: 22,
    ability1: {
      name: 'Plasma-Salve',
      description: 'Schnelle Plasma-Projektile in Zielrichtung.',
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
      name: 'Phase-Dash & Schattenmine',
      description: 'Kurzer Dash in Bewegungs-/Zielrichtung, hinterlässt eine explodierende Schattenmine.',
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
    subtitle: 'Schockwellen-Kontrolle, Magnet-Spott & Schild',
    color: '#00a8ff',
    hp: 260,
    speed: 240,
    radius: 28,
    ability1: {
      name: 'Schockwellen-Hieb',
      description: 'Breiter Kegel-Hieb vor dem Tank, verursacht Schaden und verlangsamt Gegner.',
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
      name: 'Magnet-Spott (Taunt-Nova)',
      description: 'Zieht nahe Gegner heran, zwingt sie 3s lang auf den Tank und aktiviert ein Schild.',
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
    subtitle: 'Verbündeten-Heilung, Ziel-Markierung & Overcharge-Aura',
    color: '#00ff88',
    hp: 135,
    speed: 275,
    radius: 23,
    ability1: {
      name: 'Puls-Bolt',
      description: 'Heilt getroffene Verbündete stark (und dich selbst leicht) oder schadet & markiert Gegner (+15% Schaden).',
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
      name: 'Overcharge-Aura',
      description: 'Heil-Nova um den Heiler, gewährt allen Verbündeten +35% Attack-Speed & +20% Move-Speed.',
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
