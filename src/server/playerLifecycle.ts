import {
  BOT_CONFIG,
  CHAMPION_MAX_STACKS,
  PLAYER_RESPAWN_SEC,
  ROLE_CONFIGS,
  xpForLevel,
} from '../shared/config.js';
import { sanitizePlayerName } from '../shared/protocol.js';
import type { Role } from '../shared/types.js';
import type { ServerEnemy, ServerPlayer } from './entities.js';
import { clearEntityEffects } from './systems/effectSystem.js';
import {
  applyRunStartBoosts,
  grantChampionBlessingDraftIfEligible,
  resetAllPerkStates,
  sanitizePendingDrafts,
} from './systems/perkSystem.js';
import {
  invalidatePlayerStats,
  syncDerivedPlayerStats,
} from './systems/statPipeline.js';
import {
  applyTalentRunStartEffects,
  applyTalentSpawnEffects,
  getTalentRespawnDurationSec,
  resetTalentTransientState,
} from './systems/talentSystem.js';
import { clearPlayerThreat } from './systems/threatSystem.js';
import { resetPlayerFlow } from './systems/flowSystem.js';
import { handlePlayerDeathXpDrop } from './systems/xpSystem.js';
import type { CombatWorld } from './systems/combat.js';

export function isPlayerAfk(
  player: Pick<ServerPlayer, 'isBot' | 'lastActiveAt'>,
  now: number,
  afkTimeoutSec: number = BOT_CONFIG.afkTimeoutSec
): boolean {
  if (player.isBot || afkTimeoutSec <= 0) return false;
  if (typeof player.lastActiveAt !== 'number') return false;
  return now - player.lastActiveAt >= afkTimeoutSec;
}

export interface CreatePlayerParams {
  id: string;
  name: string;
  role: Role;
  isBot?: boolean;
  x: number;
  y: number;
  now: number;
  userId?: string;
  guestTokenHash?: string;
  equippedSkin?: string;
  equippedTrail?: string;
  activeRunBoosts?: string[];
  talentRanks?: Record<string, number>;
}

export function createPlayer(
  params: CreatePlayerParams,
  rng: () => number = Math.random
): ServerPlayer {
  const roleCfg = ROLE_CONFIGS[params.role];

  const player: ServerPlayer = {
    id: params.id,
    name: sanitizePlayerName(params.name),
    role: params.role,
    x: params.x,
    y: params.y,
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
    effectsVersion: 0,
    isBot: Boolean(params.isBot),
    dead: false,
    isPlayer: true,
    respawnAt: 0,
    level: 1,
    xp: 0,
    xpToNext: xpForLevel(1),
    crowns: 0,
    bossContribution: 0,
    sessionDamageDealt: 0,
    sessionBossTokensEarned: 0,
    sessionSeasonXpEarned: 0,
    sessionGlobalXpEarned: 0,
    sessionGlobalXpPending: 0,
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
    unackedSimTicks: 0,
    inputsInWindow: 0,
    inputWindowStart: params.now,
    lastActiveAt: params.now,
    activePerks: {},
    perkHistory: [],
    pendingDrafts: [],
    bonusPerkCount: 0,
    championPerkGranted: false,
    statsDirty: true,
    cachedStats: undefined,
    cachedStatsHp: undefined,
    cachedStatsEffectsVersion: undefined,
    tetherTargetId: undefined,
    perkState: {},
    talentRanks: params.talentRanks ? { ...params.talentRanks } : {},
    talentState: {},
    talentHeadstartGranted: false,
    botChoosePerkAt: 0,
    userId: params.userId,
    guestTokenHash: params.guestTokenHash,
    equippedSkin: params.equippedSkin ?? 'default',
    equippedTrail: params.equippedTrail ?? 'none',
    activeRunBoosts: params.activeRunBoosts ? [...params.activeRunBoosts] : [],
    flowChain: 0,
    flowMeter: 0,
    flowTimerUntil: 0,
    flowOverdriveUntil: 0,
    flowOverdriveDuration: 0,
    flowOverdriveActive: false,
    flowTrinityActive: false,
    flowTrinityRoles: [],
    flowLastRoleContributionAt: -Infinity,
    flowLastHealGainAt: -Infinity,
    flowLastBlockGainAt: -Infinity,
    flowLastBossHitAt: -Infinity,
  };

  if (player.activeRunBoosts.length > 0) {
    applyRunStartBoosts(player, rng);
  }
  if (Object.keys(player.talentRanks).length > 0) {
    invalidatePlayerStats(player);
    syncDerivedPlayerStats(player);
    player.hp = player.maxHp;
  }
  if (!player.isBot && player.userId) {
    applyTalentRunStartEffects(player, params.now, rng);
  }

  return player;
}

