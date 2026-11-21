import { PERK_CONFIG } from '../../shared/config.js';
import {
  PERK_REGISTRY,
  rollEpicPerkChoices,
  rollPerkChoices,
} from '../../shared/perks.js';
import type { ServerPlayer } from '../entities.js';
import { getPerkHandler } from '../perks/index.js';
import type { CombatHook, CombatWorld } from './combat.js';
import {
  applyXpRunBoosts,
  forEachActivePerk,
  forEachRunBoost,
  getPlayerStats,
  invalidatePlayerStats,
  RUN_BOOST_HANDLERS,
  type RunBoostHandler,
  syncDerivedPlayerStats,
} from './statPipeline.js';

export {
  applyXpRunBoosts,
  forEachActivePerk,
  forEachRunBoost,
  getPlayerStats,
  invalidatePlayerStats,
  RUN_BOOST_HANDLERS,
  type RunBoostHandler,
  syncDerivedPlayerStats,
};

export function resetAllPerkStates(player: ServerPlayer): void {
  if (!player.perkState) {
    player.perkState = {};
    player.tetherTargetId = undefined;
    return;
  }
  for (const perkId of Object.keys(player.perkState)) {
    getPerkHandler(perkId)?.resetState?.(player);
    delete player.perkState[perkId];
  }
  player.tetherTargetId = undefined;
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

export function sanitizePendingDrafts(
  player: ServerPlayer,
  rng: () => number = Math.random
): void {
  if (!player.pendingDrafts || player.pendingDrafts.length === 0) {
    return;
  }

  for (let i = 0; i < player.pendingDrafts.length; ) {
    const draft = player.pendingDrafts[i];
    const validIds = draft.choices.filter((id) => {
      const def = PERK_REGISTRY[id];
      return Boolean(def && (player.activePerks[id] ?? 0) < def.maxStacks);
    });

    if (validIds.length === draft.choices.length) {
      i++;
      continue;
    }

    const simulatedPerks: Record<string, number> = { ...player.activePerks };
    for (const keepId of validIds) {
      simulatedPerks[keepId] =
        PERK_REGISTRY[keepId]?.maxStacks ?? (simulatedPerks[keepId] ?? 0) + 1;
    }

    const rollFn = draft.isEpic ? rollEpicPerkChoices : rollPerkChoices;
    const replacements = rollFn(
      player.role,
      simulatedPerks,
      rng,
      PERK_CONFIG.draftChoicesCount - validIds.length
    );
    const updatedChoices = [...validIds, ...replacements.map((c) => c.id)];

    if (updatedChoices.length > 0) {
      player.pendingDrafts[i] = {
        choices: updatedChoices,
        isEpic: draft.isEpic,
      };
      i++;
    } else {
      player.pendingDrafts.splice(i, 1);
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
  sanitizePendingDrafts(player, rng);
  for (let i = 0; i < count; i++) {
    const choices = rollPerkChoices(player.role, player.activePerks, rng);
    if (choices.length > 0) {
      player.pendingDrafts.push({
        choices: choices.map((c) => c.id),
        isEpic: false,
      });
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
  sanitizePendingDrafts(player, rng);

  const epicOnly = Boolean(options.epicOnly);
  const choices = epicOnly
    ? rollEpicPerkChoices(player.role, player.activePerks, rng)
    : rollPerkChoices(player.role, player.activePerks, rng);

  if (choices.length === 0) {
    return false;
  }

  player.pendingDrafts.push({
    choices: choices.map((c) => c.id),
    isEpic: epicOnly,
  });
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
  if (!currentDraft.choices.includes(perkId)) {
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
  sanitizePendingDrafts(player, rng);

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
