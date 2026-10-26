import { MAP_RADIUS, PERK_CONFIG } from '../../shared/config.js';
import { clampToArena, stepMovement } from '../../shared/sim/movement.js';
import type { GameWorld } from '../gameWorld.js';
import { getEffectModifiers } from './effectSystem.js';
import { getPlayerStats } from './perkSystem.js';

export function updateMovementSystem(world: GameWorld, dt: number): void {
  const now = world.time;

  for (const player of world.players.values()) {
    if (player.dead) continue;

    getPlayerStats(player);
    const mods = getEffectModifiers(player);
    const input = player.lastProcessedInput;
    player.aimX = input.aimX;
    player.aimY = input.aimY;

    stepMovement(player, {
      moveX: input.moveX,
      moveY: input.moveY,
      baseSpeed: player.speed,
      moveSpeedMul: mods.moveSpeedMul,
      dt,
      now,
      mapRadius: MAP_RADIUS,
      stunned: mods.stunned,
    });
  }

  for (const [id, proj] of world.projectiles.entries()) {
    if (proj.homing) {
      const homingRadius = PERK_CONFIG.healMultiboltHomingRadius;
      let nearestTarget: { x: number; y: number } | null = null;
      let nearestDistSq = Infinity;

      const nearAllies = world.playerSpatialHash.queryRadius(
        proj.x,
        proj.y,
        homingRadius
      );
      for (const p of nearAllies) {
        if (
          p.dead ||
          p.id === proj.ownerId ||
          proj.hitTargetIds?.has(p.id) ||
          p.hp >= p.maxHp
        ) {
          continue;
        }
        const dx = p.x - proj.x;
        const dy = p.y - proj.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < nearestDistSq) {
          nearestDistSq = distSq;
          nearestTarget = p;
        }
      }

      const nearEnemies = world.enemySpatialHash.queryRadius(
        proj.x,
        proj.y,
        homingRadius
      );
      for (const e of nearEnemies) {
        if (e.dead || proj.hitTargetIds?.has(e.id)) continue;
        const dx = e.x - proj.x;
        const dy = e.y - proj.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < nearestDistSq) {
          nearestDistSq = distSq;
          nearestTarget = e;
        }
      }

      if (nearestTarget) {
        const curAngle = Math.atan2(proj.vy, proj.vx);
        const targetAngle = Math.atan2(
          nearestTarget.y - proj.y,
          nearestTarget.x - proj.x
        );
        let diff = Math.atan2(
          Math.sin(targetAngle - curAngle),
          Math.cos(targetAngle - curAngle)
        );
        const maxTurn = PERK_CONFIG.healMultiboltHomingTurnRateRadPerSec * dt;
        if (diff > maxTurn) diff = maxTurn;
        else if (diff < -maxTurn) diff = -maxTurn;

        const newAngle = curAngle + diff;
        const speed = Math.hypot(proj.vx, proj.vy);
        proj.vx = Math.cos(newAngle) * speed;
        proj.vy = Math.sin(newAngle) * speed;
      }
    }

    proj.x += proj.vx * dt;
    proj.y += proj.vy * dt;

    const distSq = proj.x * proj.x + proj.y * proj.y;
    const outOfBounds = distSq > MAP_RADIUS * MAP_RADIUS;
    if (now >= proj.expiresAt || outOfBounds) {
      world.destroyProjectile(id);
    }
  }

  // Gentle soft separation between enemies and Arena clamping
  for (const enemy of world.enemies.values()) {
    if (enemy.dead) continue;
    const clamped = clampToArena(enemy.x, enemy.y, enemy.radius, MAP_RADIUS);
    enemy.x = clamped.x;
    enemy.y = clamped.y;
  }
}