function resetTransientPlayerState(
  player: ServerPlayer,
  spawnPos: { x: number; y: number }
): void {
  player.x = spawnPos.x;
  player.y = spawnPos.y;
  player.vx = 0;
  player.vy = 0;
  player.dashVx = 0;
  player.dashVy = 0;
  player.dashUntil = 0;
  player.cd1Until = 0;
  player.cd2Until = 0;
  player.dead = false;
  player.respawnAt = 0;
  clearEntityEffects(player);
  player.unackedSimTicks = 0;
  resetAllPerkStates(player);
  resetTalentTransientState(player);
  resetPlayerFlow(player);
}

export function killPlayer(
  world: CombatWorld & { enemies: ReadonlyMap<string, ServerEnemy> },
  player: ServerPlayer
): void {
  player.dead = true;
  player.respawnAt =
    world.time + getTalentRespawnDurationSec(player, PLAYER_RESPAWN_SEC);
  player.vx = 0;
  player.vy = 0;
  player.dashVx = 0;
  player.dashVy = 0;
  player.dashUntil = 0;
  clearEntityEffects(player);
  player.tetherTargetId = undefined;
  player.unackedSimTicks = 0;
  resetPlayerFlow(player);
  clearPlayerThreat(world.enemies.values(), player.id);
  handlePlayerDeathXpDrop(world, player);
}

export function respawnPlayer(
  player: ServerPlayer,
  spawnPos: { x: number; y: number },
  now = 0
): void {
  resetTransientPlayerState(player, spawnPos);
  invalidatePlayerStats(player);
  syncDerivedPlayerStats(player);
  player.hp = player.maxHp;
  applyTalentSpawnEffects(player, now);
}

export interface ResetPlayerForRunContext {
  time?: number;
  random(): number;
  onPlayerRunReset?: (player: ServerPlayer) => void;
}

export function resetPlayerForRun(
  world: ResetPlayerForRunContext,
  player: ServerPlayer,
  spawnPos: { x: number; y: number },
  options: { preserveProgression: boolean }
): void {
  resetTransientPlayerState(player, spawnPos);
  player.bossContribution = 0;
  player.championStacks = Math.min(CHAMPION_MAX_STACKS, player.crowns ?? 0);

  if (!options.preserveProgression) {
    player.level = 1;
    player.xp = 0;
    player.xpToNext = xpForLevel(1);
    player.activePerks = {};
    player.perkHistory = [];
    player.pendingDrafts = [];
    player.bonusPerkCount = 0;
    player.championPerkGranted = false;
    player.talentHeadstartGranted = false;
    player.botChoosePerkAt = 0;
  } else {
    player.xpToNext = xpForLevel(player.level);
    sanitizePendingDrafts(player, () => world.random());
  }

  if (!player.isBot) {
    // Never execute synchronous DB I/O inside the 25-Hz tick.
    // Equipped cosmetics remain cached on ServerPlayer (kept fresh via
    // RoomManager.updatePlayerCosmetics); async boost/cosmetic refresh runs out-of-band.
    player.activeRunBoosts = [];
    applyRunStartBoosts(player, () => world.random());
    if (player.userId) {
      applyTalentRunStartEffects(player, world.time ?? 0, () => world.random());
    }
    if (player.userId && world.onPlayerRunReset) {
      world.onPlayerRunReset(player);
    }
  } else {
    invalidatePlayerStats(player);
    syncDerivedPlayerStats(player);
    player.hp = player.maxHp;
  }

  grantChampionBlessingDraftIfEligible(player, () => world.random());
}
