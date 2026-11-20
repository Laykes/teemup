import {
  BOSS_CONFIG,
  CHAMPION_MAX_STACKS,
  getFlowBonuses,
  getFlowTier,
  PERK_CONFIG,
  ROLE_CONFIGS,
} from '../../shared/config.js';
import {
  PERK_LIST,
  PERK_REGISTRY,
  rollEpicPerkChoices,
  rollPerkChoices,
} from '../../shared/perks.js';
import type { ServerPlayer } from '../entities.js';
import { getPerkHandler } from '../perks/index.js';
import type { PerkHandler, StatBlock } from '../perks/types.js';
import type { CombatHook, CombatWorld } from './combat.js';
import { getEffectModifiers } from './effectSystem.js';

export interface RunBoostHandler {
  id: string;
  bonusPerkSlot?: number;
  modifyStats?(stats: StatBlock): void;
  modifyXpGain?(amount: number): number;
  onRunStart?(player: ServerPlayer, rng: () => number): void;
}

export const RUN_BOOST_HANDLERS: Readonly<Record<string, RunBoostHandler>> = {
  boost_xp_magnet: {
    id: 'boost_xp_magnet',
    modifyStats(stats) {
      stats.orbMagnetRadiusMul *= 1.35;
    },
    modifyXpGain(amount) {
      return amount * 1.15;
    },
  },
  boost_starter_perk: {
    id: 'boost_starter_perk',
    bonusPerkSlot: 1,
    onRunStart(player, rng) {
      let candidates = PERK_LIST.filter(
        (p) =>
          p.role === player.role &&
          (player.activePerks[p.id] ?? 0) < p.maxStacks
      );
      if (candidates.length === 0) {
        candidates = PERK_LIST.filter(
          (p) =>
            p.role === 'GENERIC' &&
            (player.activePerks[p.id] ?? 0) < p.maxStacks
        );
      }
      if (candidates.length > 0) {
        const idx = Math.floor(rng() * candidates.length);
        const picked = candidates[Math.min(idx, candidates.length - 1)];
        player.activePerks[picked.id] =
          (player.activePerks[picked.id] ?? 0) + 1;
        player.perkHistory.push(picked.id);
        player.bonusPerkCount = (player.bonusPerkCount ?? 0) + 1;
        sanitizePendingDrafts(player, rng);
      }
    },
  },
};

export function forEachRunBoost(
  player: ServerPlayer,
  fn: (handler: RunBoostHandler) => void
): void {
  if (!player.activeRunBoosts) return;
  for (const boostId of player.activeRunBoosts) {
    const handler = RUN_BOOST_HANDLERS[boostId];
    if (handler) fn(handler);
  }
}

export function applyXpRunBoosts(player: ServerPlayer, amount: number): number {
  let effectiveAmount = amount;
  forEachRunBoost(player, (boost) => {
    if (boost.modifyXpGain) {
      effectiveAmount = boost.modifyXpGain(effectiveAmount);
    }
  });
  return effectiveAmount;
}

export function forEachActivePerk(
  player: ServerPlayer,
  fn: (perkId: string, stacks: number, handler: PerkHandler) => void
): void {
  if (!player.activePerks) return;
  for (const [perkId, stacks] of Object.entries(player.activePerks)) {
    if (stacks <= 0) continue;
    const handler = getPerkHandler(perkId);
    if (handler) {
      fn(perkId, stacks, handler);
    }
  }
}

export function resetAllPerkStates(player: ServerPlayer): void {
  if (!player.perkState) {
    player.perkState = {};
    return;
  }
  for (const perkId of Object.keys(player.perkState)) {
    getPerkHandler(perkId)?.resetState?.(player);
    delete player.perkState[perkId];
  }
}

export function resetInactivePerkStates(player: ServerPlayer): void {
  if (!player.perkState) return;
  for (const perkId of Object.keys(player.perkState)) {
    if ((player.activePerks?.[perkId] ?? 0) <= 0) {
      getPerkHandler(perkId)?.resetState?.(player);
      delete player.perkState[perkId];
    }
  }
}

