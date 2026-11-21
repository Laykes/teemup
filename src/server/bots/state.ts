import {
  BOSS_CRATER_RADIUS,
  BOT_CONFIG,
  MIDDLE_RING_RADIUS,
  OUTER_RING_RADIUS,
} from '../../shared/config.js';
import { clampToArena } from '../../shared/sim/movement.js';
import type { Role } from '../../shared/types.js';
import type { BotBrainDecision } from './brain.js';
import type { BotBuddyLink } from './buddyMatcher.js';
import type { PerceivedAlly } from './perception.js';
import type { Vec2 } from './steering.js';
import type { ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import { isPlayerAfk } from '../playerLifecycle.js';

export type BotIdleStyle =
  | 'PERIMETER_PATROL'
  | 'FLANK_PACE'
  | 'SOFT_ORBIT'
  | 'SENTINEL_SHIFT';

export interface BotPersonality {
  idleStyle: BotIdleStyle;
  preferredSide: 1 | -1;
  orbitDirection: 1 | -1;
  followDistScale: number;
  formationAngleJitter: number;
  idleSpeedScale: number;
  idleDwellScale: number;
  roamArcBias: number;
  scanRateScale: number;
  phaseOffset: number;
}

export interface BotAgentState {
  botId: string;
  staggerSlot: number;
  decision: BotBrainDecision | null;
  reactionDelaySec: number;
  aimSpreadNoise: number;
  hesitating: boolean;
  roamTarget: Vec2;
  roamUntil: number;
  lastCombatAt: number;
  despawnStartedAt: number | null;
  inputSeq: number;
  personality: BotPersonality;
  idleAnchorId: string | null;
  buddyHeadingAngle: number;
  buddyStillTime: number;
  inStationaryIdle: boolean;
  hasIdleWaypoint: boolean;
  idleLocalOffset: Vec2;
  idleOrbitAngle: number;
  idlePauseUntil: number;
  idleNextActionAt: number;
  idleActiveSide: 1 | -1;
  idleActiveOrbitDir: 1 | -1;
  idleAimAngle: number;
  idleAimTargetAngle: number;
  idleAimNextAt: number;
}

export interface BotSystemState {
  agents: Map<string, BotAgentState>;
  links: Map<string, BotBuddyLink>;
  nextStaggerSlot: number;
  lastStepMs: number;
}

export const ALL_ROLES: readonly Role[] = ['TANK', 'DD', 'HEAL'];

const ROLE_STYLE_WEIGHTS: Record<
  Role,
  ReadonlyArray<readonly [BotIdleStyle, number]>
> = {
  TANK: [
    ['PERIMETER_PATROL', 0.5],
    ['SENTINEL_SHIFT', 0.35],
    ['FLANK_PACE', 0.15],
  ],
  DD: [
    ['FLANK_PACE', 0.45],
    ['SOFT_ORBIT', 0.35],
    ['PERIMETER_PATROL', 0.2],
  ],
  HEAL: [
    ['SOFT_ORBIT', 0.5],
    ['SENTINEL_SHIFT', 0.4],
    ['PERIMETER_PATROL', 0.1],
  ],
};

const ROLE_ROAM_RANGES: Record<Role, { minR: number; maxR: number }> = {
  TANK: {
    minR: BOSS_CRATER_RADIUS + 200,
    maxR: MIDDLE_RING_RADIUS + 420,
  },
  DD: {
    minR: MIDDLE_RING_RADIUS * 0.72,
    maxR: OUTER_RING_RADIUS - 220,
  },
  HEAL: {
    minR: MIDDLE_RING_RADIUS * 0.78,
    maxR: OUTER_RING_RADIUS - 340,
  },
};

export function createBotSystemState(): BotSystemState {
  return {
    agents: new Map(),
    links: new Map(),
    nextStaggerSlot: 0,
    lastStepMs: 0,
  };
}

/** Picks a weighted random idle movement archetype and continuous individuality traits for a bot. */
export function createBotPersonality(
  role: Role,
  rng: () => number
): BotPersonality {
  const weights = ROLE_STYLE_WEIGHTS[role];
  const roll = rng();
  let acc = 0;
  let idleStyle = weights[0][0];
  for (const [style, weight] of weights) {
    acc += weight;
    if (roll < acc) {
      idleStyle = style;
      break;
    }
  }

  return {
    idleStyle,
    preferredSide: rng() < 0.5 ? 1 : -1,
    orbitDirection: rng() < 0.5 ? 1 : -1,
    followDistScale: 0.85 + rng() * 0.3,
    formationAngleJitter: (rng() * 2 - 1) * 0.34,
    idleSpeedScale: 0.82 + rng() * 0.36,
    idleDwellScale: 0.65 + rng() * 0.8,
    roamArcBias: (rng() * 2 - 1) * 0.65,
    scanRateScale: 0.75 + rng() * 0.6,
    phaseOffset: rng() * Math.PI * 2,
  };
}

function segmentMinDistToOrigin(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-6) return Math.hypot(x1, y1);
  const t = Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / lenSq));
  return Math.hypot(x1 + t * dx, y1 + t * dy);
}

export function collectAfkHumans(world: GameWorld): ServerPlayer[] {
  const afk: ServerPlayer[] = [];
  for (const p of world.players.values()) {
    if (!p.isBot && !p.dead && isPlayerAfk(p, world.time)) {
      afk.push(p);
    }
  }
  return afk;
}

