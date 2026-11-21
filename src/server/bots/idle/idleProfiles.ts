import { BOSS_CRATER_RADIUS, OUTER_RING_RADIUS } from '../../../shared/config.js';
import { clampToArena } from '../../../shared/sim/movement.js';
import type { Role } from '../../../shared/types.js';
import type { ServerPlayer } from '../../entities.js';
import type { GameWorld } from '../../gameWorld.js';
import type { BotPerception } from '../perception.js';
import type { BotIdleStyle } from '../state.js';
import type { Vec2 } from '../steering.js';

export interface RoleIdleProfile {
  escortBaseAngle: number;
  idleArcSpread: number;
  escortDist: number;
  idleMinDist: number;
  idleMaxDist: number;
  idleMoveSpeed: number;
  pauseMinSec: number;
  pauseMaxSec: number;
  moveDurationMinSec: number;
  moveDurationMaxSec: number;
  orbitAngularSpeed: number;
  scanIntervalMinSec: number;
  scanIntervalMaxSec: number;
  allyGlanceChance: number;
  aimTurnSpeed: number;
  roamSpeed: number;
  roamWeaveAmp: number;
  roamWeaveFreq: number;
  roamPauseMinSec: number;
  roamPauseMaxSec: number;
}

export const ROLE_IDLE_PROFILES: Record<Role, RoleIdleProfile> = {
  TANK: {
    escortBaseAngle: 0.34,
    idleArcSpread: 1.05,
    escortDist: 155,
    idleMinDist: 125,
    idleMaxDist: 205,
    idleMoveSpeed: 0.58,
    pauseMinSec: 0.9,
    pauseMaxSec: 1.9,
    moveDurationMinSec: 1.4,
    moveDurationMaxSec: 2.5,
    orbitAngularSpeed: 0.42,
    scanIntervalMinSec: 1.2,
    scanIntervalMaxSec: 2.2,
    allyGlanceChance: 0.15,
    aimTurnSpeed: 3.2,
    roamSpeed: 0.86,
    roamWeaveAmp: 0.05,
    roamWeaveFreq: 0.6,
    roamPauseMinSec: 0.6,
    roamPauseMaxSec: 1.4,
  },
  DD: {
    escortBaseAngle: 1.22,
    idleArcSpread: 1.85,
    escortDist: 180,
    idleMinDist: 140,
    idleMaxDist: 235,
    idleMoveSpeed: 0.78,
    pauseMinSec: 0.25,
    pauseMaxSec: 0.75,
    moveDurationMinSec: 1.1,
    moveDurationMaxSec: 2.1,
    orbitAngularSpeed: 0.65,
    scanIntervalMinSec: 0.65,
    scanIntervalMaxSec: 1.4,
    allyGlanceChance: 0.1,
    aimTurnSpeed: 5.5,
    roamSpeed: 0.94,
    roamWeaveAmp: 0.16,
    roamWeaveFreq: 1.35,
    roamPauseMinSec: 0.2,
    roamPauseMaxSec: 0.6,
  },
  HEAL: {
    escortBaseAngle: 2.35,
    idleArcSpread: 1.15,
    escortDist: 135,
    idleMinDist: 105,
    idleMaxDist: 165,
    idleMoveSpeed: 0.46,
    pauseMinSec: 1.0,
    pauseMaxSec: 2.1,
    moveDurationMinSec: 1.4,
    moveDurationMaxSec: 2.5,
    orbitAngularSpeed: 0.36,
    scanIntervalMinSec: 1.2,
    scanIntervalMaxSec: 2.3,
    allyGlanceChance: 0.55,
    aimTurnSpeed: 3.8,
    roamSpeed: 0.8,
    roamWeaveAmp: 0.09,
    roamWeaveFreq: 0.8,
    roamPauseMinSec: 0.7,
    roamPauseMaxSec: 1.6,
  },
};

export const STYLE_SPEED_MUL: Record<BotIdleStyle, number> = {
  PERIMETER_PATROL: 1.0,
  FLANK_PACE: 1.12,
  SOFT_ORBIT: 0.96,
  SENTINEL_SHIFT: 0.84,
};

export const STYLE_PAUSE_MUL: Record<BotIdleStyle, number> = {
  PERIMETER_PATROL: 0.9,
  FLANK_PACE: 0.6,
  SOFT_ORBIT: 0.7,
  SENTINEL_SHIFT: 1.2,
};

export function normalizeAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export function rotateAngleTowards(
  current: number,
  target: number,
  maxStep: number
): number {
  const diff = normalizeAngle(target - current);
  if (Math.abs(diff) <= maxStep) {
    return normalizeAngle(target);
  }
  return normalizeAngle(current + Math.sign(diff) * maxStep);
}

export function randomRange(rng: () => number, min: number, max: number): number {
  return min + rng() * (max - min);
}

export function clampValue(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function clampIdleTarget(
  world: GameWorld,
  x: number,
  y: number,
  botRadius: number,
  anchorAlly: ServerPlayer | null
): Vec2 {
  const inCraterFight =
    world.bossState?.runPhase === 'BOSS_FIGHT' &&
    anchorAlly !== null &&
    Math.hypot(anchorAlly.x, anchorAlly.y) <= BOSS_CRATER_RADIUS;
  const maxRadius = inCraterFight
    ? BOSS_CRATER_RADIUS - 55
    : OUTER_RING_RADIUS - 130;
  return clampToArena(x, y, botRadius, maxRadius);
}

export function findHealGroupCenter(
  anchorAlly: ServerPlayer,
  perception: BotPerception,
  maxDist: number,
  companionWeight: number
): Vec2 {
  const companion = perception.allies.find(
    (a) =>
      a.player.id !== anchorAlly.id &&
      Math.hypot(a.player.x - anchorAlly.x, a.player.y - anchorAlly.y) <= maxDist
  );
  if (!companion) {
    return { x: anchorAlly.x, y: anchorAlly.y };
  }
  const anchorWeight = 1 - companionWeight;
  return {
    x: anchorAlly.x * anchorWeight + companion.player.x * companionWeight,
    y: anchorAlly.y * anchorWeight + companion.player.y * companionWeight,
  };
}
