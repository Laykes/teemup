import {
  BOSS_CONFIG,
  CHAMPION_MAX_STACKS,
  getFlowBonuses,
  getFlowTier,
  ROLE_CONFIGS,
} from '../../shared/config.js';
import { PERK_LIST } from '../../shared/perks.js';
import type { ServerPlayer } from '../entities.js';
import { getPerkHandler } from '../perks/index.js';
import type { PerkHandler, StatBlock } from '../perks/types.js';
import { getEffectModifiers } from './effectSystem.js';
import { applyTalentStatModifiers } from './talentSystem.js';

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

export function hasHpDependentPerk(player: ServerPlayer): boolean {
  if (!player.activePerks) return false;
  for (const [perkId, stacks] of Object.entries(player.activePerks)) {
    if (stacks <= 0) continue;
    if (getPerkHandler(perkId)?.dependsOnHp) {
      return true;
    }
  }
  return false;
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
  const effectsVersion = player.effectsVersion ?? 0;
  const hpDependent = hasHpDependentPerk(player);

  if (
    !player.statsDirty &&
    player.cachedStats &&
    player.cachedStatsEffectsVersion === effectsVersion &&
    (!hpDependent || player.cachedStatsHp === player.hp) &&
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

  applyTalentStatModifiers(player, stats);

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
  player.cachedStatsEffectsVersion = effectsVersion;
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
