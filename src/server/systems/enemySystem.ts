import {
  ENEMY_ARCHETYPES,
  MAP_RADIUS,
  SCALING_CONFIG,
  isExcludedFromPopulation,
} from '../../shared/config.js';
import { clampToArena } from '../../shared/sim/movement.js';
import { syncBossShieldState } from '../boss/attacks/coreShieldPylons.js';
import type { ServerEnemy } from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import { applyDamage } from './combat.js';
import { getEffectModifiers } from './effectSystem.js';
import { decayThreat, selectTarget } from './threatSystem.js';

export function calculateScalingMultiplier(participants: number): number {
  return 1 + Math.max(0, participants - 1) * SCALING_CONFIG.perParticipant;
}

export function applyScaleToEnemy(enemy: ServerEnemy): void {
  const mul = calculateScalingMultiplier(enemy.activeParticipants);
  const hpRatio = enemy.maxHp > 0 ? enemy.hp / enemy.maxHp : 1;
  enemy.maxHp = Math.round(enemy.baseMaxHp * mul);
  enemy.hp = Math.max(1, Math.min(enemy.maxHp, Math.round(enemy.maxHp * hpRatio)));
  enemy.damage = Math.round(enemy.baseDamage * mul * 100) / 100;
}

export function updateEnemyScaling(
  world: GameWorld,
  enemy: ServerEnemy,
  _dt: number
): void {
  if (enemy.tier === 'SMALL') return;

  const nearbyPlayers = world.playerSpatialHash.queryRadius(
    enemy.x,
    enemy.y,
    SCALING_CONFIG.proximityRadius
  );
  const seenIds = new Set<string>();
  for (const p of nearbyPlayers) {
    if (p.dead) continue;
    seenIds.add(p.id);
    if (!enemy.proximityEnteredAt.has(p.id)) {
      enemy.proximityEnteredAt.set(p.id, world.time);
    }
  }
  for (const pid of enemy.proximityEnteredAt.keys()) {
    if (!seenIds.has(pid)) {
      enemy.proximityEnteredAt.delete(pid);
    }
  }

  if (enemy.threatTable.size === 0) {
    if (
      enemy.activeParticipants !== 1 ||
      enemy.maxHp !== enemy.baseMaxHp ||
      enemy.hp !== enemy.baseMaxHp ||
      enemy.damage !== enemy.baseDamage
    ) {
      enemy.activeParticipants = 1;
      enemy.belowParticipantSince = null;
      enemy.maxHp = enemy.baseMaxHp;
      enemy.hp = enemy.baseMaxHp;
      enemy.damage = enemy.baseDamage;
    }
    return;
  }

  let participants = 0;
  for (const player of world.players.values()) {
    if (player.dead) continue;
    const lastThreat = enemy.lastThreatAt.get(player.id);
    const inThreatWindow =
      (enemy.threatTable.get(player.id) ?? 0) > 0 ||
      (lastThreat !== undefined &&
        world.time - lastThreat <= SCALING_CONFIG.participantWindowSec);
    const enteredAt = enemy.proximityEnteredAt.get(player.id);
    const inProximityDwell =
      enteredAt !== undefined &&
      world.time - enteredAt >= SCALING_CONFIG.proximityDwellSec;

    if (inThreatWindow || inProximityDwell) {
      participants += player.isBot ? SCALING_CONFIG.botScalingWeight : 1;
    }
  }

  const targetParticipants = Math.max(1, participants);
  if (targetParticipants > enemy.activeParticipants) {
    enemy.activeParticipants = targetParticipants;
    enemy.belowParticipantSince = null;
    applyScaleToEnemy(enemy);
  } else if (targetParticipants < enemy.activeParticipants) {
    if (enemy.belowParticipantSince === null) {
      enemy.belowParticipantSince = world.time;
    } else if (
      world.time - enemy.belowParticipantSince >=
      SCALING_CONFIG.scaleDownDelaySec
    ) {
      enemy.activeParticipants = targetParticipants;
      enemy.belowParticipantSince = null;
      applyScaleToEnemy(enemy);
    }
  } else {
    enemy.belowParticipantSince = null;
  }
}