export function getPlayerStats(player: ServerPlayer): StatBlock {
  const rawChampStacks =
    player.championStacks !== undefined && player.championStacks > 0
      ? player.championStacks
      : player.crowns ?? 0;
  const champStacks = Math.min(
    CHAMPION_MAX_STACKS,
    Math.max(0, rawChampStacks)
  );

  const flowTier = getFlowTier(player.flowChain ?? 0);
  const flowOverdrive = Boolean(player.flowOverdriveActive);

  if (
    !player.statsDirty &&
    !player.effectsDirty &&
    player.cachedStats &&
    player.cachedStatsHp === player.hp &&
    player.cachedChampionStacks === champStacks &&
    player.cachedFlowTier === flowTier &&
    player.cachedFlowOverdrive === flowOverdrive
  ) {
    return player.cachedStats;
  }

  const roleCfg = ROLE_CONFIGS[player.role];
  const stats: StatBlock = {
    maxHp: roleCfg.hp,
    maxHpMul: 1,
    speed: roleCfg.speed,
    moveSpeedMul: 1,
    radius: roleCfg.radius,
    radiusMul: 1,
    damageMul: 1,
    healMul: 1,
    attackSpeedMul: 1,
    cooldownMul: 1,
    shieldMul: 1,
    orbMagnetRadiusMul: 1,
    orbPickupRadiusMul: 1,
    extraProjectiles: 0,
    projectileSpreadRad: 0,
    projectileBounceCount: 0,
    projectileHoming: false,
    mineRadiusMul: 1,
    tauntRadiusMul: 1,
    pullDistanceMul: 1,
  };

  forEachActivePerk(player, (_perkId, stacks, handler) => {
    handler.modifyStats?.(stats, stacks, player);
  });

  if (champStacks > 0) {
    const champMul = 1 + BOSS_CONFIG.championBonusPerStack * champStacks;
    stats.maxHpMul *= champMul;
    stats.damageMul *= champMul;
    stats.healMul *= champMul;
  }

  forEachRunBoost(player, (boost) => {
    boost.modifyStats?.(stats);
  });

  if (flowTier > 0 || flowOverdrive) {
    const flowBonuses = getFlowBonuses(player.flowChain ?? 0, flowOverdrive);
    stats.orbMagnetRadiusMul *= flowBonuses.orbMagnetRadiusMul;
    stats.attackSpeedMul *= flowBonuses.attackSpeedMul;
    stats.moveSpeedMul *= flowBonuses.moveSpeedMul;
    stats.cooldownMul *= flowBonuses.cooldownMul;
  }

  stats.maxHp = Math.round(roleCfg.hp * stats.maxHpMul);
  stats.radius = Math.round(roleCfg.radius * stats.radiusMul * 10) / 10;
  stats.speed = Math.round(roleCfg.speed * stats.moveSpeedMul * 100) / 100;

  const effectMods = getEffectModifiers(player);
  stats.moveSpeedMul *= effectMods.moveSpeedMul;
  stats.attackSpeedMul *= effectMods.attackSpeedMul;
  stats.cooldownMul *= effectMods.cooldownMul;

  player.statsDirty = false;
  player.cachedStats = stats;
  player.cachedStatsHp = player.hp;
  player.cachedChampionStacks = champStacks;
  player.cachedFlowTier = flowTier;
  player.cachedFlowOverdrive = flowOverdrive;

  return stats;
}

export function syncDerivedPlayerStats(player: ServerPlayer): StatBlock {
  const stats = getPlayerStats(player);

  if (stats.maxHp > player.maxHp) {
    player.hp += stats.maxHp - player.maxHp;
  } else if (stats.maxHp < player.maxHp) {
    player.hp = Math.min(player.hp, stats.maxHp);
  }

  player.maxHp = stats.maxHp;
  player.radius = stats.radius;
  player.speed = stats.speed;
  player.cachedStatsHp = player.hp;

  return stats;
}

export function invalidatePlayerStats(player: ServerPlayer): void {
  player.statsDirty = true;
}

