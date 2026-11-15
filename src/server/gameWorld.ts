import {
  BOSS_CONFIG,
  ENEMY_ARCHETYPES,
  MAX_INPUTS_PER_SECOND,
  MIN_ARENA_POPULATION,
  MINIMAP_BROADCAST_INTERVAL_TICKS,
  PERK_CONFIG,
  PLAYER_RESPAWN_SEC,
  PLAYER_SPAWN_JITTER,
  PLAYER_SPAWN_RADIUS,
  ROLE_CONFIGS,
  SPATIAL_CELL_SIZE,
  SWARMER_CONFIG,
  TICK_DT,
  XP_CONFIG,
  xpForLevel,
} from '../shared/config.js';
import { sanitizePlayerName, validatePlayerInput } from '../shared/protocol.js';
import type {
  MinimapMessage,
  SnapshotMessage,
} from '../shared/protocol.js';
import type {
  PlayerInput,
  Role,
  WorldBossState,
  WorldEvent,
} from '../shared/types.js';
import { SpatialHash } from './spatial/spatialHash.js';
import { updateAbilitySystem } from './systems/abilitySystem.js';
import {
  type BotSystemState,
  createBotSystemState,
  updateBotSystem,
} from './systems/botSystem.js';
import type { CombatEntity, CombatWorldContext } from './systems/combat.js';
import { tickEffects } from './systems/effectSystem.js';
import { updateEnemySystem } from './systems/enemySystem.js';
import { updateMovementSystem } from './systems/movementSystem.js';
import {
  clearPlayerThreat,
  registerThreatCombatHook,
} from './systems/threatSystem.js';
import {
  handlePlayerDeathXpDrop,
  registerXpCombatHook,
  type ServerXpOrb,
  updateXpSystem,
} from './systems/xpSystem.js';
import {
  applyRunStartBoosts,
  choosePerk,
  getPlayerStats,
  registerPerkCombatHook,
  updatePassivePerks,
} from './systems/perkSystem.js';
import type {
  OnRewardPlayersBatchCallback,
  ServerBossRuntimeState,
} from './boss/types.js';
import {
  createBossRuntimeState,
  getWorldBossState,
  registerBossCombatHook,
  updateRunState,
} from './systems/bossSystem.js';
import type {
  GameWorldOptions,
  ServerEnemy,
  ServerPlayer,
  ServerProjectile,
  ServerZone,
  SpawnProjectileParams,
  SpawnZoneParams,
} from './entities.js';
export type {
  GameWorldOptions,
  ServerEnemy,
  ServerPlayer,
  ServerProjectile,
  ServerZone,
  SpawnProjectileParams,
  SpawnZoneParams,
} from './entities.js';
import {
  buildMinimapMessage,
  buildSnapshotForPlayer,
} from './systems/snapshotBuilder.js';

export class GameWorld implements CombatWorldContext {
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
  public onRewardPlayersBatch?: OnRewardPlayersBatchCallback;
  public consumePlayerRunBoosts?: (userId: string) => string[];
  public resolvePlayerCosmetics?: (
    userId: string
  ) => { equippedSkin: string; equippedTrail: string } | null;

