import { BOT_CONFIG } from '../../shared/config.js';
import type { Role } from '../../shared/types.js';
import type { ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import type { BotBrainDecision } from './brain.js';
import type { BotBuddyLink } from './buddyMatcher.js';
import type { BotPerception } from './perception.js';
import { pickNextRoamTarget } from './roaming.js';
import type { Vec2 } from './steering.js';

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
  cachedPerception: BotPerception | null;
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
    cachedPerception: null,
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