export function sanitizePendingDrafts(
  player: ServerPlayer,
  rng: () => number = Math.random
): void {
  if (!player.pendingDrafts || player.pendingDrafts.length === 0) {
    if (player.pendingDraftEpicFlags) {
      player.pendingDraftEpicFlags.length = 0;
    }
    return;
  }

  if (!player.pendingDraftEpicFlags) {
    player.pendingDraftEpicFlags = [];
  }
  while (player.pendingDraftEpicFlags.length < player.pendingDrafts.length) {
    player.pendingDraftEpicFlags.push(false);
  }

  for (let i = 0; i < player.pendingDrafts.length; ) {
    const draft = player.pendingDrafts[i];
    const isEpic = Boolean(player.pendingDraftEpicFlags[i]);
    const validIds = draft.filter((id) => {
      const def = PERK_REGISTRY[id];
      return Boolean(def && (player.activePerks[id] ?? 0) < def.maxStacks);
    });

    if (validIds.length === draft.length) {
      i++;
      continue;
    }

    const simulatedPerks: Record<string, number> = { ...player.activePerks };
    for (const keepId of validIds) {
      simulatedPerks[keepId] =
        PERK_REGISTRY[keepId]?.maxStacks ?? (simulatedPerks[keepId] ?? 0) + 1;
    }

    const rollFn = isEpic ? rollEpicPerkChoices : rollPerkChoices;
    const replacements = rollFn(
      player.role,
      simulatedPerks,
      rng,
      PERK_CONFIG.draftChoicesCount - validIds.length
    );
    const updatedDraft = [...validIds, ...replacements.map((c) => c.id)];

    if (updatedDraft.length > 0) {
      player.pendingDrafts[i] = updatedDraft;
      i++;
    } else {
      player.pendingDrafts.splice(i, 1);
      player.pendingDraftEpicFlags.splice(i, 1);
    }
  }
}

export function grantLevelUp(
  player: ServerPlayer,
  count: number = 1,
  rng: () => number = Math.random
): void {
  if (!player.pendingDrafts) {
    player.pendingDrafts = [];
  }
  if (!player.pendingDraftEpicFlags) {
    player.pendingDraftEpicFlags = [];
  }
  sanitizePendingDrafts(player, rng);
  for (let i = 0; i < count; i++) {
    const choices = rollPerkChoices(player.role, player.activePerks, rng);
    if (choices.length > 0) {
      player.pendingDrafts.push(choices.map((c) => c.id));
      player.pendingDraftEpicFlags.push(false);
    }
  }
}

export function grantBonusPerkDraft(
  player: ServerPlayer,
  options: { epicOnly?: boolean } = {},
  rng: () => number = Math.random
): boolean {
  if (!player.pendingDrafts) {
    player.pendingDrafts = [];
  }
  if (!player.pendingDraftEpicFlags) {
    player.pendingDraftEpicFlags = [];
  }
  sanitizePendingDrafts(player, rng);

  const epicOnly = Boolean(options.epicOnly);
  const choices = epicOnly
    ? rollEpicPerkChoices(player.role, player.activePerks, rng)
    : rollPerkChoices(player.role, player.activePerks, rng);

  if (choices.length === 0) {
    return false;
  }

  player.pendingDrafts.push(choices.map((c) => c.id));
  player.pendingDraftEpicFlags.push(epicOnly);
  player.bonusPerkCount = (player.bonusPerkCount ?? 0) + 1;
  return true;
}

export function choosePerk(
  player: ServerPlayer,
  perkId: string,
  rng: () => number = Math.random
): boolean {
  sanitizePendingDrafts(player, rng);
  if (!player.pendingDrafts || player.pendingDrafts.length === 0) {
    return false;
  }

  const currentDraft = player.pendingDrafts[0];
  if (!currentDraft.includes(perkId)) {
    return false;
  }

  const def = PERK_REGISTRY[perkId];
  if (!def) {
    return false;
  }

  const currentStacks = player.activePerks[perkId] ?? 0;
  if (currentStacks >= def.maxStacks) {
    return false;
  }

  player.pendingDrafts.shift();
  player.pendingDraftEpicFlags?.shift();
  player.activePerks[perkId] = currentStacks + 1;
  player.perkHistory.push(perkId);

  invalidatePlayerStats(player);
  syncDerivedPlayerStats(player);

  sanitizePendingDrafts(player, rng);

  return true;
}

