import { AOI_RADIUS, THREAT_CONFIG } from '../../shared/config.js';
import type { ServerEnemy, ServerPlayer } from '../entities.js';
import type { SpatialHash } from '../spatial/spatialHash.js';
import type { CombatHook } from './combat.js';
import { addEffect, getEffectModifiers } from './effectSystem.js';

export function addThreat(
  enemy: ServerEnemy,
  playerId: string,
  amount: number,
  now?: number
): void {
  if (amount <= 0 || enemy.dead) return;
  const prev = enemy.threatTable.get(playerId) ?? 0;
  enemy.threatTable.set(playerId, Math.round((prev + amount) * 1000) / 1000);
  if (now !== undefined) {
    enemy.lastThreatAt.set(playerId, now);
  }
}

export function applyTaunt(
  enemy: ServerEnemy,
  tankId: string,
  duration: number,
  now: number
): void {
  let maxThreat = 0;
  for (const val of enemy.threatTable.values()) {
    if (val > maxThreat) {
      maxThreat = val;
    }
  }
  const newThreat =
    maxThreat > 0
      ? Math.round(maxThreat * (1 + THREAT_CONFIG.tauntBonusRatio) * 1000) / 1000
      : THREAT_CONFIG.minTauntThreat;
  enemy.threatTable.set(
    tankId,
    Math.max(enemy.threatTable.get(tankId) ?? 0, newThreat)
  );
  enemy.lastThreatAt.set(tankId, now);

  addEffect(enemy, {
    type: 'TAUNT',
    sourceId: tankId,
    magnitude: 1,
    stacks: 1,
    expiresAt: now + duration,
    stackRule: 'REFRESH',
  });
  enemy.targetPlayerId = tankId;
}

export function decayThreat(
  enemy: ServerEnemy,
  players: ReadonlyMap<string, ServerPlayer>,
  dt: number
): void {
  if (enemy.threatTable.size === 0) return;
  const decayDistSq = THREAT_CONFIG.decayDistance * THREAT_CONFIG.decayDistance;
  for (const [playerId, threat] of enemy.threatTable.entries()) {
    const player = players.get(playerId);
    if (!player || player.dead) {
      enemy.threatTable.delete(playerId);
      enemy.lastThreatAt.delete(playerId);
      continue;
    }
    const dx = player.x - enemy.x;
    const dy = player.y - enemy.y;
    if (dx * dx + dy * dy > decayDistSq) {
      const next = threat * Math.max(0, 1 - THREAT_CONFIG.decayRatePerSec * dt);
      if (next < THREAT_CONFIG.minThreatThreshold) {
        enemy.threatTable.delete(playerId);
        enemy.lastThreatAt.delete(playerId);
      } else {
        enemy.threatTable.set(playerId, Math.round(next * 1000) / 1000);
      }
    }
  }
}

export function clearPlayerThreat(
  enemies: Iterable<ServerEnemy>,
  playerId: string
): void {
  for (const enemy of enemies) {
    enemy.threatTable.delete(playerId);
    enemy.lastThreatAt.delete(playerId);
    enemy.proximityEnteredAt.delete(playerId);
    if (enemy.targetPlayerId === playerId) {
      enemy.targetPlayerId = null;
    }
  }
}

export function selectTarget(
  enemy: ServerEnemy,
  players: ReadonlyMap<string, ServerPlayer>,
  playerSpatialHash?: SpatialHash<ServerPlayer>
): ServerPlayer | null {
  const mods = getEffectModifiers(enemy);
  if (mods.tauntTargetId) {
    const taunter = players.get(mods.tauntTargetId);
    if (taunter && !taunter.dead) {
      return taunter;
    }
  }

  let highestThreat = 0;
  let highestPlayer: ServerPlayer | null = null;
  for (const [playerId, threat] of enemy.threatTable.entries()) {
    if (threat > highestThreat) {
      const p = players.get(playerId);
      if (p && !p.dead) {
        highestThreat = threat;
        highestPlayer = p;
      }
    }
  }
  if (highestPlayer) {
    return highestPlayer;
  }

  if (playerSpatialHash) {
    let best: ServerPlayer | null = null;
    let bestDistSq = enemy.aggroRadius * enemy.aggroRadius;
    playerSpatialHash.forEachInRadius(
      enemy.x,
      enemy.y,
      enemy.aggroRadius,
      (p) => {
        if (p.dead) return;
        const dx = p.x - enemy.x;
        const dy = p.y - enemy.y;
        const dSq = dx * dx + dy * dy;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          best = p;
        }
      }
    );
    return best;
  }

  let best: ServerPlayer | null = null;
  let bestDistSq = enemy.aggroRadius * enemy.aggroRadius;
  for (const p of players.values()) {
    if (p.dead) continue;
    const dx = p.x - enemy.x;
    const dy = p.y - enemy.y;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = p;
    }
  }
  return best;
}

export function createThreatCombatHook(): CombatHook {
  const healThreatRadius = Math.max(AOI_RADIUS, THREAT_CONFIG.decayDistance);
  return {
    onDamageDealt(ctx) {
      if (ctx.source && ctx.source.isPlayer && !ctx.target.isPlayer) {
        const sourcePlayer = ctx.source as ServerPlayer;
        const targetEnemy = ctx.target as ServerEnemy;
        const dealt = ctx.hpDamage + ctx.absorbed;
        const mul =
          sourcePlayer.role === 'TANK'
            ? THREAT_CONFIG.tankDamageMultiplier
            : THREAT_CONFIG.damageMultiplier;
        addThreat(targetEnemy, sourcePlayer.id, dealt * mul, ctx.world.time);
      }
    },
    onHealApplied(ctx) {
      if (
        !ctx.source ||
        !ctx.source.isPlayer ||
        !ctx.target.isPlayer ||
        ctx.effectiveHeal <= 0
      ) {
        return;
      }

      const engagedEnemies: ServerEnemy[] = [];
      if (ctx.world.enemySpatialHash) {
        ctx.world.enemySpatialHash.forEachInRadius(
          ctx.target.x,
          ctx.target.y,
          healThreatRadius,
          (enemy) => {
            if (!enemy.dead && (enemy.threatTable.get(ctx.targetId) ?? 0) > 0) {
              engagedEnemies.push(enemy);
            }
          }
        );
      } else if (ctx.world.enemies) {
        for (const enemy of ctx.world.enemies.values()) {
          if (!enemy.dead && (enemy.threatTable.get(ctx.targetId) ?? 0) > 0) {
            engagedEnemies.push(enemy);
          }
        }
      }

      if (engagedEnemies.length > 0) {
        const totalThreat = ctx.effectiveHeal * THREAT_CONFIG.healMultiplier;
        const share = totalThreat / engagedEnemies.length;
        for (let i = 0; i < engagedEnemies.length; i++) {
          addThreat(engagedEnemies[i], ctx.sourceId, share, ctx.world.time);
        }
      }
    },
  };
}
