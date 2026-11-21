import { BOT_CONFIG } from '../../../shared/config.js';
import type { ServerPlayer } from '../../entities.js';
import type { GameWorld } from '../../gameWorld.js';
import { isPlayerAfk } from '../../playerLifecycle.js';
import { isLeavingAfkBuddy, type BotPerception } from '../perception.js';
import {
  collectAfkHumans,
  minDistToPlayers,
  pickNextRoamTarget,
} from '../roaming.js';
import type { BotAgentState } from '../state.js';
import { arrive, normalizeVec, type Vec2 } from '../steering.js';
import {
  clampValue,
  normalizeAngle,
  randomRange,
  ROLE_IDLE_PROFILES,
  rotateAngleTowards,
} from './idleProfiles.js';

/**
 * Computes individualized arena roaming movement with waypoint pauses, cruise speed variation, and subtle weave.
 */
export function computeRoamMove(
  world: GameWorld,
  bot: ServerPlayer,
  agent: BotAgentState,
  perception: BotPerception,
  anchorAlly: ServerPlayer | null,
  precomputedAfkHumans?: readonly ServerPlayer[]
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
    const afkHumans = precomputedAfkHumans ?? collectAfkHumans(world);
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
        perception.allies,
        afkHumans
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
      perception.allies,
      precomputedAfkHumans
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
      perception.allies,
      precomputedAfkHumans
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
  const steered = normalizeVec(dirX - dirY * weave, dirY + dirX * weave);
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
