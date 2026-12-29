import {
  BOSS_CONFIG,
  ENEMY_ARCHETYPES,
  MAX_INPUTS_PER_SECOND,
  MIN_ARENA_POPULATION,
  MINIMAP_BROADCAST_INTERVAL_TICKS,
  PERK_CONFIG,
  PLAYER_SPAWN_JITTER,
  PLAYER_SPAWN_RADIUS,
  SPATIAL_CELL_SIZE,
  SWARMER_CONFIG,
  TICK_DT,
  XP_CONFIG,
} from '../shared/config.js';
import { validatePlayerInput } from '../shared/protocol.js';
import type {
  MinimapMessage,
  SnapshotMessage,
} from '../shared/protocol.js';
import type {
  MicroEventNetState,
  Role,
  WorldBossState,
  WorldEvent,
} from '../shared/types.js';
import { selectInitialBossDefinition } from './boss/bosses/index.js';
import { createBossCombatHook } from './boss/combatHook.js';
import { updateRunState } from './boss/runState.js';
import { createBossRuntimeState, getWorldBossState } from './boss/state.js';
import type {
  OnRewardPlayersBatchCallback,
  ServerBossRuntimeState,
} from './boss/types.js';
import {
  type BotSystemState,
  createBotSystemState,
} from './bots/state.js';
import { updateBotSystem } from './bots/update.js';
import type {
  GameWorldOptions,
  ServerEnemy,
  ServerPlayer,
  ServerProjectile,
  ServerZone,
  SpawnProjectileParams,
  SpawnZoneParams,
} from './entities.js';
import { createPlayer, killPlayer, respawnPlayer } from './playerLifecycle.js';
import { SpatialHash } from './spatial/spatialHash.js';
import {
  enforceZoneOwnerCap,
  updateAbilitySystem,
  ZONE_BEHAVIORS,
} from './systems/abilitySystem.js';
import {
  CombatPipeline,
  type CombatEntity,
  type CombatWorld,
} from './systems/combat.js';
import { tickWorldEffects } from './systems/effectSystem.js';
import { updateEnemySystem } from './systems/enemySystem.js';
import { createFlowCombatHook, updateFlowSystem } from './systems/flowSystem.js';
import {
  createMicroEventCombatHook,
  createMicroEventState,
  getMicroEventNetState,
  microEventRequiresPostTickSpatialRebuild,
  type ServerMicroEventState,
  updateMicroEventSystem,
} from './microEvents/index.js';
import { updateMovementSystem } from './systems/movementSystem.js';
import { choosePerk, createPerkCombatHook, updatePassivePerks } from './systems/perkSystem.js';
import {
  buildMinimapMessage,
  buildSnapshotForPlayer,
  createTickSnapshotContext,
  type TickSnapshotContext,
} from './systems/snapshotBuilder.js';
import { GLOBAL_XP_CONFIG } from '../shared/talents.js';
import { clearPlayerThreat, createThreatCombatHook } from './systems/threatSystem.js';
import {
  createTalentCombatHook,
  updatePassiveTalents,
} from './systems/talentSystem.js';
import {
  createXpCombatHook,
  type ServerXpOrb,
  updateXpSystem,
} from './systems/xpSystem.js';

export class GameWorld implements CombatWorld {
  public readonly roomId: string;
  public tick = 0;
  public time = 0;
  public targetSwarmerCount: number;
  public minArenaPopulation: number;
  public readonly targetArchetypeCounts = new Map<string, number>();

  public readonly players = new Map<string, ServerPlayer>();
  public readonly enemies = new Map<string, ServerEnemy>();
  public readonly projectiles = new Map<string, ServerProjectile>();
  public readonly zones = new Map<string, ServerZone>();
  public readonly xpOrbs = new Map<string, ServerXpOrb>();
  public events: WorldEvent[] = [];
  public lastTickEvents: WorldEvent[] = [];

  public readonly botSystemState: BotSystemState = createBotSystemState();
  public readonly combat = new CombatPipeline();
  public lastBotStepMs = 0;
  public lastTickDurationMs = 0;

  public readonly playerSpatialHash = new SpatialHash<ServerPlayer>(
    SPATIAL_CELL_SIZE
  );
  public readonly enemySpatialHash = new SpatialHash<ServerEnemy>(
    SPATIAL_CELL_SIZE
  );

