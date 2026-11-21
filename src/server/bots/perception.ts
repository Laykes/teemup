import { AOI_RADIUS, BOT_CONFIG } from '../../shared/config.js';
import type {
  ServerEnemy,
  ServerPlayer,
  ServerZone,
} from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import { isPlayerAfk } from '../playerLifecycle.js';
import {
  canPlayerCollectOrb,
  type ServerXpOrb,
} from '../systems/xpSystem.js';

export interface PerceivedEnemy {
  enemy: ServerEnemy;
  dist: number;
}

export interface PerceivedAlly {
  player: ServerPlayer;
  dist: number;
  hpRatio: number;
  isAfk: boolean;
}

export interface PerceivedHazard {
  zone: ServerZone;
  dist: number;
  inside: boolean;
}

export interface PerceivedOrb {
  orb: ServerXpOrb;
  dist: number;
}

export interface BotPerception {
  self: ServerPlayer;
  selfHpRatio: number;
  enemies: PerceivedEnemy[];
  allies: PerceivedAlly[];
  hazards: PerceivedHazard[];
  orbs: PerceivedOrb[];
  nearestEnemy: PerceivedEnemy | null;
  nearestHazardInside: PerceivedHazard | null;
  lowestHpAlly: PerceivedAlly | null;
  nearestOrb: PerceivedOrb | null;
  nearestAfkHuman: PerceivedAlly | null;
}

export function isLeavingAfkBuddy(params: {
  hasActiveHumanAnchor: boolean;
  inBossFight: boolean;
  nearestAfkHuman: PerceivedAlly | null;
}): boolean {
  return (
    !params.hasActiveHumanAnchor &&
    !params.inBossFight &&
    params.nearestAfkHuman !== null &&
    params.nearestAfkHuman.dist <= BOT_CONFIG.afkLeaveRadius
  );
}

export function buildBotPerception(
  world: GameWorld,
  bot: ServerPlayer,
  reactionDelaySec = 0,
  safetyMargin = 36
): BotPerception {
  const selfHpRatio = bot.maxHp > 0 ? bot.hp / bot.maxHp : 0;

  const rawEnemies = world.enemySpatialHash.queryRadius(
    bot.x,
    bot.y,
    AOI_RADIUS
  );
  const enemies: PerceivedEnemy[] = [];
  for (const enemy of rawEnemies) {
    if (enemy.dead || enemy.hp <= 0) continue;
    const dist = Math.hypot(enemy.x - bot.x, enemy.y - bot.y);
    enemies.push({ enemy, dist });
  }
  enemies.sort((a, b) => a.dist - b.dist);

  const rawAllies = world.playerSpatialHash.queryRadius(
    bot.x,
    bot.y,
    AOI_RADIUS
  );
  const allies: PerceivedAlly[] = [];
  let lowestHpAlly: PerceivedAlly | null = null;
  for (const player of rawAllies) {
    if (player.id === bot.id || player.dead || player.hp <= 0) continue;
    const dist = Math.hypot(player.x - bot.x, player.y - bot.y);
    const hpRatio = player.maxHp > 0 ? player.hp / player.maxHp : 1;
    const isAfk = isPlayerAfk(player, world.time);
    const entry: PerceivedAlly = { player, dist, hpRatio, isAfk };
    allies.push(entry);
    if (!isAfk && (!lowestHpAlly || hpRatio < lowestHpAlly.hpRatio)) {
      lowestHpAlly = entry;
    }
  }
  allies.sort((a, b) => a.dist - b.dist);

  let nearestAfkHuman: PerceivedAlly | null = null;
  const afkRadius = Math.max(AOI_RADIUS, BOT_CONFIG.afkLeaveRadius);
  for (const player of world.players.values()) {
    if (player.id === bot.id || player.isBot || player.dead || player.hp <= 0) {
      continue;
    }
    if (!isPlayerAfk(player, world.time)) continue;
    const dist = Math.hypot(player.x - bot.x, player.y - bot.y);
    if (dist <= afkRadius && (!nearestAfkHuman || dist < nearestAfkHuman.dist)) {
      const hpRatio = player.maxHp > 0 ? player.hp / player.maxHp : 1;
      nearestAfkHuman = { player, dist, hpRatio, isAfk: true };
    }
  }

  const hazards: PerceivedHazard[] = [];
  let nearestHazardInside: PerceivedHazard | null = null;
  for (const zone of world.zones.values()) {
    if (zone.kind !== 'HAZARD_ZONE' || zone.triggered) continue;
    if (zone.expiresAt <= world.time) continue;

    // Respect human-like reaction delay after zone telegraph creation
    const age = world.time - zone.createdAt;
    if (reactionDelaySec > 0 && age < reactionDelaySec) {
      continue;
    }

    const dist = Math.hypot(zone.x - bot.x, zone.y - bot.y);
    if (dist > AOI_RADIUS + zone.radius) continue;

    const effectiveRadius = zone.radius + bot.radius + safetyMargin;
    const inside = dist <= effectiveRadius;
    const entry: PerceivedHazard = { zone, dist, inside };
    hazards.push(entry);

    if (inside && (!nearestHazardInside || dist < nearestHazardInside.dist)) {
      nearestHazardInside = entry;
    }
  }
  hazards.sort((a, b) => a.dist - b.dist);

  const orbs: PerceivedOrb[] = [];
  const aoiSq = AOI_RADIUS * AOI_RADIUS;
  for (const orb of world.xpOrbs.values()) {
    if (!canPlayerCollectOrb(bot, orb, world.time)) continue;
    const dx = orb.x - bot.x;
    const dy = orb.y - bot.y;
    const distSq = dx * dx + dy * dy;
    if (distSq > aoiSq) continue;
    orbs.push({ orb, dist: Math.sqrt(distSq) });
  }
  orbs.sort((a, b) => a.dist - b.dist);

  return {
    self: bot,
    selfHpRatio,
    enemies,
    allies,
    hazards,
    orbs,
    nearestEnemy: enemies.length > 0 ? enemies[0] : null,
    nearestHazardInside,
    lowestHpAlly,
    nearestOrb: orbs.length > 0 ? orbs[0] : null,
    nearestAfkHuman,
  };
}
