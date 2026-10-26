import { XP_CONFIG, levelFromXp, xpForLevel } from '../../shared/config.js';
import type { GameWorld, ServerEnemy, ServerPlayer } from '../gameWorld.js';
import { registerCombatHook } from './combat.js';
import {
  getPlayerStats,
  grantLevelUp,
  removePerksAboveLevel,
} from './perkSystem.js';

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
  const effectiveAmount = player.activeRunBoosts?.includes('boost_xp_magnet')
    ? amount * 1.15
    : amount;
  player.xp += Math.round(effectiveAmount);
  return recalculatePlayerLevel(player, rng);
}

export function handlePlayerDeathXpDrop(
  world: GameWorld,
  player: ServerPlayer
): ServerXpOrb[] {
  const dropAmount = Math.floor(player.xp * XP_CONFIG.deathDropRatio);
  player.xp = Math.max(0, player.xp - dropAmount);
  recalculatePlayerLevel(player, () => world.random());
  if (dropAmount <= 0) return [];

  const orb = world.spawnXpOrb({
    x: player.x,
    y: player.y,
    value: dropAmount,
    droppedByPlayerId: player.id,
    protectedUntil: world.time + XP_CONFIG.orbLifetimeSec,
  });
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
  for (const [id, orb] of world.xpOrbs.entries()) {
    if (world.time >= orb.expiresAt) {
      world.xpOrbs.delete(id);
    }
  }

  const maxMagnetQueryRadius = XP_CONFIG.orbMagnetRadius * 2.5;
  const shareRadiusSq = XP_CONFIG.xpShareRadius * XP_CONFIG.xpShareRadius;

  for (const orb of world.xpOrbs.values()) {
    const candidates = world.playerSpatialHash.queryRadius(
      orb.x,
      orb.y,
      maxMagnetQueryRadius
    );
    let bestPlayer: ServerPlayer | null = null;
    let bestDist = Infinity;
    let bestPickupDist = 0;

    for (const player of candidates) {
      if (!canPlayerCollectOrb(player, orb, world.time)) continue;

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

    if (bestPlayer) {
      if (bestDist <= bestPickupDist) {
        if (orb.droppedByPlayerId) {
          grantXp(bestPlayer, orb.value, () => world.random());
        } else {
          for (const ally of world.players.values()) {
            if (ally.dead) continue;
            const dx = ally.x - orb.x;
            const dy = ally.y - orb.y;
            if (
              ally.id === bestPlayer.id ||
              dx * dx + dy * dy <= shareRadiusSq
            ) {
              grantXp(ally, orb.value, () => world.random());
            }
          }
        }
        world.xpOrbs.delete(orb.id);
      } else if (bestDist > 1e-4) {
        const moveDist = XP_CONFIG.orbMagnetSpeed * dt;
        orb.x += ((bestPlayer.x - orb.x) / bestDist) * Math.min(bestDist, moveDist);
        orb.y += ((bestPlayer.y - orb.y) / bestDist) * Math.min(bestDist, moveDist);
      }
    }
  }
}

export function registerXpCombatHook(): void {
  registerCombatHook('xpSystem', {
    onKill(ctx) {
      if (!ctx.target.isPlayer) {
        const enemy = ctx.target as unknown as ServerEnemy;
        const gw = ctx.world as unknown as {
          spawnXpOrb?: (params: {
            x: number;
            y: number;
            value: number;
          }) => ServerXpOrb;
        };
        if (enemy.xpDrop > 0 && typeof gw.spawnXpOrb === 'function') {
          gw.spawnXpOrb({
            x: enemy.x,
            y: enemy.y,
            value: enemy.xpDrop,
          });
        }
      }
    },
  });
}

registerXpCombatHook();