  public readonly bossConfig: typeof BOSS_CONFIG;
  public readonly bossState: ServerBossRuntimeState;
  public readonly microEventState: ServerMicroEventState;
  public runGeneration = 0;
  public onRewardPlayersBatch?: OnRewardPlayersBatchCallback;
  public onPlayerRunReset?: (player: ServerPlayer) => void;
  public onFlushGlobalXp?: (deltas: Array<{ userId: string; globalXp: number }>) => void;
  private nextGlobalXpFlushAt: number = GLOBAL_XP_CONFIG.flushIntervalSec;

  public get worldBoss(): WorldBossState {
    return getWorldBossState(this);
  }

  public get microEvent(): MicroEventNetState | null {
    return getMicroEventNetState(this);
  }

  private nextEntitySeq = 1;
  private readonly rng: () => number;
  private readonly onSnapshot?: (
    playerId: string,
    snapshot: SnapshotMessage
  ) => void;
  private readonly onMinimap?: (
    playerId: string,
    minimap: MinimapMessage
  ) => void;

  constructor(options: GameWorldOptions = {}) {
    this.combat.registerHook('threatSystem', createThreatCombatHook());
    this.combat.registerHook('xpSystem', createXpCombatHook());
    this.combat.registerHook('perkSystem', createPerkCombatHook());
    this.combat.registerHook('talentSystem', createTalentCombatHook(() => this.random()));
    this.combat.registerHook('bossSystem', createBossCombatHook(this));
    this.combat.registerHook('flowSystem', createFlowCombatHook());
    this.combat.registerHook('microEventSystem', createMicroEventCombatHook(this));

    this.rng = options.rng ?? Math.random;
    this.bossConfig = { ...BOSS_CONFIG, ...options.bossConfig };
    const bossRotation = options.bossRotation ?? 'CYCLE';
    const initialBoss = selectInitialBossDefinition(
      options.bossId,
      bossRotation,
      () => this.random()
    );
    this.bossState = createBossRuntimeState(
      this.bossConfig,
      initialBoss,
      bossRotation
    );
    const microEventsEnabled =
      options.microEventsEnabled !== undefined
        ? options.microEventsEnabled
        : options.microEventConfig !== undefined
          ? true
          : !(options.targetSwarmerCount === 0 && !options.spawnAllArchetypes);
    this.microEventState = createMicroEventState(
      microEventsEnabled,
      options.microEventConfig
    );
    this.onRewardPlayersBatch = options.onRewardPlayersBatch;
    this.onPlayerRunReset = options.onPlayerRunReset;
    this.onFlushGlobalXp = options.onFlushGlobalXp;

    this.roomId = options.roomId ?? 'room-1';
    this.targetSwarmerCount =
      options.targetSwarmerCount ?? SWARMER_CONFIG.targetCount;
    this.minArenaPopulation =
      options.minArenaPopulation !== undefined
        ? options.minArenaPopulation
        : options.targetSwarmerCount === 0 && !options.spawnAllArchetypes
          ? 0
          : MIN_ARENA_POPULATION;
    this.onSnapshot = options.onSnapshot;
    this.onMinimap = options.onMinimap;

    if (options.targetSwarmerCount !== undefined) {
      this.targetArchetypeCounts.set('SWARMER', options.targetSwarmerCount);
      if (options.targetSwarmerCount === 0 && !options.spawnAllArchetypes) {
        this.targetArchetypeCounts.set('BRUISER', 0);
        this.targetArchetypeCounts.set('SPITTER', 0);
        this.targetArchetypeCounts.set('GOLIATH', 0);
      } else {
        this.targetArchetypeCounts.set(
          'BRUISER',
          ENEMY_ARCHETYPES.BRUISER.targetCount
        );
        this.targetArchetypeCounts.set(
          'SPITTER',
          ENEMY_ARCHETYPES.SPITTER.targetCount
        );
        this.targetArchetypeCounts.set(
          'GOLIATH',
          ENEMY_ARCHETYPES.GOLIATH.targetCount
        );
      }
    } else {
      for (const arch of Object.values(ENEMY_ARCHETYPES)) {
        this.targetArchetypeCounts.set(arch.id, arch.targetCount);
      }
    }

    for (const [archId, count] of this.targetArchetypeCounts.entries()) {
      for (let i = 0; i < count; i++) {
        this.spawnEnemy(archId);
      }
    }
    this.rebuildSpatialHashes();
  }

