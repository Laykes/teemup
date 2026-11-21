import type { Role } from '../../../shared/types.js';
import type { ServerPlayer } from '../../entities.js';
import type { GameWorld } from '../../gameWorld.js';
import type { BotBuddyLink } from '../buddyMatcher.js';
import type { BotPerception } from '../perception.js';
import type { BotAgentState } from '../state.js';
import { arrive, type Vec2 } from '../steering.js';
import {
  clampIdleTarget,
  clampValue,
  findHealGroupCenter,
  normalizeAngle,
  randomRange,
  ROLE_IDLE_PROFILES,
  type RoleIdleProfile,
  rotateAngleTowards,
  STYLE_PAUSE_MUL,
  STYLE_SPEED_MUL,
} from './idleProfiles.js';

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

    const midRadius = (profile.idleMinDist + profile.idleMaxDist) * 0.5;
    const radius = clampValue(
      midRadius * personality.followDistScale +
        Math.sin(world.time * 0.85 + personality.phaseOffset) * 16,
      100,
      265
    );
    const orbitGoal = clampIdleTarget(
      world,
      center.x + Math.cos(agent.idleOrbitAngle) * radius,
      center.y + Math.sin(agent.idleOrbitAngle) * radius,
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
