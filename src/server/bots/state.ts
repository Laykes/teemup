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
import type { Vec2 } from './steering.js';
import type { ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';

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
}

export interface BotSystemState {
  agents: Map<string, BotAgentState>;
  links: Map<string, BotBuddyLink>;
  nextStaggerSlot: number;
  lastStepMs: number;
}

export const ALL_ROLES: readonly Role[] = ['TANK', 'DD', 'HEAL'];

export function createBotSystemState(): BotSystemState {
  return {
    agents: new Map(),
    links: new Map(),
    nextStaggerSlot: 0,
    lastStepMs: 0,
  };
}

export function pickNextRoamTarget(
  world: GameWorld,
  bot: ServerPlayer,
  anchorAlly: ServerPlayer | null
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
    const dist = 100 + world.random() * 140;
    return clampToArena(
      anchorAlly.x + Math.cos(angle) * dist,
      anchorAlly.y + Math.sin(angle) * dist,
      bot.radius,
      OUTER_RING_RADIUS - 140
    );
  }

  const currentAngle = Math.atan2(bot.y, bot.x);
  const deltaAngle = (world.random() - 0.35) * 1.2;
  const nextAngle = currentAngle + deltaAngle;
  const minR = MIDDLE_RING_RADIUS * 0.72;
  const maxR = OUTER_RING_RADIUS - 260;
  const r = minR + world.random() * (maxR - minR);
  return {
    x: Math.cos(nextAngle) * r,
    y: Math.sin(nextAngle) * r,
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

  return {
    botId: bot.id,
    staggerSlot,
    decision: null,
    reactionDelaySec,
    aimSpreadNoise: 0,
    hesitating: false,
    roamTarget: pickNextRoamTarget(world, bot, null),
    roamUntil: world.time + 4 + world.random() * 4,
    lastCombatAt: 0,
    despawnStartedAt: null,
    inputSeq: bot.lastAckSeq,
  };
}