  public getEntity(id: string): CombatEntity | undefined {
    return this.players.get(id) ?? this.enemies.get(id);
  }

  public onEntityDeath(target: CombatEntity, _killerId: string): void {
    if (target.isPlayer) {
      const player = this.players.get(target.id);
      if (player) {
        killPlayer(this, player);
      }
    }
  }

  public allocateEntityId(prefix: string): string {
    return `${prefix}_${this.nextEntitySeq++}`;
  }

  public addPlayer(params: {
    id?: string;
    name: string;
    role: Role;
    isBot?: boolean;
    x?: number;
    y?: number;
    userId?: string;
    guestTokenHash?: string;
    equippedSkin?: string;
    equippedTrail?: string;
    activeRunBoosts?: string[];
    talentRanks?: Record<string, number>;
  }): ServerPlayer {
    const id = params.id ?? this.allocateEntityId('p');
    const spawnPos =
      params.x !== undefined && params.y !== undefined
        ? { x: params.x, y: params.y }
        : this.randomOuterRingPosition(
            PLAYER_SPAWN_RADIUS - PLAYER_SPAWN_JITTER,
            PLAYER_SPAWN_RADIUS + PLAYER_SPAWN_JITTER
          );

    const player = createPlayer(
      {
        ...params,
        id,
        x: spawnPos.x,
        y: spawnPos.y,
        now: this.time,
      },
      () => this.random()
    );

    this.players.set(id, player);
    this.playerSpatialHash.insert(player);
    return player;
  }

  public flushPendingGlobalXp(playerIds?: Iterable<string>): void {
    if (!this.onFlushGlobalXp) return;
    const targets: Iterable<ServerPlayer> = playerIds
      ? Array.from(playerIds)
          .map((id) => this.players.get(id))
          .filter((p): p is ServerPlayer => Boolean(p))
      : this.players.values();

    const deltas: Array<{ userId: string; globalXp: number }> = [];
    for (const player of targets) {
      if (player.isBot || !player.userId) continue;
      const pending = Math.floor(player.sessionGlobalXpPending ?? 0);
      if (pending > 0) {
        deltas.push({ userId: player.userId, globalXp: pending });
        player.sessionGlobalXpPending = 0;
      }
    }

    if (deltas.length > 0) {
      this.onFlushGlobalXp(deltas);
    }
  }

  public removePlayer(playerId: string): void {
    this.flushPendingGlobalXp([playerId]);
    const removed = this.players.delete(playerId);
    if (!removed) return;

    clearPlayerThreat(this.enemies.values(), playerId);

    for (const projId of Array.from(this.projectiles.keys())) {
      const proj = this.projectiles.get(projId);
      if (proj && proj.ownerId === playerId) {
        this.destroyProjectile(projId);
      }
    }

    for (const [zoneId, zone] of this.zones.entries()) {
      if (zone.ownerId === playerId) {
        this.zones.delete(zoneId);
      }
    }

    this.microEventState.active?.participantIds.delete(playerId);
    if (this.bossState.lastQualifiedHumans.length > 0) {
      this.bossState.lastQualifiedHumans =
        this.bossState.lastQualifiedHumans.filter((p) => p.id !== playerId);
    }

    this.botSystemState.agents.delete(playerId);
    this.botSystemState.links.delete(playerId);

    for (const other of this.players.values()) {
      if (other.tetherTargetId === playerId) {
        other.tetherTargetId = undefined;
      }
    }

    this.rebuildPlayerSpatialHash();
  }

  public getHumanPlayerCount(): number {
    let count = 0;
    for (const p of this.players.values()) {
      if (!p.isBot) count++;
    }
    return count;
  }

  public getBotPlayerCount(): number {
    let count = 0;
    for (const p of this.players.values()) {
      if (p.isBot) count++;
    }
    return count;
  }

  public random(): number {
    return this.rng();
  }

  public choosePlayerPerk(playerId: string, perkId: string): boolean {
    const player = this.players.get(playerId);
    if (!player) return false;
    const chosen = choosePerk(player, perkId, () => this.random());
    if (chosen && !player.isBot) {
      player.lastActiveAt = this.time;
    }
    return chosen;
  }

