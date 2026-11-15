import {
  BOSS_CONFIG,
  CHAMPION_MAX_STACKS,
  PERK_CONFIG,
  ROLE_CONFIGS,
} from '../../shared/config.js';
import { PERK_LIST, PERK_REGISTRY, rollPerkChoices } from '../../shared/perks.js';
import type { GameWorld, ServerPlayer } from '../gameWorld.js';
import { getPerkHandler } from '../perks/index.js';
import type { StatBlock } from '../perks/types.js';
import { registerCombatHook } from './combat.js';
import { getEffectModifiers } from './effectSystem.js';

export function getPlayerStats(player: ServerPlayer): StatBlock {
  const rawChampStacks =
    player.championStacks !== undefined && player.championStacks > 0
      ? player.championStacks
      : player.crowns ?? 0;
  const champStacks = Math.min(
    CHAMPION_MAX_STACKS,
    Math.max(0, rawChampStacks)
  );

  if (
    !player.statsDirty &&
    !player.effectsDirty &&
    player.cachedStats &&
    player.cachedStatsHp === player.hp &&
    player.cachedChampionStacks === champStacks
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

  if (player.activePerks) {
    for (const [perkId, stacks] of Object.entries(player.activePerks)) {
      if (stacks <= 0) continue;
      const handler = getPerkHandler(perkId);
      handler?.modifyStats?.(stats, stacks, player);
    }
  }

  if (champStacks > 0) {
    const champMul = 1 + BOSS_CONFIG.championBonusPerStack * champStacks;
    stats.maxHpMul *= champMul;
    stats.damageMul *= champMul;
    stats.healMul *= champMul;
  }

  if (player.activeRunBoosts?.includes('boost_xp_magnet')) {
    stats.orbMagnetRadiusMul *= 1.35;
  }

  const newMaxHp = Math.round(roleCfg.hp * stats.maxHpMul);
  const newRadius = Math.round(roleCfg.radius * stats.radiusMul * 10) / 10;
  stats.maxHp = newMaxHp;
  stats.radius = newRadius;

  if (newMaxHp > player.maxHp) {
    player.hp += newMaxHp - player.maxHp;
  } else if (newMaxHp < player.maxHp) {
    player.hp = Math.min(player.hp, newMaxHp);
  }

  player.maxHp = newMaxHp;
  player.radius = newRadius;
  player.speed = Math.round(roleCfg.speed * stats.moveSpeedMul * 100) / 100;
  stats.speed = player.speed;

  const effectMods = getEffectModifiers(player);
  stats.moveSpeedMul *= effectMods.moveSpeedMul;
  stats.attackSpeedMul *= effectMods.attackSpeedMul;
  stats.cooldownMul *= effectMods.cooldownMul;

  player.statsDirty = false;
  player.cachedStats = stats;
  player.cachedStatsHp = player.hp;
  player.cachedChampionStacks = champStacks;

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
    return;
  }

  for (let i = 0; i < player.pendingDrafts.length; ) {
    const draft = player.pendingDrafts[i];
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

    const replacements = rollPerkChoices(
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
      player.pendingDrafts.push(choices.map((c) => c.id));
    }
  }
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
  player.activePerks[perkId] = currentStacks + 1;
  player.perkHistory.push(perkId);

  invalidatePlayerStats(player);
  getPlayerStats(player);

  sanitizePendingDrafts(player, rng);

  return true;
}

export function removePerksAboveLevel(
  player: ServerPlayer,
  newLevel: number
): void {
  const hasChampionBlessing =
    (player.championStacks ?? 0) > 0 || (player.crowns ?? 0) > 0;
  const hasStarterPerkBoost = Boolean(
    player.activeRunBoosts?.includes('boost_starter_perk')
  );
  const legacyBonus =
    (hasChampionBlessing ? 1 : 0) + (hasStarterPerkBoost ? 1 : 0);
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

  invalidatePlayerStats(player);
  getPlayerStats(player);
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
  if (player.activeRunBoosts?.includes('boost_starter_perk')) {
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
      player.activePerks[picked.id] = (player.activePerks[picked.id] ?? 0) + 1;
      player.perkHistory.push(picked.id);
      player.bonusPerkCount = (player.bonusPerkCount ?? 0) + 1;
      sanitizePendingDrafts(player, rng);
    }
  }

  invalidatePlayerStats(player);
  getPlayerStats(player);
  player.hp = player.maxHp;
}

