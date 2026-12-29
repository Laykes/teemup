export type Role = 'DD' | 'HEAL' | 'TANK';

export type StatusEffectType =
  | 'SLOW'
  | 'TAUNT'
  | 'SHIELD'
  | 'MARK'
  | 'OVERCHARGE'
  | 'STUN'
  | 'HASTE'
  | 'CDR';

export type StackRule = 'REFRESH' | 'STACK' | 'MAX';

export interface StatusEffect {
  type: StatusEffectType;
  sourceId: string;
  magnitude: number;
  stacks: number;
  expiresAt: number;
  stackRule: StackRule;
}

export interface EffectModifiers {
  moveSpeedMul: number;
  attackSpeedMul: number;
  cooldownMul: number;
  damageTakenMul: number;
  shieldAmount: number;
  tauntTargetId: string | null;
  stunned: boolean;
}

export interface EffectEntity {
  id: string;
  effects: StatusEffect[];
  effectsDirty?: boolean;
  effectsVersion?: number;
  cachedModifiers?: EffectModifiers;
  innateDamageTakenMul?: number;
}

export interface SpatialEntity {
  id: string;
  x: number;
  y: number;
  radius: number;
}

export type ProjectileKind = 'DD_PLASMA' | 'HEAL_BOLT';

export type ZoneKind =
  | 'DD_SHADOW_MINE'
  | 'TANK_SHOCKWAVE'
  | 'TANK_TAUNT_NOVA'
  | 'HEAL_OVERCHARGE_NOVA'
  | 'HAZARD_ZONE'
  | 'HOT_ZONE'
  | 'GRAVITY_ZONE'
  | 'BOSS_SOAK_ZONE'
  | 'BOSS_SAFE_ZONE';

export type ZoneVariant =
  | 'BOSS_VOID_PULSE'
  | 'BOSS_HEAVY_CRUSH'
  | 'BOSS_MICRO_AOE'
  | 'BOSS_RING_OUTER'
  | 'BOSS_BEAM_LANE'
  | 'BOSS_SECTOR_SWEEP'
  | 'BOSS_SINGULARITY'
  | 'BOSS_LABYRINTH_ARC'
  | 'BOSS_LABYRINTH_WALL'
  | 'BOSS_LABYRINTH_PULSE'
  | 'ENEMY_CLEAVE'
  | 'ENEMY_HAZARD';

export type EnemyTier = 'SMALL' | 'MEDIUM' | 'LARGE' | 'BOSS';

export interface PlayerInput {
  seq: number;
  moveX: number;
  moveY: number;
  aimX: number;
  aimY: number;
  ability1: boolean;
  ability2: boolean;
}

export interface MovementEntityState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  dashVx: number;
  dashVy: number;
  dashUntil: number;
}

export interface ActiveStatusEffectNetState {
  type: StatusEffectType;
  stacks: number;
  remaining: number;
  magnitude?: number;
}

export type PerkRarity = 'COMMON' | 'EPIC';

export interface PerkDefinition {
  id: string;
  role: Role | 'GENERIC';
  rarity?: PerkRarity;
  name: string;
  description: string;
  maxStacks: number;
  tags: string[];
}

export type MicroEventKind =
  | 'RIFT_RUNNER'
  | 'SWARM_FRENZY'
  | 'OVERCHARGE_SHRINE';

export type MicroEventPhase = 'ACTIVE' | 'COMPLETED' | 'FAILED';

export interface MicroEventNetState {
  id: string;
  kind: MicroEventKind;
  phase: MicroEventPhase;
  title: string;
  subtitle: string;
  x: number;
  y: number;
  radius: number;
  maxRadius?: number;
  minRadius?: number;
  remaining: number;
  duration: number;
  progress: number;
  xpMultiplier?: number;
  targetEnemyId?: string;
  targetHp?: number;
  targetMaxHp?: number;
  killsCount?: number;
  playersInside?: number;
  holdRemaining?: number;
  rewardText?: string;
}

export type RunPhase =
  | 'FARMING'
  | 'BOSS_INCOMING'
  | 'BOSS_FIGHT'
  | 'VICTORY_COLLAPSE'
  | 'DEFEAT_COLLAPSE';

export interface WorldBossState {
  runPhase: RunPhase;
  bossId?: string;
  name: string;
  subtitle?: string;
  hp: number;
  maxHp: number;
  bossPhase: number;
  phaseThresholds?: number[];
  currentAttack: string | null;
  mechanicHint?: string | null;
  countdown: number;
  enrageAt: number;
  shieldActive?: boolean;
  activePylonCount?: number;
  runTimerTotal?: number;
  avgLevel?: number;
  avgLevelTrigger?: number;
}

export interface FlowNetState {
  chain: number;
  tier: 0 | 1 | 2 | 3;
  meter: number;
  timerRemaining: number;
  timerDuration: number;
  overdriveRemaining: number;
  overdriveDuration: number;
  trinityActive: boolean;
  trinityRoles: Role[];
  audioIntensity: number;
}

export interface LeaderboardEntry {
  id: string;
  name: string;
  role: Role;
  damage: number;
  isBot: boolean;
}