  public queuePlayerInput(playerId: string, rawInput: unknown): boolean {
    const player = this.players.get(playerId);
    if (!player) return false;

    if (this.time - player.inputWindowStart >= 1.0) {
      player.inputWindowStart = this.time;
      player.inputsInWindow = 0;
    }

    if (player.inputsInWindow >= MAX_INPUTS_PER_SECOND) {
      return false;
    }

    const lastQueuedSeq =
      player.inputQueue.length > 0
        ? player.inputQueue[player.inputQueue.length - 1].seq
        : player.lastAckSeq;

    const validated = validatePlayerInput(rawInput, lastQueuedSeq);
    if (!validated) return false;

    if (player.inputQueue.length >= MAX_INPUTS_PER_SECOND) {
      return false;
    }

    player.inputsInWindow++;
    player.inputQueue.push(validated);
    return true;
  }

  public spawnEnemy(
    archetypeId: string,
    pos?: { x: number; y: number }
  ): ServerEnemy {
    const cfg = ENEMY_ARCHETYPES[archetypeId] ?? ENEMY_ARCHETYPES.SWARMER;
    const id = this.allocateEntityId('e');
    const p =
      pos ??
      this.randomOuterRingPosition(cfg.minSpawnRadius, cfg.maxSpawnRadius);

    const enemy: ServerEnemy = {
      id,
      archetypeId: cfg.id,
      tier: cfg.tier,
      name: cfg.name,
      x: p.x,
      y: p.y,
      vx: 0,
      vy: 0,
      hp: cfg.hp,
      maxHp: cfg.hp,
      baseMaxHp: cfg.hp,
      radius: cfg.radius,
      speed: cfg.speed,
      damage: cfg.damage,
      baseDamage: cfg.damage,
      attackCooldown: cfg.attackCooldown,
      nextAttackAt: 0,
      attackRange: cfg.attackRange,
      aggroRadius: cfg.aggroRadius,
      xpDrop: cfg.xpDrop,
      specialKind: cfg.specialKind,
      specialCooldown: cfg.specialCooldown,
      specialDamage: cfg.specialDamage,
      specialRadius: cfg.specialRadius,
      telegraphDuration: cfg.telegraphDuration,
      nextSpecialAt:
        this.time +
        (cfg.specialCooldown > 0
          ? cfg.specialCooldown * (0.5 + this.rng() * 0.5)
          : 0),
      castUntil: 0,
      castDuration: 0,
      threatTable: new Map(),
      lastThreatAt: new Map(),
      proximityEnteredAt: new Map(),
      activeParticipants: 1,
      belowParticipantSince: null,
      targetPlayerId: null,
      effects: [],
      effectsDirty: true,
      effectsVersion: 0,
      dead: false,
      isPlayer: false,
    };

    this.enemies.set(id, enemy);
    this.enemySpatialHash.insert(enemy);
    return enemy;
  }

  public spawnXpOrb(params: {
    x: number;
    y: number;
    value: number;
    radius?: number;
    droppedByPlayerId?: string;
    protectedUntil?: number;
  }): ServerXpOrb {
    const id = `orb_${this.nextEntitySeq++}`;
    const orb: ServerXpOrb = {
      id,
      x: params.x,
      y: params.y,
      value: params.value,
      radius: params.radius ?? XP_CONFIG.orbRadius,
      createdAt: this.time,
      expiresAt: this.time + XP_CONFIG.orbLifetimeSec,
      droppedByPlayerId: params.droppedByPlayerId,
      protectedUntil: params.protectedUntil,
    };
    this.xpOrbs.set(id, orb);
    return orb;
  }

