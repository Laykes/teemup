import {
  BOSS_CRATER_RADIUS,
  BOT_CONFIG,
  MIDDLE_RING_RADIUS,
  OUTER_RING_RADIUS,
} from '../../shared/config.js';
import { clampToArena } from '../../shared/sim/movement.js';
import type { Role } from '../../shared/types.js';
import type { ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import { isPlayerAfk } from '../playerLifecycle.js';
import type { PerceivedAlly } from './perception.js';
import type { BotPersonality } from './state.js';
import type { Vec2 } from './steering.js';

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
  allies?: readonly PerceivedAlly[],
  precomputedAfkHumans?: readonly ServerPlayer[]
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

  const afkHumans = precomputedAfkHumans ?? collectAfkHumans(world);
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
  let bestTarget: Vec2 = {
    x: Math.cos(currentAngle + 1.0) * minR,
    y: Math.sin(currentAngle + 1.0) * minR,
  };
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
    const score =
      Math.min(afkDist, safeAfkDist + 300) + craterPenalty + world.random() * 40;
    if (score > bestScore) {
      bestScore = score;
      bestTarget = { x: cx, y: cy };
    }
  }

  return bestTarget;
}
