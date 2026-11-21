import { MAP_RADIUS } from '../../shared/config.js';
import { clampToArena, stepMovement } from '../../shared/sim/movement.js';
import type { GameWorld } from '../gameWorld.js';
import { PROJECTILE_BEHAVIORS } from './abilitySystem.js';
import { getEffectModifiers } from './effectSystem.js';
import { syncDerivedPlayerStats } from './statPipeline.js';

export function updateMovementSystem(world: GameWorld, dt: number): void {
  const now = world.time;

  for (const player of world.players.values()) {
    if (player.dead) continue;

    syncDerivedPlayerStats(player);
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
    PROJECTILE_BEHAVIORS[proj.kind].onTick?.(world, proj, dt);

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
