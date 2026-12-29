import { AOI_RADIUS } from '../../shared/config.js';
import type {
  MinimapEnemyEntry,
  MinimapMessage,
  MinimapPlayerEntry,
  SnapshotMessage,
} from '../../shared/protocol.js';
import type {
  ActiveStatusEffectNetState,
  EffectModifiers,
  EnemyNetState,
  LeaderboardEntry,
  MicroEventNetState,
  PlayerNetState,
  ProjectileNetState,
  StatusEffect,
  WorldBossState,
  WorldEvent,
  XpOrbNetState,
  ZoneNetState,
} from '../../shared/types.js';
import { getWorldBossState } from '../boss/state.js';
import type { ServerEnemy, ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import {
  getMicroEventNetState,
  isMicroEventDedicatedMinimapBeaconEnemy,
} from '../microEvents/index.js';
import { countSpentTalentPoints } from '../../shared/talents.js';
import { getEffectModifiers } from './effectSystem.js';
import { serializePlayerFlow } from './flowSystem.js';
import { getPlayerStats } from './statPipeline.js';

const worldBallisticVisibility = new WeakMap<
  GameWorld,
  Map<string, Set<string>>
>();

export interface TickSnapshotContext {
  readonly events: readonly WorldEvent[];
  readonly worldBoss: WorldBossState;
  readonly microEvent: MicroEventNetState | null;
  readonly otherPlayersCache: Map<string, PlayerNetState>;
  readonly enemiesCache: Map<string, EnemyNetState>;
  readonly zonesCache: Map<string, ZoneNetState>;
  readonly xpOrbsCache: Map<string, XpOrbNetState>;
}

function getKnownBallistics(world: GameWorld, receiverId: string): Set<string> {
  let byPlayer = worldBallisticVisibility.get(world);
  if (!byPlayer) {
    byPlayer = new Map();
    worldBallisticVisibility.set(world, byPlayer);
  }
  let known = byPlayer.get(receiverId);
  if (!known) {
    known = new Set();
    byPlayer.set(receiverId, known);
  }
  return known;
}

function pruneDisconnectedBallisticPlayers(world: GameWorld): void {
  const byPlayer = worldBallisticVisibility.get(world);
  if (!byPlayer) return;
  for (const playerId of byPlayer.keys()) {
    if (!world.players.has(playerId)) {
      byPlayer.delete(playerId);
    }
  }
}

function pruneReceiverBallisticVisibility(
  world: GameWorld,
  known: Set<string>
): void {
  for (const id of known) {
    if (!world.projectiles.has(id)) {
      known.delete(id);
    }
  }
}

/**
 * Builds shared per-tick snapshot state once before iterating human receivers,
 * eliminating redundant worldBoss/microEvent computation, O(H^2) ballistic pruning,
 * and repeated entity serialization across humans sharing an AOI.
 */
export function createTickSnapshotContext(
  world: GameWorld,
  events: readonly WorldEvent[] = world.events
): TickSnapshotContext {
  pruneDisconnectedBallisticPlayers(world);
  return {
    events,
    worldBoss: getWorldBossState(world),
    microEvent: getMicroEventNetState(world),
    otherPlayersCache: new Map(),
    enemiesCache: new Map(),
    zonesCache: new Map(),
    xpOrbsCache: new Map(),
  };
}

export function buildDamageLeaderboard(
  world: GameWorld,
  limit = 10
): LeaderboardEntry[] {
  const entries: LeaderboardEntry[] = [];
  for (const p of world.players.values()) {
    entries.push({
      id: p.id,
      name: p.name,
      role: p.role,
      damage: Math.round(p.sessionDamageDealt),
      isBot: p.isBot,
    });
  }
  entries.sort((a, b) => {
    if (b.damage !== a.damage) return b.damage - a.damage;
    const nameCmp = a.name.localeCompare(b.name);
    if (nameCmp !== 0) return nameCmp;
    return a.id.localeCompare(b.id);
  });
  return entries.slice(0, limit);
}

export function buildMinimapMessage(world: GameWorld): MinimapMessage {
  const players: MinimapPlayerEntry[] = [];
  for (const p of world.players.values()) {
    if (!p.dead) {
      players.push({
        id: p.id,
        x: Math.round(p.x),
        y: Math.round(p.y),
        role: p.role,
      });
    }
  }
  const largeEnemies: MinimapEnemyEntry[] = [];
  for (const e of world.enemies.values()) {
    if (
      !e.dead &&
      !isMicroEventDedicatedMinimapBeaconEnemy(world, e.id) &&
      (e.tier === 'LARGE' || e.tier === 'BOSS')
    ) {
      largeEnemies.push({
        id: e.id,
        x: Math.round(e.x),
        y: Math.round(e.y),
        tier: e.tier,
      });
    }
  }
  const microEventState = getMicroEventNetState(world);
  const microEvent =
    microEventState && microEventState.phase === 'ACTIVE'
      ? {
          id: microEventState.id,
          kind: microEventState.kind,
          phase: microEventState.phase,
          x: Math.round(microEventState.x),
          y: Math.round(microEventState.y),
          radius: Math.round(microEventState.radius),
        }
      : null;

  return {
    type: 'minimap',
    players,
    largeEnemies,
    microEvent,
    leaderboard: buildDamageLeaderboard(world, 10),
  };
}

export function buildSnapshotForPlayer(
  world: GameWorld,
  receiver: ServerPlayer,
  events: readonly WorldEvent[] = world.events,
  sharedCtx?: TickSnapshotContext
): SnapshotMessage {
  const ctx = sharedCtx ?? createTickSnapshotContext(world, events);
  const activeEvents = sharedCtx ? sharedCtx.events : events;
  const aoiSq = AOI_RADIUS * AOI_RADIUS;
  const rx = receiver.x;
  const ry = receiver.y;

  const serializedPlayers: PlayerNetState[] = [];
  world.playerSpatialHash.forEachInRadius(rx, ry, AOI_RADIUS, (p) => {
    if (p.id === receiver.id) return;
    let net = ctx.otherPlayersCache.get(p.id);
    if (!net) {
      net = serializePlayer(world, p, false);
      ctx.otherPlayersCache.set(p.id, net);
    }
    serializedPlayers.push(net);
  });

  const serializedEnemies: EnemyNetState[] = [];
  world.enemySpatialHash.forEachInRadius(rx, ry, AOI_RADIUS, (e) => {
    if (e.dead) return;
    let net = ctx.enemiesCache.get(e.id);
    if (!net) {
      net = serializeEnemy(world, e);
      ctx.enemiesCache.set(e.id, net);
    }
    serializedEnemies.push(net);
  });

  const knownBallistics = getKnownBallistics(world, receiver.id);
  const relevantEvents: WorldEvent[] = [];
  for (let i = 0; i < activeEvents.length; i++) {
    const ev = activeEvents[i];
    const dx = ev.x - rx;
    const dy = ev.y - ry;
    const maxRange =
      ev.type === 'zone_detonate' ? AOI_RADIUS + ev.radius : AOI_RADIUS;
    if (
      dx * dx + dy * dy <= maxRange * maxRange ||
      ev.type === 'projectile_destroy' ||
      ev.type === 'micro_event'
    ) {
      relevantEvents.push(ev);
      if (ev.type === 'projectile_spawn') {
        knownBallistics.add(ev.id);
      } else if (ev.type === 'projectile_destroy') {
        knownBallistics.delete(ev.id);
      }
    }
  }

  // Projectiles in snapshot: only non-ballistic OR ballistic entering receiver's AOI for the first time
  const serializedProjectiles: ProjectileNetState[] = [];
  for (const proj of world.projectiles.values()) {
    const dx = proj.x - rx;
    const dy = proj.y - ry;
    if (dx * dx + dy * dy > aoiSq) continue;

    if (!proj.isBallistic || !knownBallistics.has(proj.id)) {
      if (proj.isBallistic) {
        knownBallistics.add(proj.id);
      }
      serializedProjectiles.push({
        id: proj.id,
        ownerId: proj.ownerId,
        role: proj.role,
        kind: proj.kind,
        x: proj.x,
        y: proj.y,
        vx: proj.vx,
        vy: proj.vy,
        radius: proj.radius,
        ttl: Math.max(0, proj.expiresAt - world.time),
        isBallistic: proj.isBallistic,
      });
    }
  }

  pruneReceiverBallisticVisibility(world, knownBallistics);

  const serializedZones: ZoneNetState[] = [];
  for (const z of world.zones.values()) {
    const dx = z.x - rx;
    const dy = z.y - ry;
    const maxDist = AOI_RADIUS + z.radius;
    if (dx * dx + dy * dy <= maxDist * maxDist) {
      let net = ctx.zonesCache.get(z.id);
      if (!net) {
        net = {
          id: z.id,
          ownerId: z.ownerId,
          kind: z.kind,
          ...(z.variant ? { variant: z.variant } : {}),
          x: z.x,
          y: z.y,
          radius: z.radius,
          ...(z.innerRadius !== undefined ? { innerRadius: z.innerRadius } : {}),
          ...(z.halfWidth !== undefined ? { halfWidth: z.halfWidth } : {}),
          ...(z.active !== undefined ? { active: z.active } : {}),
          remaining: Math.max(0, z.expiresAt - world.time),
          duration: z.duration,
          dirX: z.dirX,
          dirY: z.dirY,
          angleRad: z.angleRad,
        };
        ctx.zonesCache.set(z.id, net);
      }
      serializedZones.push(net);
    }
  }

  const serializedXpOrbs: XpOrbNetState[] = [];
  for (const orb of world.xpOrbs.values()) {
    const dx = orb.x - rx;
    const dy = orb.y - ry;
    const maxDist = AOI_RADIUS + orb.radius;
    if (dx * dx + dy * dy <= maxDist * maxDist) {
      let net = ctx.xpOrbsCache.get(orb.id);
      if (!net) {
        net = {
          id: orb.id,
          x: Math.round(orb.x * 10) / 10,
          y: Math.round(orb.y * 10) / 10,
          value: orb.value,
          radius: orb.radius,
          droppedByPlayerId: orb.droppedByPlayerId,
          protectedUntil:
            orb.protectedUntil !== undefined
              ? Math.max(0, orb.protectedUntil - world.time)
              : undefined,
        };
        ctx.xpOrbsCache.set(orb.id, net);
      }
      serializedXpOrbs.push(net);
    }
  }

  return {
    type: 'snapshot',
    tick: world.tick,
    serverTime: world.time,
    ackSeq: receiver.lastAckSeq,
    self: serializePlayer(world, receiver, true),
    players: serializedPlayers,
    enemies: serializedEnemies,
    projectiles: serializedProjectiles,
    zones: serializedZones,
    xpOrbs: serializedXpOrbs,
    events: relevantEvents,
    worldBoss: ctx.worldBoss,
    microEvent: ctx.microEvent,
  };
}

export function serializePlayer(
  world: GameWorld,
  player: ServerPlayer,
  isSelf = true
): PlayerNetState {
  const mods: EffectModifiers = getEffectModifiers(player);
  return {
    id: player.id,
    name: player.name,
    role: player.role,
    x: player.x,
    y: player.y,
    vx: player.vx,
    vy: player.vy,
    aimX: player.aimX,
    aimY: player.aimY,
    hp: player.hp,
    maxHp: player.maxHp,
    shield: mods.shieldAmount,
    radius: player.radius,
    speed: player.speed,
    dashVx: player.dashVx,
    dashVy: player.dashVy,
    dashUntil: player.dashUntil,
    cd1Remaining: Math.max(0, player.cd1Until - world.time),
    cd1Total: player.cd1Total,
    cd2Remaining: Math.max(0, player.cd2Until - world.time),
    cd2Total: player.cd2Total,
    ...(isSelf ? { cooldownMul: getPlayerStats(player).cooldownMul } : {}),
    effects: serializeEffects(player.effects, world.time),
    isBot: player.isBot,
    dead: player.dead,
    respawnRemaining: player.dead
      ? Math.max(0, player.respawnAt - world.time)
      : 0,
    level: player.level,
    xp: player.xp,
    xpToNext: player.xpToNext,
    crowns: player.crowns,
    bossContribution: Math.round(player.bossContribution * 10) / 10,
    sessionDamageDealt: Math.round(player.sessionDamageDealt),
    sessionBossTokensEarned: player.sessionBossTokensEarned,
    sessionSeasonXpEarned: player.sessionSeasonXpEarned,
    ...(isSelf
      ? {
          sessionGlobalXpEarned: player.sessionGlobalXpEarned ?? 0,
          activeTalentCount: countSpentTalentPoints(player.talentRanks),
        }
      : {}),
    championStacks: player.championStacks,
    activePerks: { ...player.activePerks },
    perkHistory: [...player.perkHistory],
    pendingDrafts:
      isSelf && player.pendingDrafts.length > 0
        ? [player.pendingDrafts[0].choices]
        : [],
    pendingDraftCount: isSelf ? player.pendingDrafts.length : 0,
    pendingDraftEpic:
      isSelf && player.pendingDrafts.length > 0
        ? player.pendingDrafts[0].isEpic
        : false,
    tetherTargetId: player.tetherTargetId,
    equippedSkin: player.equippedSkin,
    equippedTrail: player.equippedTrail,
    activeRunBoosts: [...(player.activeRunBoosts ?? [])],
    flow: serializePlayerFlow(player, world.time),
  };
}

export function serializeEnemy(world: GameWorld, enemy: ServerEnemy): EnemyNetState {
  let tauntedUntil = 0;
  for (const eff of enemy.effects) {
    if (eff.type === 'TAUNT' && eff.expiresAt > tauntedUntil) {
      tauntedUntil = eff.expiresAt;
    }
  }
  const castProgress =
    enemy.castUntil > world.time && enemy.castDuration > 0
      ? Math.max(
          0,
          Math.min(1, 1 - (enemy.castUntil - world.time) / enemy.castDuration)
        )
      : 0;
  return {
    id: enemy.id,
    tier: enemy.tier,
    archetypeId: enemy.archetypeId,
    name: enemy.name,
    x: enemy.x,
    y: enemy.y,
    vx: enemy.vx,
    vy: enemy.vy,
    hp: enemy.hp,
    maxHp: enemy.maxHp,
    radius: enemy.radius,
    targetPlayerId: enemy.targetPlayerId,
    tauntedUntil,
    castProgress,
    effects: serializeEffects(enemy.effects, world.time),
  };
}

function serializeEffects(
  effects: StatusEffect[],
  time: number
): ActiveStatusEffectNetState[] {
  const out: ActiveStatusEffectNetState[] = [];
  for (const eff of effects) {
    const remaining = eff.expiresAt - time;
    if (remaining > 0) {
      out.push({
        type: eff.type,
        stacks: eff.stacks,
        remaining,
        magnitude: eff.magnitude,
      });
    }
  }
  return out;
}
