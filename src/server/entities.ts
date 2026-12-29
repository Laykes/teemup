import type {
  BOSS_CONFIG,
  BossArchetypeId,
  BossRotationMode,
  EnemySpecialKind,
  MicroEventConfig,
} from '../shared/config.js';
import type { MinimapMessage, SnapshotMessage } from '../shared/protocol.js';
import type {
  EnemyTier,
  PlayerInput,
  ProjectileKind,
  Role,
  ZoneKind,
  ZoneVariant,
} from '../shared/types.js';
import type { OnRewardPlayersBatchCallback } from './boss/types.js';
import type { StatBlock } from './perks/types.js';
import type { CombatEntity } from './systems/combat.js';

export interface PendingPerkDraft {
  choices: string[];
  isEpic: boolean;
}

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
  effectsVersion: number;
  isBot: boolean;
  isPlayer: true;
  respawnAt: number;
  level: number;
  xp: number;
  xpToNext: number;
  crowns: number;
  bossContribution: number;
  sessionDamageDealt: number;
  sessionBossTokensEarned: number;
  sessionSeasonXpEarned: number;
  sessionGlobalXpEarned: number;
  sessionGlobalXpPending: number;
  championStacks: number;
  cachedChampionStacks?: number;
  inputQueue: PlayerInput[];
  lastProcessedInput: PlayerInput;
  lastAckSeq: number;
  unackedSimTicks: number;
  inputsInWindow: number;
  inputWindowStart: number;
  lastActiveAt: number;
  activePerks: Record<string, number>;
  perkHistory: string[];
  pendingDrafts: PendingPerkDraft[];
  bonusPerkCount: number;
  championPerkGranted: boolean;
  statsDirty: boolean;
  cachedStats?: StatBlock;
  cachedStatsHp?: number;
  cachedStatsEffectsVersion?: number;
  tetherTargetId?: string;
  perkState: Record<string, unknown>;
  talentRanks: Record<string, number>;
  talentState: Record<string, unknown>;
  talentHeadstartGranted: boolean;
  botChoosePerkAt: number;
  userId?: string;
  guestTokenHash?: string;
  equippedSkin: string;
  equippedTrail: string;
  activeRunBoosts: string[];
  flowChain: number;
  flowMeter: number;
  flowTimerUntil: number;
  flowOverdriveUntil: number;
  flowOverdriveDuration: number;
  flowOverdriveActive: boolean;
  flowTrinityActive: boolean;
  flowTrinityRoles: Role[];
  flowLastRoleContributionAt: number;
  flowLastHealGainAt: number;
  flowLastBlockGainAt: number;
  flowLastBossHitAt: number;
  cachedFlowTier?: number;
  cachedFlowOverdrive?: boolean;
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
  effectsVersion: number;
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
  variant?: ZoneVariant;
  x: number;
  y: number;
  radius: number;
  innerRadius?: number;
  halfWidth?: number;
  active?: boolean;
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
  variant?: ZoneVariant;
  x: number;
  y: number;
  radius: number;
  innerRadius?: number;
  halfWidth?: number;
  active?: boolean;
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

export type MicroEventConfigOverride = Partial<
  Omit<MicroEventConfig, 'riftRunner' | 'swarmFrenzy' | 'overchargeShrine'>
> & {
  riftRunner?: Partial<MicroEventConfig['riftRunner']>;
  swarmFrenzy?: Partial<MicroEventConfig['swarmFrenzy']>;
  overchargeShrine?: Partial<MicroEventConfig['overchargeShrine']>;
};

export interface GameWorldOptions {
  roomId?: string;
  targetSwarmerCount?: number;
  spawnAllArchetypes?: boolean;
  minArenaPopulation?: number;
  bossConfig?: Partial<typeof BOSS_CONFIG>;
  bossId?: BossArchetypeId;
  bossRotation?: BossRotationMode;
  microEventsEnabled?: boolean;
  microEventConfig?: MicroEventConfigOverride;
  onRewardPlayersBatch?: OnRewardPlayersBatchCallback;
  onPlayerRunReset?: (player: ServerPlayer) => void;
  onFlushGlobalXp?: (deltas: Array<{ userId: string; globalXp: number }>) => void;
  rng?: () => number;
  onSnapshot?: (playerId: string, snapshot: SnapshotMessage) => void;
  onMinimap?: (playerId: string, minimap: MinimapMessage) => void;
}
