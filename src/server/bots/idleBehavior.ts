import {
  BOSS_CRATER_RADIUS,
  BOT_CONFIG,
  OUTER_RING_RADIUS,
} from '../../shared/config.js';
import { clampToArena } from '../../shared/sim/movement.js';
import type { Role } from '../../shared/types.js';
import type { ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import { isPlayerAfk } from '../playerLifecycle.js';
import type { BotBuddyLink } from './buddyMatcher.js';
import { isLeavingAfkBuddy, type BotPerception } from './perception.js';
import {
  type BotAgentState,
  type BotIdleStyle,
  collectAfkHumans,
  minDistToPlayers,
  pickNextRoamTarget,
} from './state.js';
import { arrive, normalizeVec, type Vec2 } from './steering.js';

interface RoleIdleProfile {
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

const ROLE_IDLE_PROFILES: Record<Role, RoleIdleProfile> = {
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

const STYLE_SPEED_MUL: Record<BotIdleStyle, number> = {
  PERIMETER_PATROL: 1.0,
  FLANK_PACE: 1.12,
  SOFT_ORBIT: 0.96,
  SENTINEL_SHIFT: 0.84,
};

const STYLE_PAUSE_MUL: Record<BotIdleStyle, number> = {
  PERIMETER_PATROL: 0.9,
  FLANK_PACE: 0.6,
  SOFT_ORBIT: 0.7,
  SENTINEL_SHIFT: 1.2,
};

function normalizeAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function rotateAngleTowards(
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

function randomRange(rng: () => number, min: number, max: number): number {
  return min + rng() * (max - min);
}

function clampValue(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function clampIdleTarget(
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

function syncAnchorTracking(
  world: GameWorld,
  bot: ServerPlayer,
  agent: BotAgentState,
  anchorAlly: ServerPlayer,
  dt: number
): { distToBuddy: number; buddySpeed: number } {
  if (agent.idleAnchorId !== anchorAlly.id) {
    agent.idleAnchorId = anchorAlly.id;
    agent.inStationaryIdle = false;
    agent.hasIdleWaypoint = false;
    agent.idlePauseUntil = 0;
    agent.idleNextActionAt = world.time;
    agent.buddyStillTime = 0;
    agent.idleOrbitAngle = Math.atan2(
      bot.y - anchorAlly.y,
      bot.x - anchorAlly.x
    );
    const speed = Math.hypot(anchorAlly.vx, anchorAlly.vy);
    agent.buddyHeadingAngle =
      speed > 30
        ? Math.atan2(anchorAlly.vy, anchorAlly.vx)
        : Math.atan2(anchorAlly.aimY, anchorAlly.aimX);
  }

  const distToBuddy = Math.hypot(anchorAlly.x - bot.x, anchorAlly.y - bot.y);
  const buddySpeed = Math.hypot(anchorAlly.vx, anchorAlly.vy);

  if (buddySpeed > 45) {
    const moveAngle = Math.atan2(anchorAlly.vy, anchorAlly.vx);
    agent.buddyHeadingAngle = rotateAngleTowards(
      agent.buddyHeadingAngle,
      moveAngle,
      7.0 * dt
    );
    agent.buddyStillTime = Math.max(0, agent.buddyStillTime - dt * 3);
  } else {
    agent.buddyStillTime = Math.min(10, agent.buddyStillTime + dt);
  }

  return { distToBuddy, buddySpeed };
}

function getSectorCenterAngle(
  role: Role,
  buddyHeadingAngle: number,
  activeSide: 1 | -1
): number {
  if (role === 'TANK') return buddyHeadingAngle;
  if (role === 'HEAL') return buddyHeadingAngle + Math.PI;
  return buddyHeadingAngle + activeSide * 0.95;
}

function scoreAllyClearance(
  x: number,
  y: number,
  perception: BotPerception,
  anchorAllyId: string
): number {
  let minDist = Infinity;
  for (const ally of perception.allies) {
    if (ally.player.id === anchorAllyId) continue;
    const d = Math.hypot(x - ally.player.x, y - ally.player.y);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

function pickNextBuddyIdleOffset(
  world: GameWorld,
  bot: ServerPlayer,
  agent: BotAgentState,
  perception: BotPerception,
  anchorAlly: ServerPlayer,
  profile: RoleIdleProfile
): Vec2 {
  const rng = () => world.random();
  const { personality } = agent;
  const style = personality.idleStyle;
  const sectorCenter = getSectorCenterAngle(
    bot.role,
    agent.buddyHeadingAngle,
    agent.idleActiveSide
  );
  const currentAngle = Math.atan2(
    bot.y - anchorAlly.y,
    bot.x - anchorAlly.x
  );

  let bestOffset: Vec2 = { x: profile.escortDist, y: 0 };
  let bestScore = -Infinity;

  for (let i = 0; i < 3; i++) {
    let angle: number;
    if (style === 'PERIMETER_PATROL') {
      const step = agent.idleActiveSide * randomRange(rng, 0.55, 1.15);
      const rawRel = normalizeAngle(currentAngle - sectorCenter) + step;
      if (Math.abs(rawRel) > profile.idleArcSpread) {
        if (i === 0) {
          agent.idleActiveSide = agent.idleActiveSide === 1 ? -1 : 1;
        }
        angle =
          sectorCenter +
          Math.sign(rawRel) * profile.idleArcSpread * randomRange(rng, 0.5, 0.95);
      } else {
        angle = sectorCenter + rawRel;
      }
    } else if (style === 'FLANK_PACE') {
      if (i === 0 && rng() < 0.42) {
        agent.idleActiveSide = agent.idleActiveSide === 1 ? -1 : 1;
      }
      const paceCenter = getSectorCenterAngle(
        bot.role,
        agent.buddyHeadingAngle,
        agent.idleActiveSide
      );
      angle =
        paceCenter + randomRange(rng, -profile.idleArcSpread, profile.idleArcSpread);
    } else {
      // SENTINEL_SHIFT: stays closer to role home angle with noticeable tactical shifts
      const homeAngle =
        agent.buddyHeadingAngle +
        personality.preferredSide * profile.escortBaseAngle +
        personality.formationAngleJitter;
      if (i === 0) {
        agent.idleActiveSide = agent.idleActiveSide === 1 ? -1 : 1;
      }
      angle = homeAngle + agent.idleActiveSide * randomRange(rng, 0.38, 0.72);
    }

    const r = clampValue(
      randomRange(rng, profile.idleMinDist, profile.idleMaxDist) *
        personality.followDistScale,
      100,
      275
    );
    const ox = Math.cos(angle) * r;
    const oy = Math.sin(angle) * r;
    const worldGoal = clampIdleTarget(
      world,
      anchorAlly.x + ox,
      anchorAlly.y + oy,
      bot.radius,
      anchorAlly
    );
    const stepDist = Math.hypot(worldGoal.x - bot.x, worldGoal.y - bot.y);
    const clearance = scoreAllyClearance(
      worldGoal.x,
      worldGoal.y,
      perception,
      anchorAlly.id
    );
    const stepBonus = Math.min(70, stepDist) * 0.5;
    const score =
      (clearance === Infinity ? 1000 : Math.min(220, clearance)) +
      stepBonus +
      rng() * 20;
    if (score > bestScore) {
      bestScore = score;
      bestOffset = {
        x: worldGoal.x - anchorAlly.x,
        y: worldGoal.y - anchorAlly.y,
      };
    }
  }

  return bestOffset;
}

function findHealGroupCenter(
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

function computeMovingEscortMove(
  world: GameWorld,
  bot: ServerPlayer,
  agent: BotAgentState,
  perception: BotPerception,
  anchorAlly: ServerPlayer,
  profile: RoleIdleProfile
): Vec2 {
  const { personality } = agent;
  if (
    bot.role === 'DD' &&
    personality.idleStyle === 'FLANK_PACE' &&
    world.time >= agent.idleNextActionAt
  ) {
    if (world.random() < 0.35) {
      agent.idleActiveSide = agent.idleActiveSide === 1 ? -1 : 1;
    }
    agent.idleNextActionAt = world.time + randomRange(() => world.random(), 4.5, 8.0);
  }

  let angle =
    agent.buddyHeadingAngle +
    agent.idleActiveSide * profile.escortBaseAngle +
    personality.formationAngleJitter * 0.45;
  let dist = profile.escortDist * personality.followDistScale;

  if (bot.role === 'DD') {
    angle +=
      Math.sin(world.time * 1.15 * personality.idleSpeedScale + personality.phaseOffset) *
      0.34;
    dist += Math.cos(world.time * 0.9 + personality.phaseOffset) * 22;
  } else if (bot.role === 'TANK') {
    angle += Math.sin(world.time * 0.55 + personality.phaseOffset) * 0.12;
  }

  dist = clampValue(dist, 100, 265);
  const baseCenter =
    bot.role === 'HEAL'
      ? findHealGroupCenter(anchorAlly, perception, 360, 0.12)
      : { x: anchorAlly.x, y: anchorAlly.y };
  const targetX =
    baseCenter.x + Math.cos(angle) * dist + anchorAlly.vx * 0.16;
  const targetY =
    baseCenter.y + Math.sin(angle) * dist + anchorAlly.vy * 0.16;

  const clamped = clampIdleTarget(world, targetX, targetY, bot.radius, anchorAlly);
  return arrive(bot.x, bot.y, clamped.x, clamped.y, 12, 75);
}

function computeStationaryIdleMove(
  world: GameWorld,
  bot: ServerPlayer,
  agent: BotAgentState,
  perception: BotPerception,
  anchorAlly: ServerPlayer,
  profile: RoleIdleProfile,
  distToBuddy: number,
  dt: number
): Vec2 {
  const rng = () => world.random();
  const { personality } = agent;
  const style = personality.idleStyle;

  if (!agent.inStationaryIdle) {
    agent.inStationaryIdle = true;
    agent.hasIdleWaypoint = false;
    agent.idlePauseUntil = 0;
    agent.idleNextActionAt = world.time;
    agent.idleOrbitAngle = Math.atan2(
      bot.y - anchorAlly.y,
      bot.x - anchorAlly.x
    );
  }

  if (world.time < agent.idlePauseUntil) {
    if (distToBuddy > profile.idleMaxDist * 1.25) {
      agent.idlePauseUntil = 0;
    } else {
      return { x: 0, y: 0 };
    }
  }

  const pauseDuration = () =>
    randomRange(rng, profile.pauseMinSec, profile.pauseMaxSec) *
    personality.idleDwellScale *
    STYLE_PAUSE_MUL[style];
  const moveDuration = () =>
    randomRange(rng, profile.moveDurationMinSec, profile.moveDurationMaxSec) /
    personality.idleSpeedScale;

  if (style === 'SOFT_ORBIT') {
    if (world.time >= agent.idleNextActionAt) {
      if (agent.hasIdleWaypoint) {
        const pauseSec = pauseDuration();
        agent.idlePauseUntil = world.time + pauseSec;
        agent.idleNextActionAt = agent.idlePauseUntil + moveDuration();
        if (bot.role === 'DD' && rng() < 0.28) {
          agent.idleActiveOrbitDir = agent.idleActiveOrbitDir === 1 ? -1 : 1;
        }
        return { x: 0, y: 0 };
      }
      agent.hasIdleWaypoint = true;
      agent.idleNextActionAt = world.time + moveDuration();
    }

    const speedMod = 1 + 0.18 * Math.sin(world.time * 0.9 + personality.phaseOffset);
    agent.idleOrbitAngle = normalizeAngle(
      agent.idleOrbitAngle +
        agent.idleActiveOrbitDir *
          profile.orbitAngularSpeed *
          personality.idleSpeedScale *
          speedMod *
          dt
    );

    const center =
      bot.role === 'HEAL'
        ? findHealGroupCenter(anchorAlly, perception, 340, 0.2)
        : { x: anchorAlly.x, y: anchorAlly.y };
    const centerX = center.x;
    const centerY = center.y;

    const midRadius = (profile.idleMinDist + profile.idleMaxDist) * 0.5;
    const radius = clampValue(
      midRadius * personality.followDistScale +
        Math.sin(world.time * 0.85 + personality.phaseOffset) * 16,
      100,
      265
    );
    const orbitGoal = clampIdleTarget(
      world,
      centerX + Math.cos(agent.idleOrbitAngle) * radius,
      centerY + Math.sin(agent.idleOrbitAngle) * radius,
      bot.radius,
      anchorAlly
    );
    const distToGoal = Math.hypot(orbitGoal.x - bot.x, orbitGoal.y - bot.y);
    const rawMove = arrive(bot.x, bot.y, orbitGoal.x, orbitGoal.y, 6, 48);
    const speedScale =
      distToGoal > 85
        ? 0.9
        : clampValue(
            profile.idleMoveSpeed *
              personality.idleSpeedScale *
              STYLE_SPEED_MUL.SOFT_ORBIT,
            0.35,
            0.95
          );
    return { x: rawMove.x * speedScale, y: rawMove.y * speedScale };
  }

  // Waypoint-based idle styles: PERIMETER_PATROL, FLANK_PACE, SENTINEL_SHIFT
  const currentGoal = clampIdleTarget(
    world,
    anchorAlly.x + agent.idleLocalOffset.x,
    anchorAlly.y + agent.idleLocalOffset.y,
    bot.radius,
    anchorAlly
  );
  const distToGoal = Math.hypot(currentGoal.x - bot.x, currentGoal.y - bot.y);

  if (!agent.hasIdleWaypoint || world.time >= agent.idleNextActionAt) {
    agent.idleLocalOffset = pickNextBuddyIdleOffset(
      world,
      bot,
      agent,
      perception,
      anchorAlly,
      profile
    );
    agent.hasIdleWaypoint = true;
    agent.idleNextActionAt = world.time + moveDuration();
  } else if (distToGoal <= 20) {
    const pauseSec = pauseDuration();
    agent.idlePauseUntil = world.time + pauseSec;
    agent.idleLocalOffset = pickNextBuddyIdleOffset(
      world,
      bot,
      agent,
      perception,
      anchorAlly,
      profile
    );
    agent.idleNextActionAt = agent.idlePauseUntil + moveDuration();
    return { x: 0, y: 0 };
  }

  const nextGoal = clampIdleTarget(
    world,
    anchorAlly.x + agent.idleLocalOffset.x,
    anchorAlly.y + agent.idleLocalOffset.y,
    bot.radius,
    anchorAlly
  );
  const rawMove = arrive(bot.x, bot.y, nextGoal.x, nextGoal.y, 14, 70);
  const speedScale = clampValue(
    profile.idleMoveSpeed *
      personality.idleSpeedScale *
      STYLE_SPEED_MUL[style],
    0.35,
    0.96
  );
  return { x: rawMove.x * speedScale, y: rawMove.y * speedScale };
}

/**
 * Computes role-specific escort and individualized idle movement around the bot's anchor ally.
 * Urgent catch-up (>310px) runs at full speed so buddy cohesion stays crisp.
 */
export function computeBuddyFollowMove(
  world: GameWorld,
  bot: ServerPlayer,
  agent: BotAgentState,
  perception: BotPerception,
  anchorAlly: ServerPlayer,
  link: BotBuddyLink | undefined,
  dt: number
): Vec2 {
  const profile = ROLE_IDLE_PROFILES[bot.role];
  const { distToBuddy } = syncAnchorTracking(world, bot, agent, anchorAlly, dt);

  if (distToBuddy > 310 || link?.approachingBuddy) {
    agent.inStationaryIdle = false;
    agent.hasIdleWaypoint = false;
    agent.idlePauseUntil = 0;
    agent.idleNextActionAt = world.time;

    if (distToBuddy > 380) {
      return arrive(bot.x, bot.y, anchorAlly.x, anchorAlly.y, 20, 75);
    }
    const slotAngle =
      agent.buddyHeadingAngle +
      agent.idleActiveSide * profile.escortBaseAngle +
      agent.personality.formationAngleJitter * 0.4;
    const slotDist = profile.escortDist * agent.personality.followDistScale;
    const slot = clampIdleTarget(
      world,
      anchorAlly.x + Math.cos(slotAngle) * slotDist,
      anchorAlly.y + Math.sin(slotAngle) * slotDist,
      bot.radius,
      anchorAlly
    );
    return arrive(bot.x, bot.y, slot.x, slot.y, 16, 70);
  }

  if (agent.buddyStillTime < 0.35) {
    agent.inStationaryIdle = false;
    return computeMovingEscortMove(
      world,
      bot,
      agent,
      perception,
      anchorAlly,
      profile
    );
  }

  return computeStationaryIdleMove(
    world,
    bot,
    agent,
    perception,
    anchorAlly,
    profile,
    distToBuddy,
    dt
  );
}

/**
 * Computes individualized arena roaming movement with waypoint pauses, cruise speed variation, and subtle weave.
 */
export function computeRoamMove(
  world: GameWorld,
  bot: ServerPlayer,
  agent: BotAgentState,
  perception: BotPerception,
  anchorAlly: ServerPlayer | null
): Vec2 {
  const profile = ROLE_IDLE_PROFILES[bot.role];
  const { personality } = agent;
  const rng = () => world.random();

  const hasActiveHumanAnchor = Boolean(
    anchorAlly && !anchorAlly.isBot && !isPlayerAfk(anchorAlly, world.time)
  );
  const leavingAfk = isLeavingAfkBuddy({
    hasActiveHumanAnchor,
    inBossFight: world.bossState?.runPhase === 'BOSS_FIGHT',
    nearestAfkHuman: perception.nearestAfkHuman,
  });

  if (leavingAfk) {
    agent.idlePauseUntil = 0;
    const afkHumans = collectAfkHumans(world);
    const safeAfkDist = BOT_CONFIG.afkLeaveRadius + 150;
    const distToRoam = Math.hypot(
      agent.roamTarget.x - bot.x,
      agent.roamTarget.y - bot.y
    );
    if (
      minDistToPlayers(agent.roamTarget.x, agent.roamTarget.y, afkHumans) <
        safeAfkDist ||
      distToRoam < 75 ||
      world.time >= agent.roamUntil
    ) {
      agent.roamTarget = pickNextRoamTarget(
        world,
        bot,
        null,
        personality,
        perception.allies
      );
      agent.roamUntil = world.time + 5 + rng() * 4;
    }
    return arrive(
      bot.x,
      bot.y,
      agent.roamTarget.x,
      agent.roamTarget.y,
      24,
      90
    );
  }

  if (world.time < agent.idlePauseUntil) {
    return { x: 0, y: 0 };
  }

  const distToRoam = Math.hypot(
    agent.roamTarget.x - bot.x,
    agent.roamTarget.y - bot.y
  );

  if (distToRoam < 75 && world.time >= agent.idleNextActionAt) {
    const pauseSec =
      randomRange(rng, profile.roamPauseMinSec, profile.roamPauseMaxSec) *
      personality.idleDwellScale;
    agent.idlePauseUntil = world.time + pauseSec;
    agent.roamTarget = pickNextRoamTarget(
      world,
      bot,
      anchorAlly,
      personality,
      perception.allies
    );
    agent.roamUntil = agent.idlePauseUntil + 4.5 + rng() * 4.5;
    agent.idleNextActionAt = agent.idlePauseUntil + 0.6;
    return { x: 0, y: 0 };
  }

  if (world.time >= agent.roamUntil || distToRoam < 75) {
    agent.roamTarget = pickNextRoamTarget(
      world,
      bot,
      anchorAlly,
      personality,
      perception.allies
    );
    agent.roamUntil = world.time + 4.5 + rng() * 4.5;
  }

  const arriveVec = arrive(
    bot.x,
    bot.y,
    agent.roamTarget.x,
    agent.roamTarget.y,
    28,
    130
  );
  const arriveMag = Math.hypot(arriveVec.x, arriveVec.y);
  if (arriveMag <= 1e-4) {
    return { x: 0, y: 0 };
  }

  const cruiseSpeed = clampValue(
    profile.roamSpeed * (0.85 + 0.15 * personality.idleSpeedScale),
    0.62,
    1.0
  );
  const dirX = arriveVec.x / arriveMag;
  const dirY = arriveVec.y / arriveMag;
  const weave =
    distToRoam > 130
      ? Math.sin(world.time * profile.roamWeaveFreq + personality.phaseOffset) *
        profile.roamWeaveAmp
      : 0;
  const steered = normalizeVec(
    dirX - dirY * weave,
    dirY + dirX * weave
  );
  const finalMag = arriveMag * cruiseSpeed;
  return {
    x: steered.x * finalMag,
    y: steered.y * finalMag,
  };
}

/**
 * Smoothly pans the bot's aim chevron during idle situations instead of holding a frozen or jittering angle.
 */
export function updateIdleAim(
  world: GameWorld,
  bot: ServerPlayer,
  agent: BotAgentState,
  perception: BotPerception,
  anchorAlly: ServerPlayer | null,
  desiredMove: Vec2,
  dt: number
): Vec2 {
  const profile = ROLE_IDLE_PROFILES[bot.role];
  const { personality } = agent;
  const rng = () => world.random();
  const moveMag = Math.hypot(desiredMove.x, desiredMove.y);
  const isMoving = moveMag > 0.16;

  if (isMoving && moveMag > 0.62 && !agent.inStationaryIdle) {
    const moveAngle = Math.atan2(desiredMove.y, desiredMove.x);
    if (Math.abs(normalizeAngle(agent.idleAimTargetAngle - moveAngle)) > 0.85) {
      agent.idleAimTargetAngle = normalizeAngle(
        moveAngle + randomRange(rng, -0.35, 0.35)
      );
    }
  }

  if (world.time >= agent.idleAimNextAt) {
    const interval =
      randomRange(rng, profile.scanIntervalMinSec, profile.scanIntervalMaxSec) /
      personality.scanRateScale;
    agent.idleAimNextAt = world.time + interval;

    if (isMoving) {
      const moveAngle = Math.atan2(desiredMove.y, desiredMove.x);
      if (
        anchorAlly &&
        bot.role === 'TANK' &&
        agent.inStationaryIdle &&
        rng() < 0.55
      ) {
        const outward = Math.atan2(bot.y - anchorAlly.y, bot.x - anchorAlly.x);
        agent.idleAimTargetAngle = normalizeAngle(
          outward + randomRange(rng, -0.7, 0.7)
        );
      } else if (
        anchorAlly &&
        bot.role === 'HEAL' &&
        rng() < profile.allyGlanceChance * 0.5
      ) {
        agent.idleAimTargetAngle = Math.atan2(
          anchorAlly.y - bot.y,
          anchorAlly.x - bot.x
        );
      } else {
        agent.idleAimTargetAngle = normalizeAngle(
          moveAngle + randomRange(rng, -0.45, 0.45)
        );
      }
    } else if (anchorAlly) {
      if (rng() < profile.allyGlanceChance) {
        const glanceTarget =
          perception.allies.length > 0 && rng() < 0.45
            ? perception.allies[
                Math.floor(rng() * Math.min(2, perception.allies.length))
              ].player
            : anchorAlly;
        agent.idleAimTargetAngle = normalizeAngle(
          Math.atan2(glanceTarget.y - bot.y, glanceTarget.x - bot.x) +
            randomRange(rng, -0.18, 0.18)
        );
      } else {
        const outward = Math.atan2(bot.y - anchorAlly.y, bot.x - anchorAlly.x);
        const sweep =
          bot.role === 'DD'
            ? randomRange(rng, -1.35, 1.35)
            : bot.role === 'TANK'
              ? randomRange(rng, -1.1, 1.1)
              : randomRange(rng, -0.95, 0.95);
        agent.idleAimTargetAngle = normalizeAngle(outward + sweep);
      }
    } else {
      agent.idleAimTargetAngle = normalizeAngle(
        agent.idleAimAngle + randomRange(rng, -1.45, 1.45)
      );
    }
  }

  agent.idleAimAngle = rotateAngleTowards(
    agent.idleAimAngle,
    agent.idleAimTargetAngle,
    profile.aimTurnSpeed * dt
  );

  return {
    x: Math.cos(agent.idleAimAngle),
    y: Math.sin(agent.idleAimAngle),
  };
}