export function notifyAbilityCast(
  world: GameWorld,
  player: ServerPlayer,
  slot: 1 | 2
): void {
  const stats = getPlayerStats(player);
  if (!player.activePerks) return;

  for (const [perkId, stacks] of Object.entries(player.activePerks)) {
    if (stacks <= 0) continue;
    const handler = getPerkHandler(perkId);
    handler?.onAbilityCast?.({ world, player, slot, stats }, stacks);
  }
}

export function updatePassivePerks(world: GameWorld, dt: number): void {
  for (const player of world.players.values()) {
    getPlayerStats(player);

    if (player.activePerks) {
      for (const [perkId, stacks] of Object.entries(player.activePerks)) {
        if (stacks <= 0) continue;
        const handler = getPerkHandler(perkId);
        handler?.update?.(world, player, stacks, dt);
      }
    }

    if (!player.activePerks || Object.keys(player.activePerks).length === 0) {
      player.tetherTargetId = undefined;
    }

    if (player.isBot && player.pendingDrafts && player.pendingDrafts.length > 0) {
      if (player.botChoosePerkAt <= 0) {
        player.botChoosePerkAt = world.time + PERK_CONFIG.botChooseDelaySec;
      }

      if (world.time >= player.botChoosePerkAt) {
        const draft = player.pendingDrafts[0];
        let totalWeight = 0;
        for (const id of draft) {
          const def = PERK_REGISTRY[id];
          totalWeight +=
            def && def.role === player.role
              ? PERK_CONFIG.rolePerkWeight
              : PERK_CONFIG.genericPerkWeight;
        }

        let pickedId = draft[0];
        if (totalWeight > 0) {
          const roll = world.random() * totalWeight;
          let acc = 0;
          for (const id of draft) {
            const def = PERK_REGISTRY[id];
            acc +=
              def && def.role === player.role
                ? PERK_CONFIG.rolePerkWeight
                : PERK_CONFIG.genericPerkWeight;
            if (roll < acc) {
              pickedId = id;
              break;
            }
          }
        }

        choosePerk(player, pickedId, () => world.random());
        player.botChoosePerkAt =
          player.pendingDrafts.length > 0
            ? world.time + PERK_CONFIG.botChooseDelaySec
            : 0;
      }
    }
  }
}

export function registerPerkCombatHook(): void {
  registerCombatHook('perkSystem', {
    onDamageDealt(ctx) {
      if (ctx.source && ctx.source.isPlayer) {
        const player = ctx.source as ServerPlayer;
        if (player.activePerks) {
          for (const [perkId, stacks] of Object.entries(player.activePerks)) {
            if (stacks <= 0) continue;
            getPerkHandler(perkId)?.onDamageDealt?.(ctx, stacks);
          }
        }
      }
    },

    onDamageTaken(ctx) {
      if (ctx.target && ctx.target.isPlayer) {
        const player = ctx.target as ServerPlayer;
        if (player.activePerks) {
          for (const [perkId, stacks] of Object.entries(player.activePerks)) {
            if (stacks <= 0) continue;
            getPerkHandler(perkId)?.onDamageTaken?.(ctx, stacks);
          }
        }
      }
    },

    onHealApplied(ctx) {
      if (ctx.source && ctx.source.isPlayer) {
        const player = ctx.source as ServerPlayer;
        if (player.activePerks) {
          for (const [perkId, stacks] of Object.entries(player.activePerks)) {
            if (stacks <= 0) continue;
            getPerkHandler(perkId)?.onHealApplied?.(ctx, stacks);
          }
        }
      }
    },

    onKill(ctx) {
      if (ctx.killer && ctx.killer.isPlayer) {
        const player = ctx.killer as ServerPlayer;
        if (player.activePerks) {
          for (const [perkId, stacks] of Object.entries(player.activePerks)) {
            if (stacks <= 0) continue;
            getPerkHandler(perkId)?.onKill?.(ctx, stacks);
          }
        }
      }
    },
  });
}
