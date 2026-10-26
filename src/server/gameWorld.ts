import {
  AOI_RADIUS,
  BOSS_CONFIG,
  ENEMY_ARCHETYPES,
  type EnemySpecialKind,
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
} from '../shared/config.js';
import { sanitizePlayerName, validatePlayerInput } from '../shared/protocol.js';
import type {
  MinimapEnemyEntry,
  MinimapMessage,
  MinimapPlayerEntry,
  SnapshotMessage,
} from '../shared/protocol.js';
import type {
  ActiveStatusEffectNetState,
  EffectModifiers,
  EnemyNetState,
  EnemyTier,
  PlayerInput,
  PlayerNetState,
  ProjectileKind,
  ProjectileNetState,
  Role,
  StatusEffect,
  WorldBossState,
  WorldEvent,
  XpOrbNetState,
  ZoneKind,
  ZoneNetState,
} from '../shared/types.js';
import { SpatialHash } from './spatial/spatialHash.js';
import { updateAbilitySystem } from './systems/abilitySystem.js';
import {
  type BotSystemState,
  createBotSystemState,
  updateBotSystem,
} from './systems/botSystem.js';
import type { CombatEntity, CombatWorldContext } from './systems/combat.js';
import { getEffectModifiers, tickEffects } from './systems/effectSystem.js';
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
import type { StatBlock } from './perks/types.js';
import {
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

export interface ServerPlayer extends CombatEntity {
  name: string;
  role: Role;
  vx: number;
  vy: number;
  aimX: number;
  aimY: number;
  speed: number;
  dashVx: number;
  dashVy: number;
  dashUntil: number;
  cd1Until: number;
  cd1Total: number;
  cd2Until: number;
  cd2Total: number;
  isBot: boolean;
  isPlayer: true;
  respawnAt: number;
  level: number;
  xp: number;
  xpToNext: number;
  crowns: number;
  bossContribution: number;
  sessionBossTokensEarned: number;
  sessionSeasonXpEarned: number;
  championStacks: number;
  cachedChampionStacks?: number;
  inputQueue: PlayerInput[];
  lastProcessedInput: PlayerInput;
  lastAckSeq: number;
  inputsInWindow: number;
  inputWindowStart: number;
  knownBallisticProjectiles: Set<string>;
  activePerks: Record<string, number>;
  perkHistory: string[];
  pendingDrafts: string[][];
  statsDirty: boolean;
  cachedStats?: StatBlock;
  cachedStatsHp?: number;
  tetherTargetId?: string;
  tetherNextTickAt: number;
  thornsStoredDamage: number;
  thornsNextNovaAt: number;
  botChoosePerkAt: number;
}

export interface ServerEnemy extends CombatEntity {
  archetypeId: string;
  tier: EnemyTier;
  name: string;
  vx: number;
  vy: number;
  speed: number;
  damage: number;
  baseDamage: number;
  baseMaxHp: number;
  attackCooldown: number;
  nextAttackAt: number;
  attackRange: number;
  aggroRadius: number;
  xpDrop: number;
  specialKind: EnemySpecialKind;
  specialCooldown: number;
  specialDamage: number;
  specialRadius: number;
  telegraphDuration: number;
  nextSpecialAt: number;
  castUntil: number;
  castDuration: number;
  threatTable: Map<string, number>;
  lastThreatAt: Map<string, number>;
  proximityEnteredAt: Map<string, number>;
  activeParticipants: number;
  belowParticipantSince: number | null;
  targetPlayerId: string | null;
  isPlayer: false;
}

export interface ServerProjectile {
  id: string;
  ownerId: string;
  role: Role;
  kind: ProjectileKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  expiresAt: number;
  isBallistic: boolean;
  damage: number;
  heal: number;
  selfHeal: number;
  markMagnitude: number;
  markDuration: number;
  bouncesRemaining?: number;
  homing?: boolean;
  hitTargetIds?: Set<string>;
}

export interface ServerZone {
  id: string;
  ownerId: string;
  kind: ZoneKind;
  x: number;
  y: number;
  radius: number;
  createdAt: number;
  expiresAt: number;
  duration: number;
  damage: number;
  triggered: boolean;
  dirX?: number;
  dirY?: number;
  angleRad?: number;
  healAmount?: number;
  tickInterval?: number;
  nextTickAt?: number;
}

export interface SpawnProjectileParams {
  ownerId: string;
  role: Role;
  kind: ProjectileKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  ttl: number;
  isBallistic: boolean;
  damage: number;
  heal: number;
  selfHeal: number;
  markMagnitude: number;
  markDuration: number;
  bouncesRemaining?: number;
  homing?: boolean;
  hitTargetIds?: Set<string>;
}

export interface SpawnZoneParams {
  ownerId: string;
  kind: ZoneKind;
  x: number;
  y: number;
  radius: number;
  duration: number;
  damage: number;
  triggered: boolean;
  dirX?: number;
  dirY?: number;
  angleRad?: number;
  healAmount?: number;
  tickInterval?: number;
  nextTickAt?: number;
}

export interface GameWorldOptions {
  roomId?: string;
  targetSwarmerCount?: number;
  spawnAllArchetypes?: boolean;
  minArenaPopulation?: number;
  bossConfig?: Partial<typeof BOSS_CONFIG>;
  onRewardPlayersBatch?: OnRewardPlayersBatchCallback;
  rng?: () => number;
  onSnapshot?: (playerId: string, snapshot: SnapshotMessage) => void;
  onMinimap?: (playerId: string, minimap: MinimapMessage) => void;
}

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
      xpToNext: 40,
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
      statsDirty: true,
      cachedStats: undefined,
      cachedStatsHp: undefined,
      tetherTargetId: undefined,
      tetherNextTickAt: 0,
      thornsStoredDamage: 0,
      thornsNextNovaAt: 0,
      botChoosePerkAt: 0,
    };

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
        const snapshot = this.buildSnapshotForPlayer(player);
        this.onSnapshot(player.id, snapshot);
      }
    }

    if (this.onMinimap && this.tick % MINIMAP_BROADCAST_INTERVAL_TICKS === 0) {
      const minimapMsg = this.buildMinimapMessage();
      for (const player of this.players.values()) {
        if (player.isBot) continue;
        this.onMinimap(player.id, minimapMsg);
      }
    }

    this.lastTickEvents = this.events;
    this.events = [];
    this.lastTickDurationMs = performance.now() - tickStartMs;
  }

  public buildMinimapMessage(): MinimapMessage {
    const players: MinimapPlayerEntry[] = [];
    for (const p of this.players.values()) {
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
    for (const e of this.enemies.values()) {
      if (!e.dead && (e.tier === 'LARGE' || e.tier === 'BOSS')) {
        largeEnemies.push({
          id: e.id,
          x: Math.round(e.x),
          y: Math.round(e.y),
          tier: e.tier,
        });
      }
    }
    return {
      type: 'minimap',
      players,
      largeEnemies,
    };
  }

  public buildSnapshotForPlayer(receiver: ServerPlayer): SnapshotMessage {
    const aoiSq = AOI_RADIUS * AOI_RADIUS;
    const nearbyPlayers = this.playerSpatialHash.queryRadius(
      receiver.x,
      receiver.y,
      AOI_RADIUS
    );
    const nearbyEnemies = this.enemySpatialHash.queryRadius(
      receiver.x,
      receiver.y,
      AOI_RADIUS
    );

    const serializedPlayers: PlayerNetState[] = [];
    for (const p of nearbyPlayers) {
      if (p.id === receiver.id) continue;
      serializedPlayers.push(this.serializePlayer(p, false));
    }

    const serializedEnemies: EnemyNetState[] = [];
    for (const e of nearbyEnemies) {
      if (e.dead) continue;
      serializedEnemies.push(this.serializeEnemy(e));
    }

    const eventSource =
      this.events.length > 0 ? this.events : this.lastTickEvents;
    const relevantEvents: WorldEvent[] = [];
    for (const ev of eventSource) {
      const dx = ev.x - receiver.x;
      const dy = ev.y - receiver.y;
      if (dx * dx + dy * dy <= aoiSq || ev.type === 'projectile_destroy') {
        relevantEvents.push(ev);
        if (ev.type === 'projectile_spawn') {
          receiver.knownBallisticProjectiles.add(ev.id);
        }
      }
    }

    // Projectiles in snapshot: only non-ballistic OR ballistic entering receiver's AOI for the first time
    const serializedProjectiles: ProjectileNetState[] = [];
    for (const proj of this.projectiles.values()) {
      const dx = proj.x - receiver.x;
      const dy = proj.y - receiver.y;
      if (dx * dx + dy * dy > aoiSq) continue;

      if (
        !proj.isBallistic ||
        !receiver.knownBallisticProjectiles.has(proj.id)
      ) {
        receiver.knownBallisticProjectiles.add(proj.id);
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
          ttl: Math.max(0, proj.expiresAt - this.time),
          isBallistic: proj.isBallistic,
        });
      }
    }

    const serializedZones: ZoneNetState[] = [];
    for (const z of this.zones.values()) {
      const dx = z.x - receiver.x;
      const dy = z.y - receiver.y;
      const maxDist = AOI_RADIUS + z.radius;
      if (dx * dx + dy * dy <= maxDist * maxDist) {
        serializedZones.push({
          id: z.id,
          ownerId: z.ownerId,
          kind: z.kind,
          x: z.x,
          y: z.y,
          radius: z.radius,
          remaining: Math.max(0, z.expiresAt - this.time),
          duration: z.duration,
          dirX: z.dirX,
          dirY: z.dirY,
          angleRad: z.angleRad,
        });
      }
    }

    const serializedXpOrbs: XpOrbNetState[] = [];
    for (const orb of this.xpOrbs.values()) {
      const dx = orb.x - receiver.x;
      const dy = orb.y - receiver.y;
      const maxDist = AOI_RADIUS + orb.radius;
      if (dx * dx + dy * dy <= maxDist * maxDist) {
        serializedXpOrbs.push({
          id: orb.id,
          x: Math.round(orb.x * 10) / 10,
          y: Math.round(orb.y * 10) / 10,
          value: orb.value,
          radius: orb.radius,
          droppedByPlayerId: orb.droppedByPlayerId,
          protectedUntil:
            orb.protectedUntil !== undefined
              ? Math.max(0, orb.protectedUntil - this.time)
              : undefined,
        });
      }
    }

    return {
      type: 'snapshot',
      tick: this.tick,
      serverTime: this.time,
      ackSeq: receiver.lastAckSeq,
      self: this.serializePlayer(receiver, true),
      players: serializedPlayers,
      enemies: serializedEnemies,
      projectiles: serializedProjectiles,
      zones: serializedZones,
      xpOrbs: serializedXpOrbs,
      events: relevantEvents,
      worldBoss: getWorldBossState(this),
    };
  }

  public serializePlayer(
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
      cd1Remaining: Math.max(0, player.cd1Until - this.time),
      cd1Total: player.cd1Total,
      cd2Remaining: Math.max(0, player.cd2Until - this.time),
      cd2Total: player.cd2Total,
      effects: this.serializeEffects(player.effects),
      isBot: player.isBot,
      dead: player.dead,
      respawnRemaining: player.dead
        ? Math.max(0, player.respawnAt - this.time)
        : 0,
      level: player.level,
      xp: player.xp,
      xpToNext: player.xpToNext,
      crowns: player.crowns,
      bossContribution: Math.round(player.bossContribution * 10) / 10,
      sessionBossTokensEarned: player.sessionBossTokensEarned,
      sessionSeasonXpEarned: player.sessionSeasonXpEarned,
      championStacks: player.championStacks,
      activePerks: { ...player.activePerks },
      perkHistory: [...player.perkHistory],
      pendingDrafts:
        isSelf && player.pendingDrafts.length > 0
          ? [player.pendingDrafts[0]]
          : [],
      pendingDraftCount: isSelf ? player.pendingDrafts.length : 0,
      tetherTargetId: player.tetherTargetId,
    };
  }

  public serializeEnemy(enemy: ServerEnemy): EnemyNetState {
    let tauntedUntil = 0;
    for (const eff of enemy.effects) {
      if (eff.type === 'TAUNT' && eff.expiresAt > tauntedUntil) {
        tauntedUntil = eff.expiresAt;
      }
    }
    const castProgress =
      enemy.castUntil > this.time && enemy.castDuration > 0
        ? Math.max(
            0,
            Math.min(1, 1 - (enemy.castUntil - this.time) / enemy.castDuration)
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
      effects: this.serializeEffects(enemy.effects),
    };
  }

  private serializeEffects(
    effects: StatusEffect[]
  ): ActiveStatusEffectNetState[] {
    const out: ActiveStatusEffectNetState[] = [];
    for (const eff of effects) {
      const remaining = eff.expiresAt - this.time;
      if (remaining > 0) {
        out.push({
          type: eff.type,
          stacks: eff.stacks,
          remaining,
        });
      }
    }
    return out;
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