  public get worldBoss(): WorldBossState {
    return getWorldBossState(this);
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
    registerThreatCombatHook();
    registerXpCombatHook();
    registerPerkCombatHook();
    registerBossCombatHook();

    this.bossConfig = { ...BOSS_CONFIG, ...options.bossConfig };
    this.bossState = createBossRuntimeState(this.bossConfig);
    this.onRewardPlayersBatch = options.onRewardPlayersBatch;
    this.consumePlayerRunBoosts = options.consumePlayerRunBoosts;
    this.resolvePlayerCosmetics = options.resolvePlayerCosmetics;

    this.roomId = options.roomId ?? 'room-1';
    this.targetSwarmerCount =
      options.targetSwarmerCount ?? SWARMER_CONFIG.targetCount;
    this.minArenaPopulation =
      options.minArenaPopulation !== undefined
        ? options.minArenaPopulation
        : options.targetSwarmerCount === 0 && !options.spawnAllArchetypes
          ? 0
          : MIN_ARENA_POPULATION;
    this.rng = options.rng ?? Math.random;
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
        player.respawnAt = this.time + PLAYER_RESPAWN_SEC;
        player.vx = 0;
        player.vy = 0;
        player.dashVx = 0;
        player.dashVy = 0;
        player.dashUntil = 0;
        player.effects = [];
        player.effectsDirty = true;
        clearPlayerThreat(this.enemies.values(), player.id);
        handlePlayerDeathXpDrop(this, player);
      }
    }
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
  }): ServerPlayer {
    const id = params.id ?? `p_${this.nextEntitySeq++}`;
    const roleCfg = ROLE_CONFIGS[params.role];
    const spawnPos =
      params.x !== undefined && params.y !== undefined
        ? { x: params.x, y: params.y }
        : this.randomOuterRingPosition(
            PLAYER_SPAWN_RADIUS - PLAYER_SPAWN_JITTER,
            PLAYER_SPAWN_RADIUS + PLAYER_SPAWN_JITTER
          );

    const player: ServerPlayer = {
      id,
      name: sanitizePlayerName(params.name),
      role: params.role,
      x: spawnPos.x,
      y: spawnPos.y,
      vx: 0,
      vy: 0,
      aimX: 1,
      aimY: 0,
      hp: roleCfg.hp,
      maxHp: roleCfg.hp,
      radius: roleCfg.radius,
      speed: roleCfg.speed,
      dashVx: 0,
      dashVy: 0,
      dashUntil: 0,
      cd1Until: 0,
      cd1Total: roleCfg.ability1.cooldown,
      cd2Until: 0,
      cd2Total: roleCfg.ability2.cooldown,
      effects: [],
      effectsDirty: true,
      isBot: Boolean(params.isBot),
      dead: false,
      isPlayer: true,
      respawnAt: 0,
      level: 1,
      xp: 0,
      xpToNext: xpForLevel(1),
      crowns: 0,
      bossContribution: 0,
      sessionBossTokensEarned: 0,
      sessionSeasonXpEarned: 0,
      championStacks: 0,
      inputQueue: [],
      lastProcessedInput: {
        seq: 0,
        moveX: 0,
        moveY: 0,
        aimX: 1,
        aimY: 0,
        ability1: false,
        ability2: false,
      },
      lastAckSeq: 0,
      inputsInWindow: 0,
      inputWindowStart: this.time,
      knownBallisticProjectiles: new Set<string>(),
      activePerks: {},
      perkHistory: [],
      pendingDrafts: [],
      bonusPerkCount: 0,
      championPerkGranted: false,
      statsDirty: true,
      cachedStats: undefined,
      cachedStatsHp: undefined,
      tetherTargetId: undefined,
      tetherNextTickAt: 0,
      thornsStoredDamage: 0,
      thornsNextNovaAt: 0,
      botChoosePerkAt: 0,
      userId: params.userId,
      guestTokenHash: params.guestTokenHash,
      equippedSkin: params.equippedSkin ?? 'default',
      equippedTrail: params.equippedTrail ?? 'none',
      activeRunBoosts: params.activeRunBoosts ? [...params.activeRunBoosts] : [],
    };

    if (player.activeRunBoosts.length > 0) {
      applyRunStartBoosts(player, () => this.random());
    }

    this.players.set(id, player);
    this.playerSpatialHash.insert(player);
    return player;
  }

  public removePlayer(playerId: string): void {
    this.players.delete(playerId);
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
    return choosePerk(player, perkId, () => this.random());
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

    player.inputsInWindow++;
    if (player.inputQueue.length < MAX_INPUTS_PER_SECOND) {
      player.inputQueue.push(validated);
    }
    return true;
  }

  public spawnEnemy(
    archetypeId: string,
    pos?: { x: number; y: number }
  ): ServerEnemy {
    const cfg = ENEMY_ARCHETYPES[archetypeId] ?? ENEMY_ARCHETYPES.SWARMER;
    const id = `e_${this.nextEntitySeq++}`;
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
      dead: false,
      isPlayer: false,
    };

    this.enemies.set(id, enemy);
    this.enemySpatialHash.insert(enemy);
    return enemy;
  }

  public spawnSwarmer(pos?: { x: number; y: number }): ServerEnemy {
    return this.spawnEnemy('SWARMER', pos);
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

    for (const p of this.players.values()) {
      p.knownBallisticProjectiles.delete(id);
    }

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
    if (params.kind === 'DD_SHADOW_MINE') {
      let mineCount = 0;
      let oldestMineId: string | null = null;
      let oldestCreated = Infinity;

      for (const z of this.zones.values()) {
        if (z.kind === 'DD_SHADOW_MINE' && z.ownerId === params.ownerId) {
          mineCount++;
          if (z.createdAt < oldestCreated) {
            oldestCreated = z.createdAt;
            oldestMineId = z.id;
          }
        }
      }

      if (mineCount >= PERK_CONFIG.maxMinesPerPlayer && oldestMineId) {
        this.zones.delete(oldestMineId);
      }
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

  public rebuildSpatialHashes(): void {
    const alivePlayers: ServerPlayer[] = [];
    for (const p of this.players.values()) {
      if (!p.dead) alivePlayers.push(p);
    }
    this.playerSpatialHash.rebuild(alivePlayers);

    const aliveEnemies: ServerEnemy[] = [];
    for (const e of this.enemies.values()) {
      if (!e.dead) aliveEnemies.push(e);
    }
    this.enemySpatialHash.rebuild(aliveEnemies);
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
        player.x = pos.x;
        player.y = pos.y;
        player.hp = player.maxHp;
        player.dead = false;
        player.effects = [];
        player.effectsDirty = true;
      }
    }

    // 2. Rebuild Spatial Hash & run Bot System (auto-fill/despawn + virtual PlayerInput generation)
    this.rebuildSpatialHashes();
    updateBotSystem(this, dt);

    // 3. Dequeue 1 input per player (humans & bots alike)
    for (const player of this.players.values()) {
      const nextInput = player.inputQueue.shift();
      if (nextInput) {
        player.lastProcessedInput = nextInput;
        player.lastAckSeq = nextInput.seq;
      }
    }

    this.rebuildSpatialHashes();

    // 4. Status Effects
    tickEffects(this, dt);

    // 5. Movement
    updateMovementSystem(this, dt);

    // Refresh spatial hashes after movement so ability/enemy queries see current positions
    this.rebuildSpatialHashes();

    // 6. Abilities (uses combat.ts + effectSystem.ts)
    updateAbilitySystem(this, dt);
    updatePassivePerks(this, dt);

    // 7. Enemies
    this.targetArchetypeCounts.set('SWARMER', this.targetSwarmerCount);
    updateEnemySystem(this, dt);

    // 8. XP Orbs & Level Progression
    updateXpSystem(this, dt);
    updateRunState(this, dt);

    // 9. Broadcast Snapshots, Minimap (5 Hz) & clear events
    if (this.onSnapshot) {
      for (const player of this.players.values()) {
        if (player.isBot) continue;
        const snapshot = buildSnapshotForPlayer(this, player);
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

  public buildSnapshotForPlayer(receiver: ServerPlayer): SnapshotMessage {
    return buildSnapshotForPlayer(this, receiver);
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
