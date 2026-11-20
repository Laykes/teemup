import type { MicroEventKind } from '../types.js';
import { BOSS_CRATER_RADIUS, MAP_RADIUS } from './core.js';

export const MICRO_EVENT_KINDS: readonly MicroEventKind[] = [
  'RIFT_RUNNER',
  'SWARM_FRENZY',
  'OVERCHARGE_SHRINE',
] as const;

export interface MicroEventMeta {
  kind: MicroEventKind;
  title: string;
  subtitle: string;
  shortLabel: string;
  icon: string;
  color: string;
  accentColor: string;
}

export const MICRO_EVENT_META: Readonly<Record<MicroEventKind, MicroEventMeta>> = {
  RIFT_RUNNER: {
    kind: 'RIFT_RUNNER',
    title: 'RIFT RUNNER',
    subtitle: 'Shatter the Crystal Goblin before it warps away!',
    shortLabel: 'LOOT GOBLIN',
    icon: '◆',
    color: '#22d3ee',
    accentColor: '#fbbf24',
  },
  SWARM_FRENZY: {
    kind: 'SWARM_FRENZY',
    title: 'SWARM FRENZY',
    subtitle: 'Dense Swarmer waves incoming — 2× XP Carnage!',
    shortLabel: '2× XP WAVES',
    icon: '⚡',
    color: '#f59e0b',
    accentColor: '#e879f9',
  },
  OVERCHARGE_SHRINE: {
    kind: 'OVERCHARGE_SHRINE',
    title: 'OVERCHARGE SHRINE',
    subtitle: 'Hold inside the shrinking neon ring against Elites!',
    shortLabel: 'HOLD SHRINE',
    icon: '◈',
    color: '#00ff88',
    accentColor: '#38bdf8',
  },
};

export interface MicroEventConfig {
  /** Seconds before the first micro-event triggers during FARMING. */
  firstEventSec: number;
  /** Seconds between consecutive micro-event starts (~90s cadence). */
  intervalSec: number;
  /** Minimum boss countdown remaining required to start a new micro-event. */
  minBossCountdownSec: number;
  /** How long a COMPLETED/FAILED banner stays visible after resolution. */
  resolvedBannerSec: number;
  /** Distance range from active player anchor when spawning an event hotspot. */
  spawnOffsetMin: number;
  spawnOffsetMax: number;
  /** Safe arena radial bounds (outside boss crater, well inside outer wall). */
  minArenaRadius: number;
  maxArenaRadius: number;

  riftRunner: {
    durationSec: number;
    fountainOrbCount: number;
    fountainOrbXp: number;
    fountainScatterMin: number;
    fountainScatterMax: number;
    trailOrbIntervalSec: number;
    trailOrbXp: number;
    jukeCooldownSec: number;
    jukeDistance: number;
    rewardRadius: number;
  };

  swarmFrenzy: {
    durationSec: number;
    xpMultiplier: number;
    radius: number;
    waveIntervalSec: number;
    waveCutoffSec: number;
    swarmersPerWave: number;
    maxActiveSwarmers: number;
    swarmerSpeed: number;
    swarmerAggroRadius: number;
  };

  overchargeShrine: {
    holdDurationSec: number;
    maxEventDurationSec: number;
    startRadius: number;
    minRadius: number;
    emptyGraceSec: number;
    emptyDecayRate: number;
    eliteSpawnThresholds: readonly number[];
    rewardRadius: number;
    teamBuffDurationSec: number;
    teamBuffOverchargeBonus: number;
    teamBuffHasteBonus: number;
    teamBuffCdrBonus: number;
    teamBuffShieldAmount: number;
    teamBuffHealRatio: number;
    teamBuffFlowMeterGain: number;
    dischargeRadius: number;
    dischargeDamage: number;
    dischargeStunSec: number;
  };
}

export const MICRO_EVENT_CONFIG: MicroEventConfig = {
  firstEventSec: 75,
  intervalSec: 90,
  minBossCountdownSec: 30,
  resolvedBannerSec: 4.0,
  spawnOffsetMin: 420,
  spawnOffsetMax: 860,
  minArenaRadius: BOSS_CRATER_RADIUS + 260,
  maxArenaRadius: MAP_RADIUS - 420,

  riftRunner: {
    durationSec: 20,
    fountainOrbCount: 24,
    fountainOrbXp: 35,
    fountainScatterMin: 40,
    fountainScatterMax: 220,
    trailOrbIntervalSec: 1.8,
    trailOrbXp: 15,
    jukeCooldownSec: 3.6,
    jukeDistance: 135,
    rewardRadius: 1100,
  },

  swarmFrenzy: {
    durationSec: 25,
    xpMultiplier: 2,
    radius: 640,
    waveIntervalSec: 4.0,
    waveCutoffSec: 21.0,
    swarmersPerWave: 9,
    maxActiveSwarmers: 30,
    swarmerSpeed: 220,
    swarmerAggroRadius: 1200,
  },

  overchargeShrine: {
    holdDurationSec: 15,
    maxEventDurationSec: 35,
    startRadius: 340,
    minRadius: 150,
    emptyGraceSec: 1.5,
    emptyDecayRate: 0.45,
    eliteSpawnThresholds: [0.0, 0.35, 0.7],
    rewardRadius: 1300,
    teamBuffDurationSec: 15,
    teamBuffOverchargeBonus: 0.35,
    teamBuffHasteBonus: 0.25,
    teamBuffCdrBonus: 0.3,
    teamBuffShieldAmount: 120,
    teamBuffHealRatio: 0.35,
    teamBuffFlowMeterGain: 45,
    dischargeRadius: 520,
    dischargeDamage: 400,
    dischargeStunSec: 1.5,
  },
};
