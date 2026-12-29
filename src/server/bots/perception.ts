import {
  AOI_RADIUS,
  BOSS_CRATER_RADIUS,
  BOT_CONFIG,
} from '../../shared/config.js';
import {
  isPointInZone,
  isShapedHazardVariant,
} from '../../shared/sim/zoneGeometry.js';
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
  bossObjectiveZone: ServerZone | null;
}

export interface BotPerceptionTickContext {
  readonly activeHazards: readonly ServerZone[];
  readonly activeBossObjectiveZones: readonly ServerZone[];
  readonly afkHumans: readonly ServerPlayer[];
}

export function createBotPerceptionTickContext(
  world: GameWorld
): BotPerceptionTickContext {
  const activeHazards: ServerZone[] = [];
  const activeBossObjectiveZones: ServerZone[] = [];
  for (const zone of world.zones.values()) {
    if (zone.triggered || zone.expiresAt <= world.time) continue;
    if (zone.kind === 'HAZARD_ZONE') {
      if (zone.variant === 'BOSS_LABYRINTH_PULSE') continue;
      activeHazards.push(zone);
    } else if (
      zone.kind === 'BOSS_SAFE_ZONE' ||
      zone.kind === 'BOSS_SOAK_ZONE'
    ) {
      activeBossObjectiveZones.push(zone);
    }
  }

  const afkHumans: ServerPlayer[] = [];
  for (const player of world.players.values()) {
    if (
      !player.isBot &&
      !player.dead &&
      player.hp > 0 &&
      isPlayerAfk(player, world.time)
    ) {
      afkHumans.push(player);
    }
  }

  return { activeHazards, activeBossObjectiveZones, afkHumans };
}