export function removePerksAboveLevel(
  player: ServerPlayer,
  newLevel: number
): void {
  const hasChampionBlessing =
    (player.championStacks ?? 0) > 0 || (player.crowns ?? 0) > 0;
  let runBoostBonusSlots = 0;
  forEachRunBoost(player, (boost) => {
    runBoostBonusSlots += boost.bonusPerkSlot ?? 0;
  });
  const legacyBonus = (hasChampionBlessing ? 1 : 0) + runBoostBonusSlots;
  const maxAllowed =
    Math.max(0, newLevel - 1) + Math.max(player.bonusPerkCount ?? 0, legacyBonus);

  while (
    player.perkHistory.length + player.pendingDrafts.length > maxAllowed &&
    player.pendingDrafts.length > 0
  ) {
    player.pendingDrafts.pop();
    player.pendingDraftEpicFlags?.pop();
  }

  while (player.perkHistory.length > maxAllowed) {
    const removedId = player.perkHistory.pop()!;
    if (player.activePerks[removedId] !== undefined) {
      player.activePerks[removedId]--;
      if (player.activePerks[removedId] <= 0) {
        delete player.activePerks[removedId];
      }
    }
  }

  resetInactivePerkStates(player);
  invalidatePlayerStats(player);
  syncDerivedPlayerStats(player);
}

export function grantChampionBlessingDraftIfEligible(
  player: ServerPlayer,
  rng: () => number = Math.random
): boolean {
  if ((player.championStacks ?? 0) <= 0 || player.championPerkGranted) {
    return false;
  }
  const prevDraftCount = player.pendingDrafts?.length ?? 0;
  grantLevelUp(player, 1, rng);
  if ((player.pendingDrafts?.length ?? 0) > prevDraftCount) {
    player.championPerkGranted = true;
    player.bonusPerkCount = (player.bonusPerkCount ?? 0) + 1;
    return true;
  }
  return false;
}

export function applyRunStartBoosts(
  player: ServerPlayer,
  rng: () => number = Math.random
): void {
  forEachRunBoost(player, (boost) => {
    boost.onRunStart?.(player, rng);
  });

  invalidatePlayerStats(player);
  syncDerivedPlayerStats(player);
  player.hp = player.maxHp;
}

export function notifyAbilityCast(
  world: CombatWorld,
  player: ServerPlayer,
  slot: 1 | 2
): void {
  const stats = getPlayerStats(player);
  forEachActivePerk(player, (_perkId, stacks, handler) => {
    handler.onAbilityCast?.({ world, player, slot, stats }, stacks);
  });
}

export function updatePassivePerks(world: CombatWorld, dt: number): void {
  if (!world.players) return;

  for (const player of world.players.values()) {
    syncDerivedPlayerStats(player);

    forEachActivePerk(player, (_perkId, stacks, handler) => {
      handler.update?.(world, player, stacks, dt);
    });

    resetInactivePerkStates(player);
  }
}

export function createPerkCombatHook(): CombatHook {
  return {
    onDamageDealt(ctx) {
      if (ctx.source && ctx.source.isPlayer) {
        const player = ctx.source as ServerPlayer;
        forEachActivePerk(player, (_perkId, stacks, handler) => {
          handler.onDamageDealt?.(ctx, stacks);
        });
      }
    },

    onDamageTaken(ctx) {
      if (ctx.target && ctx.target.isPlayer) {
        const player = ctx.target as ServerPlayer;
        forEachActivePerk(player, (_perkId, stacks, handler) => {
          handler.onDamageTaken?.(ctx, stacks);
        });
      }
    },

    onHealApplied(ctx) {
      if (ctx.source && ctx.source.isPlayer) {
        const player = ctx.source as ServerPlayer;
        forEachActivePerk(player, (_perkId, stacks, handler) => {
          handler.onHealApplied?.(ctx, stacks);
        });
      }
    },

    onKill(ctx) {
      if (ctx.killer && ctx.killer.isPlayer) {
        const player = ctx.killer as ServerPlayer;
        forEachActivePerk(player, (_perkId, stacks, handler) => {
          handler.onKill?.(ctx, stacks);
        });
      }
    },
  };
}