  public spawnProjectile(params: SpawnProjectileParams): ServerProjectile {
    let ownerProjCount = 0;
    let oldestProjId: string | null = null;
    let oldestExpiry = Infinity;

    for (const p of this.projectiles.values()) {
      if (p.ownerId === params.ownerId) {
        ownerProjCount++;
        if (p.expiresAt < oldestExpiry) {
          oldestExpiry = p.expiresAt;
          oldestProjId = p.id;
        }
      }
    }

    if (ownerProjCount >= PERK_CONFIG.maxProjectilesPerPlayer && oldestProjId) {
      this.destroyProjectile(oldestProjId);
    }

    const id = `pr_${this.nextEntitySeq++}`;
    const proj: ServerProjectile = {
      id,
      ownerId: params.ownerId,
      role: params.role,
      kind: params.kind,
      x: params.x,
      y: params.y,
      vx: params.vx,
      vy: params.vy,
      radius: params.radius,
      expiresAt: this.time + params.ttl,
      isBallistic: params.isBallistic,
      damage: params.damage,
      heal: params.heal,
      selfHeal: params.selfHeal,
      markMagnitude: params.markMagnitude,
      markDuration: params.markDuration,
      bouncesRemaining: params.bouncesRemaining,
      homing: params.homing,
      hitTargetIds: params.hitTargetIds ?? new Set<string>(),
    };

    this.projectiles.set(id, proj);

    if (proj.isBallistic) {
      this.events.push({
        type: 'projectile_spawn',
        id: proj.id,
        ownerId: proj.ownerId,
        role: proj.role,
        kind: proj.kind,
        x: proj.x,
        y: proj.y,
        vx: proj.vx,
        vy: proj.vy,
        radius: proj.radius,
        ttl: params.ttl,
      });
    }

    return proj;
  }

  public destroyProjectile(id: string): void {
    const proj = this.projectiles.get(id);
    if (!proj) return;
    this.projectiles.delete(id);

    if (proj.isBallistic) {
      this.events.push({
        type: 'projectile_destroy',
        id: proj.id,
        x: proj.x,
        y: proj.y,
        kind: proj.kind,
      });
    }
  }

  public spawnZone(params: SpawnZoneParams): ServerZone {
    const maxPerOwner = ZONE_BEHAVIORS[params.kind].maxPerOwner;
    if (maxPerOwner !== undefined) {
      enforceZoneOwnerCap(this.zones, params.kind, params.ownerId, maxPerOwner);
    }

    const id = `z_${this.nextEntitySeq++}`;
    const zone: ServerZone = {
      id,
      ownerId: params.ownerId,
      kind: params.kind,
      variant: params.variant,
      x: params.x,
      y: params.y,
      radius: params.radius,
      innerRadius: params.innerRadius,
      halfWidth: params.halfWidth,
      active: params.active,
      createdAt: this.time,
      expiresAt: this.time + params.duration,
      duration: params.duration,
      damage: params.damage,
      triggered: params.triggered,
      dirX: params.dirX,
      dirY: params.dirY,
      angleRad: params.angleRad,
      healAmount: params.healAmount,
      tickInterval: params.tickInterval,
      nextTickAt: params.nextTickAt,
    };
    this.zones.set(id, zone);
    return zone;
  }

  public clearArenaEntities(): void {
    for (const projId of Array.from(this.projectiles.keys())) {
      this.destroyProjectile(projId);
    }
    this.enemies.clear();
    this.zones.clear();
    this.xpOrbs.clear();
  }

  public rebuildPlayerSpatialHash(): void {
    this.playerSpatialHash.clear();
    for (const p of this.players.values()) {
      if (!p.dead) this.playerSpatialHash.insert(p);
    }
  }

  public rebuildEnemySpatialHash(): void {
    this.enemySpatialHash.clear();
    for (const e of this.enemies.values()) {
      if (!e.dead) this.enemySpatialHash.insert(e);
    }
  }

  public rebuildSpatialHashes(): void {
    this.rebuildPlayerSpatialHash();
    this.rebuildEnemySpatialHash();
  }