function findBossObjectiveZone(
  bot: ServerPlayer,
  objectives: Iterable<ServerZone>
): ServerZone | null {
  const maxDistFromCenter = BOSS_CRATER_RADIUS + 200;
  if (Math.hypot(bot.x, bot.y) > maxDistFromCenter) return null;

  let bestSafe: ServerZone | null = null;
  let bestSafeDist = Infinity;
  let bestSoak: ServerZone | null = null;
  let bestSoakDist = Infinity;

  for (const zone of objectives) {
    if (zone.triggered) continue;
    if (zone.kind === 'BOSS_SAFE_ZONE') {
      const d = Math.hypot(zone.x - bot.x, zone.y - bot.y);
      if (d < bestSafeDist) {
        bestSafeDist = d;
        bestSafe = zone;
      }
    } else if (zone.kind === 'BOSS_SOAK_ZONE') {
      const d = Math.hypot(zone.x - bot.x, zone.y - bot.y);
      if (d < bestSoakDist) {
        bestSoakDist = d;
        bestSoak = zone;
      }
    }
  }

  return bestSafe ?? bestSoak;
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

function collectPerceivedHazards(
  worldTime: number,
  bot: ServerPlayer,
  sourceHazards: Iterable<ServerZone>,
  reactionDelaySec: number,
  safetyMargin: number,
  out: PerceivedHazard[]
): PerceivedHazard | null {
  out.length = 0;
  let nearestHazardInside: PerceivedHazard | null = null;

  for (const zone of sourceHazards) {
    if (zone.kind !== 'HAZARD_ZONE' || zone.triggered) continue;
    if (zone.variant === 'BOSS_LABYRINTH_PULSE') continue;
    if (zone.expiresAt <= worldTime) continue;

    // Respect human-like reaction delay after zone telegraph creation
    const age = worldTime - zone.createdAt;
    if (reactionDelaySec > 0 && age < reactionDelaySec) {
      continue;
    }

    const dist = Math.hypot(zone.x - bot.x, zone.y - bot.y);
    if (dist > AOI_RADIUS + zone.radius) continue;

    const inside = isShapedHazardVariant(zone.variant)
      ? isPointInZone(bot.x, bot.y, zone, bot.radius + safetyMargin * 0.45)
      : dist <= zone.radius + bot.radius + safetyMargin;
    const entry: PerceivedHazard = { zone, dist, inside };
    out.push(entry);

    if (inside && (!nearestHazardInside || dist < nearestHazardInside.dist)) {
      nearestHazardInside = entry;
    }
  }

  if (out.length > 1) {
    out.sort((a, b) => a.dist - b.dist);
  }

  return nearestHazardInside;
}

function findNearestAfkHuman(
  bot: ServerPlayer,
  afkHumans: readonly ServerPlayer[]
): PerceivedAlly | null {
  if (afkHumans.length === 0) return null;
  let nearestAfkHuman: PerceivedAlly | null = null;
  const afkRadius = Math.max(AOI_RADIUS, BOT_CONFIG.afkLeaveRadius);
  for (let i = 0; i < afkHumans.length; i++) {
    const player = afkHumans[i];
    if (player.id === bot.id || player.dead || player.hp <= 0) continue;
    const dist = Math.hypot(player.x - bot.x, player.y - bot.y);
    if (dist <= afkRadius && (!nearestAfkHuman || dist < nearestAfkHuman.dist)) {
      const hpRatio = player.maxHp > 0 ? player.hp / player.maxHp : 1;
      nearestAfkHuman = { player, dist, hpRatio, isAfk: true };
    }
  }
  return nearestAfkHuman;
}

export function buildBotPerception(
  world: GameWorld,
  bot: ServerPlayer,
  reactionDelaySec = 0,
  safetyMargin = 36,
  tickCtx?: BotPerceptionTickContext
): BotPerception {
  const selfHpRatio = bot.maxHp > 0 ? bot.hp / bot.maxHp : 0;

  const enemies: PerceivedEnemy[] = [];
  world.enemySpatialHash.forEachInRadius(bot.x, bot.y, AOI_RADIUS, (enemy) => {
    if (enemy.dead || enemy.hp <= 0) return;
    const dist = Math.hypot(enemy.x - bot.x, enemy.y - bot.y);
    enemies.push({ enemy, dist });
  });
  if (enemies.length > 1) {
    enemies.sort((a, b) => a.dist - b.dist);
  }

  const allies: PerceivedAlly[] = [];
  let lowestHpAlly: PerceivedAlly | null = null;
  world.playerSpatialHash.forEachInRadius(bot.x, bot.y, AOI_RADIUS, (player) => {
    if (player.id === bot.id || player.dead || player.hp <= 0) return;
    const dist = Math.hypot(player.x - bot.x, player.y - bot.y);
    const hpRatio = player.maxHp > 0 ? player.hp / player.maxHp : 1;
    const isAfk = isPlayerAfk(player, world.time);
    const entry: PerceivedAlly = { player, dist, hpRatio, isAfk };
    allies.push(entry);
    if (!isAfk && (!lowestHpAlly || hpRatio < lowestHpAlly.hpRatio)) {
      lowestHpAlly = entry;
    }
  });
  if (allies.length > 1) {
    allies.sort((a, b) => a.dist - b.dist);
  }

  let nearestAfkHuman: PerceivedAlly | null = null;
  if (tickCtx) {
    nearestAfkHuman = findNearestAfkHuman(bot, tickCtx.afkHumans);
  } else {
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
  }

  const hazards: PerceivedHazard[] = [];
  const nearestHazardInside = collectPerceivedHazards(
    world.time,
    bot,
    tickCtx ? tickCtx.activeHazards : world.zones.values(),
    reactionDelaySec,
    safetyMargin,
    hazards
  );

  const orbs: PerceivedOrb[] = [];
  if (world.xpOrbs.size > 0) {
    const aoiSq = AOI_RADIUS * AOI_RADIUS;
    for (const orb of world.xpOrbs.values()) {
      if (!canPlayerCollectOrb(bot, orb, world.time)) continue;
      const dx = orb.x - bot.x;
      const dy = orb.y - bot.y;
      const distSq = dx * dx + dy * dy;
      if (distSq > aoiSq) continue;
      orbs.push({ orb, dist: Math.sqrt(distSq) });
    }
    if (orbs.length > 1) {
      orbs.sort((a, b) => a.dist - b.dist);
    }
  }

  const bossObjectiveZone = findBossObjectiveZone(
    bot,
    tickCtx ? tickCtx.activeBossObjectiveZones : world.zones.values()
  );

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
    bossObjectiveZone,
  };
}