export interface PlayerNetState {
  id: string;
  name: string;
  role: Role;
  x: number;
  y: number;
  vx: number;
  vy: number;
  aimX: number;
  aimY: number;
  hp: number;
  maxHp: number;
  shield: number;
  radius: number;
  speed: number;
  dashVx: number;
  dashVy: number;
  dashUntil: number;
  cd1Remaining: number;
  cd1Total: number;
  cd2Remaining: number;
  cd2Total: number;
  cooldownMul?: number;
  effects: ActiveStatusEffectNetState[];
  isBot: boolean;
  dead: boolean;
  respawnRemaining: number;
  level: number;
  xp: number;
  xpToNext: number;
  crowns: number;
  bossContribution: number;
  sessionDamageDealt?: number;
  sessionBossTokensEarned: number;
  sessionSeasonXpEarned: number;
  sessionGlobalXpEarned?: number;
  activeTalentCount?: number;
  championStacks?: number;
  activePerks: Record<string, number>;
  perkHistory: string[];
  pendingDrafts: string[][];
  pendingDraftCount?: number;
  pendingDraftEpic?: boolean;
  tetherTargetId?: string;
  equippedSkin?: string;
  equippedTrail?: string;
  activeRunBoosts?: string[];
  flow?: FlowNetState;
}

export interface EnemyNetState {
  id: string;
  tier: EnemyTier;
  archetypeId?: string;
  name: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  radius: number;
  targetPlayerId: string | null;
  tauntedUntil: number;
  castProgress: number;
  effects: ActiveStatusEffectNetState[];
}

export interface XpOrbNetState {
  id: string;
  x: number;
  y: number;
  value: number;
  radius: number;
  droppedByPlayerId?: string;
  protectedUntil?: number;
}

export interface ProjectileNetState {
  id: string;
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
}

export interface ZoneNetState {
  id: string;
  ownerId: string;
  kind: ZoneKind;
  variant?: ZoneVariant;
  x: number;
  y: number;
  radius: number;
  innerRadius?: number;
  halfWidth?: number;
  active?: boolean;
  remaining: number;
  duration: number;
  dirX?: number;
  dirY?: number;
  angleRad?: number;
}

export type DamageKind = 'ABILITY_1' | 'ABILITY_2' | 'ENEMY_MELEE' | 'ZONE' | 'PROC';

export interface DamageEvent {
  type: 'damage';
  sourceId: string;
  targetId: string;
  amount: number;
  absorbed: number;
  x: number;
  y: number;
  kind: DamageKind;
  isProc: boolean;
}

export interface HealEvent {
  type: 'heal';
  sourceId: string;
  targetId: string;
  effectiveHeal: number;
  overheal: number;
  x: number;
  y: number;
  isProc: boolean;
}

export interface DeathEvent {
  type: 'death';
  targetId: string;
  killerId: string;
  x: number;
  y: number;
  isPlayer: boolean;
}

export interface AbilityCastEvent {
  type: 'ability_cast';
  playerId: string;
  role: Role;
  slot: 1 | 2;
  x: number;
  y: number;
  aimX: number;
  aimY: number;
}

export interface ProjectileSpawnEvent {
  type: 'projectile_spawn';
  id: string;
  ownerId: string;
  role: Role;
  kind: ProjectileKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  ttl: number;
}

export interface ProjectileDestroyEvent {
  type: 'projectile_destroy';
  id: string;
  x: number;
  y: number;
  kind?: ProjectileKind;
}

export interface ZoneDetonateEvent {
  type: 'zone_detonate';
  kind: ZoneKind;
  variant?: ZoneVariant;
  x: number;
  y: number;
  radius: number;
}

export type PerkFxKind =
  | 'CHAIN_LIGHTNING'
  | 'OVERHEAL_BEAM'
  | 'EXECUTE_CRIT'
  | 'AOE_SPLASH'
  | 'THORNS_NOVA'
  | 'SEISMIC_CLEAVE';

export interface PerkFxEvent {
  type: 'perk_fx';
  fxKind: PerkFxKind;
  sourceId: string;
  x: number;
  y: number;
  targetX?: number;
  targetY?: number;
  radius?: number;
  dirX?: number;
  dirY?: number;
  angleRad?: number;
}

export interface XpPickupEvent {
  type: 'xp_pickup';
  playerId: string;
  x: number;
  y: number;
  value: number;
  isCorpseOrb?: boolean;
}

export interface FlowOverdriveEvent {
  type: 'flow_overdrive';
  playerId: string;
  x: number;
  y: number;
  isTrinity: boolean;
  trinityRoles: Role[];
  chain: number;
}

export interface MicroEventWorldEvent {
  type: 'micro_event';
  eventId: string;
  kind: MicroEventKind;
  phase: 'STARTED' | 'COMPLETED' | 'FAILED';
  x: number;
  y: number;
  radius?: number;
  rewardText?: string;
}

export type WorldEvent =
  | DamageEvent
  | HealEvent
  | DeathEvent
  | AbilityCastEvent
  | ProjectileSpawnEvent
  | ProjectileDestroyEvent
  | ZoneDetonateEvent
  | PerkFxEvent
  | XpPickupEvent
  | FlowOverdriveEvent
  | MicroEventWorldEvent;