  public step(dt: number = TICK_DT): void {
    const tickStartMs = performance.now();
    this.tick++;
    this.time = Math.round((this.time + dt) * 10000) / 10000;

    // 1. Respawn players whose respawn timer expired
    for (const player of this.players.values()) {
      if (player.dead && this.time >= player.respawnAt) {
        const pos = this.randomOuterRingPosition(
          PLAYER_SPAWN_RADIUS - PLAYER_SPAWN_JITTER,
          PLAYER_SPAWN_RADIUS + PLAYER_SPAWN_JITTER
        );
        respawnPlayer(player, pos, this.time);
      }
    }

    // 2. Rebuild Spatial Hash & run Bot System (auto-fill/despawn + virtual PlayerInput generation)
    this.rebuildSpatialHashes();
    updateBotSystem(this, dt);

    // 3. Dequeue 1 input per player (humans & bots alike), catching up minor jitter gaps
    for (const player of this.players.values()) {
      if (player.dead) {
        player.unackedSimTicks = 0;
      }

      if (player.inputQueue.length === 0) {
        if (!player.isBot && !player.dead && player.lastAckSeq > 0) {
          player.unackedSimTicks = Math.min(2, player.unackedSimTicks + 1);
        }
        continue;
      }

      while (player.unackedSimTicks > 0 && player.inputQueue.length > 1) {
        const skipped = player.inputQueue.shift()!;
        const head = player.inputQueue[0];
        head.ability1 = head.ability1 || skipped.ability1;
        head.ability2 = head.ability2 || skipped.ability2;
        player.unackedSimTicks--;
      }

      const nextInput = player.inputQueue.shift();
      if (nextInput) {
        if (!player.isBot && !player.dead) {
          const isMoving = Math.hypot(nextInput.moveX, nextInput.moveY) > 0.05;
          const isCasting = nextInput.ability1 || nextInput.ability2;
          const aimDelta = Math.hypot(
            nextInput.aimX - player.lastProcessedInput.aimX,
            nextInput.aimY - player.lastProcessedInput.aimY
          );
          if (isMoving || isCasting || aimDelta > 0.03) {
            player.lastActiveAt = this.time;
          }
        }
        player.lastProcessedInput = nextInput;
        player.lastAckSeq = nextInput.seq;
      }
    }

    // 4. Status Effects
    tickWorldEffects(this);

    // 5. Movement
    updateMovementSystem(this, dt);

    // Refresh spatial hashes after movement so ability/enemy queries see current positions
    this.rebuildSpatialHashes();

    // 6. Abilities (uses combat.ts + effectSystem.ts)
    updateAbilitySystem(this, dt);
    updatePassivePerks(this, dt);
    updatePassiveTalents(this, dt);

    // 7. Enemies
    this.targetArchetypeCounts.set('SWARMER', this.targetSwarmerCount);
    updateEnemySystem(this, dt);
    this.rebuildEnemySpatialHash();

    // 8. XP Orbs, Flow / Overdrive, Boss Run State & Dynamic Micro-Events
    updateXpSystem(this, dt);
    updateFlowSystem(this);
    updateRunState(this, dt);
    updateMicroEventSystem(this, dt);
    if (microEventRequiresPostTickSpatialRebuild(this)) {
      this.rebuildEnemySpatialHash();
    }

    if (this.time >= this.nextGlobalXpFlushAt) {
      this.nextGlobalXpFlushAt = this.time + GLOBAL_XP_CONFIG.flushIntervalSec;
      this.flushPendingGlobalXp();
    }

    // 9. Broadcast Snapshots, Minimap (5 Hz) & clear events
    if (this.onSnapshot) {
      let snapshotCtx: TickSnapshotContext | null = null;
      for (const player of this.players.values()) {
        if (player.isBot) continue;
        if (!snapshotCtx) {
          snapshotCtx = createTickSnapshotContext(this);
        }
        const snapshot = buildSnapshotForPlayer(
          this,
          player,
          snapshotCtx.events,
          snapshotCtx
        );
        this.onSnapshot(player.id, snapshot);
      }
    }

    if (this.onMinimap && this.tick % MINIMAP_BROADCAST_INTERVAL_TICKS === 0) {
      const minimapMsg = buildMinimapMessage(this);
      for (const player of this.players.values()) {
        if (player.isBot) continue;
        this.onMinimap(player.id, minimapMsg);
      }
    }

    this.lastTickEvents = this.events;
    this.events = [];
    this.lastTickDurationMs = performance.now() - tickStartMs;
  }

  public randomOuterRingPosition(
    minRadius: number,
    maxRadius: number
  ): { x: number; y: number } {
    const angle = this.rng() * Math.PI * 2;
    const t = this.rng();
    const r = Math.sqrt(
      minRadius * minRadius + t * (maxRadius * maxRadius - minRadius * minRadius)
    );
    return {
      x: Math.cos(angle) * r,
      y: Math.sin(angle) * r,
    };
  }
}