/**
 * Lightweight between-decision perception update:
 * - Always refreshes immediate hazard zones & AFK human proximity so dodging stays tick-accurate.
 * - Updates distances/vitality on already-tracked AOI entities without running SpatialHash queries or sorts.
 */
export function refreshBotImmediatePerception(
  world: GameWorld,
  bot: ServerPlayer,
  cached: BotPerception,
  reactionDelaySec: number,
  safetyMargin: number,
  tickCtx: BotPerceptionTickContext
): BotPerception {
  cached.self = bot;
  cached.selfHpRatio = bot.maxHp > 0 ? bot.hp / bot.maxHp : 0;

  cached.nearestHazardInside = collectPerceivedHazards(
    world.time,
    bot,
    tickCtx.activeHazards,
    reactionDelaySec,
    safetyMargin,
    cached.hazards
  );

  cached.bossObjectiveZone =
    tickCtx.activeBossObjectiveZones.length > 0
      ? findBossObjectiveZone(bot, tickCtx.activeBossObjectiveZones)
      : null;

  cached.nearestAfkHuman = findNearestAfkHuman(bot, tickCtx.afkHumans);

  // Compact living enemies & track nearest
  let enemyWrite = 0;
  let nearestEnemy: PerceivedEnemy | null = null;
  for (let i = 0; i < cached.enemies.length; i++) {
    const entry = cached.enemies[i];
    const e = entry.enemy;
    if (e.dead || e.hp <= 0 || !world.enemies.has(e.id)) continue;
    entry.dist = Math.hypot(e.x - bot.x, e.y - bot.y);
    cached.enemies[enemyWrite++] = entry;
    if (!nearestEnemy || entry.dist < nearestEnemy.dist) {
      nearestEnemy = entry;
    }
  }
  cached.enemies.length = enemyWrite;
  cached.nearestEnemy = nearestEnemy;

  // Compact living allies & refresh hpRatio/dist
  let allyWrite = 0;
  let lowestHpAlly: PerceivedAlly | null = null;
  for (let i = 0; i < cached.allies.length; i++) {
    const entry = cached.allies[i];
    const p = entry.player;
    if (p.dead || p.hp <= 0 || !world.players.has(p.id)) continue;
    entry.dist = Math.hypot(p.x - bot.x, p.y - bot.y);
    entry.hpRatio = p.maxHp > 0 ? p.hp / p.maxHp : 1;
    entry.isAfk = isPlayerAfk(p, world.time);
    cached.allies[allyWrite++] = entry;
    if (!entry.isAfk && (!lowestHpAlly || entry.hpRatio < lowestHpAlly.hpRatio)) {
      lowestHpAlly = entry;
    }
  }
  cached.allies.length = allyWrite;
  cached.lowestHpAlly = lowestHpAlly;

  // Compact existing collectible orbs
  let orbWrite = 0;
  let nearestOrb: PerceivedOrb | null = null;
  for (let i = 0; i < cached.orbs.length; i++) {
    const entry = cached.orbs[i];
    if (
      !world.xpOrbs.has(entry.orb.id) ||
      !canPlayerCollectOrb(bot, entry.orb, world.time)
    ) {
      continue;
    }
    entry.dist = Math.hypot(entry.orb.x - bot.x, entry.orb.y - bot.y);
    cached.orbs[orbWrite++] = entry;
    if (!nearestOrb || entry.dist < nearestOrb.dist) {
      nearestOrb = entry;
    }
  }
  cached.orbs.length = orbWrite;
  cached.nearestOrb = nearestOrb;

  return cached;
}