export function updateEnemySystem(world: GameWorld, dt: number): void {
  const now = world.time;

  for (const [id, enemy] of world.enemies.entries()) {
    if (enemy.dead || enemy.hp <= 0) {
      if (ENEMY_ARCHETYPES[enemy.archetypeId]?.bossPart) {
        world.bossState?.pylonIds.delete(id);
        syncBossShieldState(world);
      }
      world.enemies.delete(id);
    }
  }

  for (const [archId, targetCount] of world.targetArchetypeCounts.entries()) {
    let count = 0;
    for (const enemy of world.enemies.values()) {
      if (!enemy.dead && enemy.archetypeId === archId) {
        count++;
      }
    }
    while (count < targetCount) {
      world.spawnEnemy(archId);
      count++;
    }
  }

  for (const enemy of world.enemies.values()) {
    if (enemy.dead) continue;
    if (isExcludedFromPopulation(enemy)) continue;

    decayThreat(enemy, world.players, dt);
    updateEnemyScaling(world, enemy, dt);

    const mods = getEffectModifiers(enemy);
    if (mods.stunned) {
      enemy.vx = 0;
      enemy.vy = 0;
      continue;
    }

    if (enemy.castUntil > now) {
      enemy.vx = 0;
      enemy.vy = 0;
      continue;
    } else {
      enemy.castUntil = 0;
      enemy.castDuration = 0;
    }

    const target = selectTarget(enemy, world.players, world.playerSpatialHash);
    enemy.targetPlayerId = target ? target.id : null;

    if (target) {
      const dx = target.x - enemy.x;
      const dy = target.y - enemy.y;
      const dist = Math.hypot(dx, dy);

      const specialReach = Math.max(
        enemy.attackRange + enemy.radius + target.radius + 40,
        enemy.specialRadius * 1.6
      );

      if (
        enemy.specialKind !== 'NONE' &&
        now >= enemy.nextSpecialAt &&
        dist <= specialReach
      ) {
        enemy.nextSpecialAt = now + enemy.specialCooldown;
        enemy.castDuration = Math.max(0.8, enemy.telegraphDuration);
        enemy.castUntil = now + enemy.castDuration;
        enemy.vx = 0;
        enemy.vy = 0;

        const zoneX = enemy.specialKind === 'CLEAVE' ? enemy.x : target.x;
        const zoneY = enemy.specialKind === 'CLEAVE' ? enemy.y : target.y;
        const scaledSpecialDamage = Math.round(
          enemy.specialDamage * calculateScalingMultiplier(enemy.activeParticipants)
        );

        world.spawnZone({
          ownerId: enemy.id,
          kind: 'HAZARD_ZONE',
          variant: enemy.specialKind === 'CLEAVE' ? 'ENEMY_CLEAVE' : 'ENEMY_HAZARD',
          x: zoneX,
          y: zoneY,
          radius: enemy.specialRadius,
          duration: enemy.castDuration,
          damage: scaledSpecialDamage,
          triggered: false,
        });
        continue;
      }

      const minStopDist = enemy.radius + target.radius + 2;
      if (dist > minStopDist && dist > 1e-4) {
        const effSpeed = enemy.speed * Math.max(0, mods.moveSpeedMul);
        enemy.vx = (dx / dist) * effSpeed;
        enemy.vy = (dy / dist) * effSpeed;
        const clamped = clampToArena(
          enemy.x + enemy.vx * dt,
          enemy.y + enemy.vy * dt,
          enemy.radius,
          MAP_RADIUS
        );
        enemy.x = clamped.x;
        enemy.y = clamped.y;
      } else {
        enemy.vx = 0;
        enemy.vy = 0;
      }

      const attackReach = enemy.radius + target.radius + enemy.attackRange;
      if (dist <= attackReach && now >= enemy.nextAttackAt) {
        enemy.nextAttackAt = now + enemy.attackCooldown;
        applyDamage(world, {
          sourceId: enemy.id,
          targetId: target.id,
          amount: enemy.damage,
          kind: 'ENEMY_MELEE',
        });
      }
    } else {
      const distFromCenter = Math.hypot(enemy.x, enemy.y) || 1;
      const tx = -enemy.y / distFromCenter;
      const ty = enemy.x / distFromCenter;
      const patrolSpeed = enemy.speed * 0.35 * Math.max(0, mods.moveSpeedMul);
      enemy.vx = tx * patrolSpeed;
      enemy.vy = ty * patrolSpeed;
      const clamped = clampToArena(
        enemy.x + enemy.vx * dt,
        enemy.y + enemy.vy * dt,
        enemy.radius,
        MAP_RADIUS
      );
      enemy.x = clamped.x;
      enemy.y = clamped.y;
    }
  }
}