export function minDistToPlayers(
  x: number,
  y: number,
  players: readonly ServerPlayer[]
): number {
  let minDist = Infinity;
  for (const p of players) {
    const d = Math.hypot(x - p.x, y - p.y);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

export function pickNextRoamTarget(
  world: GameWorld,
  bot: ServerPlayer,
  anchorAlly: ServerPlayer | null,
  personality?: BotPersonality,
  allies?: readonly PerceivedAlly[]
): Vec2 {
  if (world.bossState?.runPhase === 'BOSS_FIGHT') {
    const angle = world.random() * Math.PI * 2;
    const minR = 120;
    const maxR = BOSS_CRATER_RADIUS * 0.7;
    const r = minR + world.random() * (maxR - minR);
    return {
      x: Math.cos(angle) * r,
      y: Math.sin(angle) * r,
    };
  }

  if (anchorAlly) {
    const angle = world.random() * Math.PI * 2;
    const dist =
      (105 + world.random() * 115) * (personality?.followDistScale ?? 1);
    return clampToArena(
      anchorAlly.x + Math.cos(angle) * dist,
      anchorAlly.y + Math.sin(angle) * dist,
      bot.radius,
      OUTER_RING_RADIUS - 140
    );
  }

  const afkHumans = collectAfkHumans(world);
  const safeAfkDist = BOT_CONFIG.afkLeaveRadius + 150;

  if (
    bot.role === 'HEAL' &&
    allies &&
    allies.length > 0 &&
    world.random() < 0.55
  ) {
    const nonAfkAllies = allies.filter((a) => !a.isAfk);
    if (nonAfkAllies.length > 0) {
      const idx = Math.floor(
        world.random() * Math.min(3, nonAfkAllies.length)
      );
      const ally = nonAfkAllies[idx].player;
      const angle = world.random() * Math.PI * 2;
      const dist = 160 + world.random() * 240;
      const candidate = clampToArena(
        ally.x + Math.cos(angle) * dist,
        ally.y + Math.sin(angle) * dist,
        bot.radius,
        OUTER_RING_RADIUS - 200
      );
      if (
        Math.hypot(candidate.x, candidate.y) > BOSS_CRATER_RADIUS + 130 &&
        minDistToPlayers(candidate.x, candidate.y, afkHumans) >= safeAfkDist
      ) {
        return candidate;
      }
    }
  }

  const currentAngle = Math.atan2(bot.y, bot.x);
  const arcBias = personality?.roamArcBias ?? 0.25;
  const range = ROLE_ROAM_RANGES[bot.role];
  const minR = Math.max(BOSS_CRATER_RADIUS + 140, range.minR);
  const maxR = Math.max(minR + 80, range.maxR);

  if (afkHumans.length === 0) {
    const deltaAngle = arcBias * 0.85 + (world.random() - 0.5) * 1.45;
    const nextAngle = currentAngle + deltaAngle;
    const r = minR + world.random() * (maxR - minR);
    return {
      x: Math.cos(nextAngle) * r,
      y: Math.sin(nextAngle) * r,
    };
  }

  const candidateDeltas = [
    arcBias * 0.85 + (world.random() - 0.5) * 1.45,
    0.85,
    -0.85,
    1.25,
    -1.25,
    1.75,
    -1.75,
  ];
  let bestTarget: Vec2 = { x: Math.cos(currentAngle + 1.0) * minR, y: Math.sin(currentAngle + 1.0) * minR };
  let bestScore = -Infinity;

  for (const delta of candidateDeltas) {
    const nextAngle = currentAngle + delta;
    const r = minR + world.random() * (maxR - minR);
    const cx = Math.cos(nextAngle) * r;
    const cy = Math.sin(nextAngle) * r;
    const afkDist = minDistToPlayers(cx, cy, afkHumans);
    const craterClearance = segmentMinDistToOrigin(bot.x, bot.y, cx, cy);
    const craterPenalty =
      craterClearance < BOSS_CRATER_RADIUS + 80 ? -2000 : 0;
    const score = Math.min(afkDist, safeAfkDist + 300) + craterPenalty + world.random() * 40;
    if (score > bestScore) {
      bestScore = score;
      bestTarget = { x: cx, y: cy };
    }
  }

  return bestTarget;
}

export function createBotAgent(
  world: GameWorld,
  state: BotSystemState,
  bot: ServerPlayer
): BotAgentState {
  const preset =
    BOT_CONFIG.presets[BOT_CONFIG.difficulty] ?? BOT_CONFIG.presets.NORMAL;
  const reactionDelaySec =
    preset.reactionDelayMinSec +
    world.random() *
      Math.max(0, preset.reactionDelayMaxSec - preset.reactionDelayMinSec);

  const staggerSlot = state.nextStaggerSlot % BOT_CONFIG.decisionIntervalTicks;
  state.nextStaggerSlot++;

  const personality = createBotPersonality(bot.role, () => world.random());
  const initialAimAngle = Math.atan2(bot.aimY, bot.aimX);

  return {
    botId: bot.id,
    staggerSlot,
    decision: null,
    reactionDelaySec,
    aimSpreadNoise: 0,
    hesitating: false,
    roamTarget: pickNextRoamTarget(world, bot, null, personality),
    roamUntil: world.time + 4 + world.random() * 4,
    lastCombatAt: 0,
    despawnStartedAt: null,
    inputSeq: bot.lastAckSeq,
    personality,
    idleAnchorId: null,
    buddyHeadingAngle: initialAimAngle,
    buddyStillTime: 0,
    inStationaryIdle: false,
    hasIdleWaypoint: false,
    idleLocalOffset: { x: 0, y: 0 },
    idleOrbitAngle: world.random() * Math.PI * 2,
    idlePauseUntil: 0,
    idleNextActionAt: world.time,
    idleActiveSide: personality.preferredSide,
    idleActiveOrbitDir: personality.orbitDirection,
    idleAimAngle: initialAimAngle,
    idleAimTargetAngle: initialAimAngle,
    idleAimNextAt: world.time + 0.4 + world.random() * 0.8,
  };
}
