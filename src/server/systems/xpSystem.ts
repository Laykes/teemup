import {
  getFlowBonuses,
  XP_CONFIG,
  levelFromXp,
  xpForLevel,
} from '../../shared/config.js';
import type { ServerEnemy, ServerPlayer } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import { getActiveMicroEventXpMultiplier } from '../microEvents/index.js';
import { isPlayerAfk } from '../playerLifecycle.js';
import { GLOBAL_XP_CONFIG } from '../../shared/talents.js';
import type { CombatHook, CombatWorld } from './combat.js';
import { grantLevelUp, removePerksAboveLevel } from './perkSystem.js';
import { applyXpRunBoosts, getPlayerStats } from './statPipeline.js';
import { applyTalentXpModifiers, awardGlobalXp } from './talentSystem.js';

export interface ServerXpOrb {
  id: string;
  x: number;
  y: number;
  value: number;
  radius: number;
  createdAt: number;
  expiresAt: number;
  droppedByPlayerId?: string;
  protectedUntil?: number;
}

export function recalculatePlayerLevel(
  player: ServerPlayer,
  rng?: () => number
): { oldLevel: number; newLevel: number } {
  const oldLevel = player.level;
  player.xp = Math.max(0, Math.round(player.xp));
  const newLevel = levelFromXp(player.xp);
  player.level = newLevel;
  player.xpToNext = xpForLevel(newLevel);

  if (newLevel > oldLevel) {
    grantLevelUp(player, newLevel - oldLevel, rng);
  } else if (newLevel < oldLevel) {
    removePerksAboveLevel(player, newLevel);
  }

  return { oldLevel, newLevel };
}

export function grantXp(
  player: ServerPlayer,
  amount: number,
  rng?: () => number
): { oldLevel: number; newLevel: number } {
  if (amount <= 0) return { oldLevel: player.level, newLevel: player.level };
  const boosted = applyXpRunBoosts(player, amount);
  const effectiveAmount = applyTalentXpModifiers(player, boosted);
  player.xp += Math.round(effectiveAmount);
  return recalculatePlayerLevel(player, rng);
}

export function handlePlayerDeathXpDrop(
  world: CombatWorld & { random?: () => number },
  player: ServerPlayer
): ServerXpOrb[] {
  const dropAmount = Math.floor(player.xp * XP_CONFIG.deathDropRatio);
  player.xp = Math.max(0, player.xp - dropAmount);
  recalculatePlayerLevel(player, () => world.random?.() ?? Math.random());
  if (dropAmount <= 0 || !world.spawnXpOrb) return [];

  const orb = world.spawnXpOrb({
    x: player.x,
    y: player.y,
    value: dropAmount,
    droppedByPlayerId: player.id,
    protectedUntil: world.time + XP_CONFIG.orbLifetimeSec,
  } as { x: number; y: number; value: number }) as ServerXpOrb;
  return [orb];
}

export function canPlayerCollectOrb(
  player: ServerPlayer,
  orb: ServerXpOrb,
  _now?: number
): boolean {
  if (player.dead) return false;
  if (orb.droppedByPlayerId && orb.droppedByPlayerId !== player.id) {
    return false;
  }
  return true;
}

export function updateXpSystem(world: GameWorld, dt: number): void {
  if (world.xpOrbs.size === 0) return;

  for (const [id, orb] of world.xpOrbs.entries()) {
    if (world.time >= orb.expiresAt) {
      world.xpOrbs.delete(id);
    }
  }

  const maxMagnetQueryRadius = XP_CONFIG.orbMagnetRadius * 4.0;
  const shareRadius = XP_CONFIG.xpShareRadius;
  const shareRadiusSq = shareRadius * shareRadius;
  const rng = () => world.random();

  for (const orb of world.xpOrbs.values()) {
    let bestPlayer: ServerPlayer | null = null;
    let bestDist = Infinity;
    let bestPickupDist = 0;

    world.playerSpatialHash.forEachInRadius(
      orb.x,
      orb.y,
      maxMagnetQueryRadius,
      (player) => {
        if (!canPlayerCollectOrb(player, orb, world.time)) return;

        const stats = getPlayerStats(player);
        const magnetRadius = XP_CONFIG.orbMagnetRadius * stats.orbMagnetRadiusMul;
        const dist = Math.hypot(player.x - orb.x, player.y - orb.y);

        if (dist <= magnetRadius && dist < bestDist) {
          bestDist = dist;
          bestPlayer = player;
          bestPickupDist =
            player.radius +
            orb.radius +
            XP_CONFIG.orbPickupRadius * stats.orbPickupRadiusMul;
        }
      }
    );

    if (bestPlayer) {
      const collector: ServerPlayer = bestPlayer;
      if (bestDist <= bestPickupDist) {
        if (orb.droppedByPlayerId) {
          grantXp(collector, orb.value, rng);
        } else {
          const globalXpAmount = Math.max(
            1,
            Math.round(orb.value * GLOBAL_XP_CONFIG.orbXpConversionRatio)
          );
          grantXp(collector, orb.value, rng);
          awardGlobalXp(collector, globalXpAmount);
          world.playerSpatialHash.forEachInRadius(
            orb.x,
            orb.y,
            shareRadius,
            (ally) => {
              if (ally.dead || ally.id === collector.id) return;
              if (isPlayerAfk(ally, world.time)) return;
              const dx = ally.x - orb.x;
              const dy = ally.y - orb.y;
              if (dx * dx + dy * dy <= shareRadiusSq) {
                grantXp(ally, orb.value, rng);
                awardGlobalXp(ally, globalXpAmount);
              }
            }
          );
        }
        world.events.push({
          type: 'xp_pickup',
          playerId: collector.id,
          x: orb.x,
          y: orb.y,
          value: orb.value,
          ...(orb.droppedByPlayerId ? { isCorpseOrb: true } : {}),
        });
        world.xpOrbs.delete(orb.id);
      } else if (bestDist > 1e-4) {
        const flowBonuses = getFlowBonuses(
          collector.flowChain ?? 0,
          Boolean(collector.flowOverdriveActive)
        );
        const moveDist =
          XP_CONFIG.orbMagnetSpeed * flowBonuses.orbMagnetSpeedMul * dt;
        orb.x += ((collector.x - orb.x) / bestDist) * Math.min(bestDist, moveDist);
        orb.y += ((collector.y - orb.y) / bestDist) * Math.min(bestDist, moveDist);
      }
    }
  }
}

export function createXpCombatHook(): CombatHook {
  return {
    onKill(ctx) {
      if (!ctx.target.isPlayer) {
        const enemy = ctx.target as ServerEnemy;
        if (enemy.xpDrop > 0) {
          const xpMul = getActiveMicroEventXpMultiplier(
            ctx.world as Partial<GameWorld>
          );
          ctx.world.spawnXpOrb?.({
            x: enemy.x,
            y: enemy.y,
            value: Math.round(enemy.xpDrop * xpMul),
          });
        }
      }
    },
  };
}
