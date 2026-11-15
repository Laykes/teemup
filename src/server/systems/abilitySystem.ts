import { MAP_RADIUS, PERK_CONFIG, ROLE_CONFIGS } from '../../shared/config.js';
import { clampToArena } from '../../shared/sim/movement.js';
import type { GameWorld, ServerPlayer, ServerProjectile } from '../gameWorld.js';
import { applyDamage, applyHeal } from './combat.js';
import { addEffect, getEffectModifiers } from './effectSystem.js';
import { getPlayerStats, notifyAbilityCast } from './perkSystem.js';
import { applyTaunt } from './threatSystem.js';

export function updateAbilitySystem(world: GameWorld, _dt: number): void {
  const now = world.time;

  for (const player of world.players.values()) {
    if (player.dead) continue;

    const mods = getEffectModifiers(player);
    if (mods.stunned) continue;

    const stats = getPlayerStats(player);
    const input = player.lastProcessedInput;
    const cfg = ROLE_CONFIGS[player.role];

    // Hold-to-Spam Ability 1
    if (input.ability1 && now >= player.cd1Until) {
      const attackSpeedMul = Math.max(0.25, stats.attackSpeedMul);
      const cd = (cfg.ability1.cooldown * stats.cooldownMul) / attackSpeedMul;
      player.cd1Total = cd;
      player.cd1Until = now + cd;

      castAbility1(world, player);
    }

    // Hold-to-Spam Ability 2
    if (input.ability2 && now >= player.cd2Until) {
      const cd = cfg.ability2.cooldown * stats.cooldownMul;
      player.cd2Total = cd;
      player.cd2Until = now + cd;

      castAbility2(world, player);
    }
  }

  resolveProjectileHits(world);
  resolveZones(world);
}

function castAbility1(world: GameWorld, player: ServerPlayer): void {
  const now = world.time;
  const cfg = ROLE_CONFIGS[player.role].ability1;
  const stats = getPlayerStats(player);

  world.events.push({
    type: 'ability_cast',
    playerId: player.id,
    role: player.role,
    slot: 1,
    x: player.x,
    y: player.y,
    aimX: player.aimX,
    aimY: player.aimY,
  });

  const totalProjectiles = 1 + stats.extraProjectiles;

  if (player.role === 'DD') {
    const spawnOffset = player.radius + cfg.projectileRadius + 2;
    const baseAngle = Math.atan2(player.aimY, player.aimX);

    for (let i = 0; i < totalProjectiles; i++) {
      const offset = (i - (totalProjectiles - 1) / 2) * stats.projectileSpreadRad;
      const angle = baseAngle + offset;
      const dirX = Math.cos(angle);
      const dirY = Math.sin(angle);

      world.spawnProjectile({
        ownerId: player.id,
        role: 'DD',
        kind: 'DD_PLASMA',
        x: player.x + dirX * spawnOffset,
        y: player.y + dirY * spawnOffset,
        vx: dirX * cfg.projectileSpeed,
        vy: dirY * cfg.projectileSpeed,
        radius: cfg.projectileRadius,
        ttl: cfg.projectileTtl,
        isBallistic: true,
        damage: cfg.damage * stats.damageMul,
        heal: 0,
        selfHeal: 0,
        markMagnitude: 0,
        markDuration: 0,
      });
    }
  } else if (player.role === 'TANK') {
    const enemies = world.enemySpatialHash.queryCone(
      player.x,
      player.y,
      player.aimX,
      player.aimY,
      cfg.coneRange,
      cfg.coneHalfAngleRad
    );

    for (const enemy of enemies) {
      if (enemy.dead) continue;
      applyDamage(world, {
        sourceId: player.id,
        targetId: enemy.id,
        amount: cfg.damage * stats.damageMul,
        kind: 'ABILITY_1',
      });
      if (!enemy.dead && cfg.slowMagnitude > 0) {
        addEffect(enemy, {
          type: 'SLOW',
          sourceId: player.id,
          magnitude: cfg.slowMagnitude,
          stacks: 1,
          expiresAt: now + cfg.slowDuration,
          stackRule: 'REFRESH',
        });
      }
    }

    world.spawnZone({
      ownerId: player.id,
      kind: 'TANK_SHOCKWAVE',
      x: player.x,
      y: player.y,
      radius: cfg.coneRange,
      duration: 0.22,
      damage: 0,
      triggered: true,
      dirX: player.aimX,
      dirY: player.aimY,
      angleRad: cfg.coneHalfAngleRad * 2,
    });
  } else if (player.role === 'HEAL') {
    const spawnOffset = player.radius + cfg.projectileRadius + 2;
    const baseAngle = Math.atan2(player.aimY, player.aimX);

    for (let i = 0; i < totalProjectiles; i++) {
      const offset = (i - (totalProjectiles - 1) / 2) * stats.projectileSpreadRad;
      const angle = baseAngle + offset;
      const dirX = Math.cos(angle);
      const dirY = Math.sin(angle);

      world.spawnProjectile({
        ownerId: player.id,
        role: 'HEAL',
        kind: 'HEAL_BOLT',
        x: player.x + dirX * spawnOffset,
        y: player.y + dirY * spawnOffset,
        vx: dirX * cfg.projectileSpeed,
        vy: dirY * cfg.projectileSpeed,
        radius: cfg.projectileRadius,
        ttl: cfg.projectileTtl,
        isBallistic: !stats.projectileHoming,
        homing: stats.projectileHoming,
        bouncesRemaining: stats.projectileBounceCount,
        damage: cfg.damage * stats.damageMul,
        heal: cfg.heal * stats.healMul,
        selfHeal: cfg.selfHeal * stats.healMul,
        markMagnitude: cfg.markMagnitude,
        markDuration: cfg.markDuration,
      });
    }
  }

  notifyAbilityCast(world, player, 1);
}

function castAbility2(world: GameWorld, player: ServerPlayer): void {
  const now = world.time;
  const cfg = ROLE_CONFIGS[player.role].ability2;
  const stats = getPlayerStats(player);

  world.events.push({
    type: 'ability_cast',
    playerId: player.id,
    role: player.role,
    slot: 2,
    x: player.x,
    y: player.y,
    aimX: player.aimX,
    aimY: player.aimY,
  });

  if (player.role === 'DD') {
    // Drop exploding shadow mine at starting point
    world.spawnZone({
      ownerId: player.id,
      kind: 'DD_SHADOW_MINE',
      x: player.x,
      y: player.y,
      radius: cfg.radius * stats.mineRadiusMul,
      duration: cfg.mineDelay,
      damage: cfg.damage * stats.damageMul,
      triggered: false,
    });

    // Apply dash impulse along movement direction (or aim direction if standing still)
    const input = player.lastProcessedInput;
    let dirX = input.moveX;
    let dirY = input.moveY;
    const moveLen = Math.hypot(dirX, dirY);
    if (moveLen > 0.1) {
      dirX /= moveLen;
      dirY /= moveLen;
    } else {
      dirX = player.aimX;
      dirY = player.aimY;
    }

    player.dashVx = dirX * cfg.dashSpeed;
    player.dashVy = dirY * cfg.dashSpeed;
    player.dashUntil = now + cfg.dashDuration;
  } else if (player.role === 'TANK') {
    addEffect(player, {
      type: 'SHIELD',
      sourceId: player.id,
      magnitude: cfg.shieldAmount * stats.shieldMul,
      stacks: 1,
      expiresAt: now + cfg.shieldDuration,
      stackRule: 'REFRESH',
    });

    const tauntRadius = cfg.radius * stats.tauntRadiusMul;
    const pullDistMax = cfg.pullDistance * stats.pullDistanceMul;

    const enemies = world.enemySpatialHash.queryRadius(
      player.x,
      player.y,
      tauntRadius
    );

    for (const enemy of enemies) {
      if (enemy.dead) continue;

      // Magnetic pull toward the Tank
      const dx = player.x - enemy.x;
      const dy = player.y - enemy.y;
      const dist = Math.hypot(dx, dy);
      const minStopDist = player.radius + enemy.radius + 6;
      if (dist > minStopDist) {
        const pull = Math.min(pullDistMax, dist - minStopDist);
        const nx = dx / dist;
        const ny = dy / dist;
        const clamped = clampToArena(
          enemy.x + nx * pull,
          enemy.y + ny * pull,
          enemy.radius,
          MAP_RADIUS
        );
        enemy.x = clamped.x;
        enemy.y = clamped.y;
      }

      applyTaunt(enemy, player.id, cfg.tauntDuration, now);

      applyDamage(world, {
        sourceId: player.id,
        targetId: enemy.id,
        amount: cfg.damage * stats.damageMul,
        kind: 'ABILITY_2',
      });
    }

    world.spawnZone({
      ownerId: player.id,
      kind: 'TANK_TAUNT_NOVA',
      x: player.x,
      y: player.y,
      radius: tauntRadius,
      duration: 0.35,
      damage: 0,
      triggered: true,
    });
  } else if (player.role === 'HEAL') {
    const allies = world.playerSpatialHash.queryRadius(
      player.x,
      player.y,
      cfg.radius
    );

    for (const ally of allies) {
      if (ally.dead) continue;
      applyHeal(world, {
        sourceId: player.id,
        targetId: ally.id,
        amount: cfg.heal * stats.healMul,
      });
      addEffect(ally, {
        type: 'OVERCHARGE',
        sourceId: player.id,
        magnitude: cfg.overchargeAttackSpeedBonus,
        stacks: 1,
        expiresAt: now + cfg.overchargeDuration,
        stackRule: 'REFRESH',
      });
    }

    world.spawnZone({
      ownerId: player.id,
      kind: 'HEAL_OVERCHARGE_NOVA',
      x: player.x,
      y: player.y,
      radius: cfg.radius,
      duration: 0.4,
      damage: 0,
      triggered: true,
    });
  }

  notifyAbilityCast(world, player, 2);
}

function findBounceTarget(
  world: GameWorld,
  proj: ServerProjectile
): { x: number; y: number } | null {
  const radius = PERK_CONFIG.healMultiboltBounceRadius;
  let nearest: { x: number; y: number } | null = null;
  let nearestDistSq = Infinity;

  const nearbyPlayers = world.playerSpatialHash.queryRadius(
    proj.x,
    proj.y,
    radius
  );
  for (const p of nearbyPlayers) {
    if (p.dead || p.id === proj.ownerId || proj.hitTargetIds?.has(p.id)) continue;
    if (p.hp >= p.maxHp) continue;
    const dx = p.x - proj.x;
    const dy = p.y - proj.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < nearestDistSq) {
      nearestDistSq = distSq;
      nearest = p;
    }
  }

  const nearbyEnemies = world.enemySpatialHash.queryRadius(
    proj.x,
    proj.y,
    radius
  );
  for (const e of nearbyEnemies) {
    if (e.dead || proj.hitTargetIds?.has(e.id)) continue;
    const dx = e.x - proj.x;
    const dy = e.y - proj.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < nearestDistSq) {
      nearestDistSq = distSq;
      nearest = e;
    }
  }

  return nearest;
}

function resolveProjectileHits(world: GameWorld): void {
  const now = world.time;

  for (const [id, proj] of world.projectiles.entries()) {
    if (!proj.hitTargetIds) {
      proj.hitTargetIds = new Set<string>();
    }

    if (proj.kind === 'HEAL_BOLT') {
      // Check allied players first
      const nearPlayers = world.playerSpatialHash.queryRadius(
        proj.x,
        proj.y,
        proj.radius
      );
      let hitAlly = false;
      for (const ally of nearPlayers) {
        if (
          ally.id === proj.ownerId ||
          ally.dead ||
          proj.hitTargetIds.has(ally.id)
        ) {
          continue;
        }

        proj.hitTargetIds.add(ally.id);

        applyHeal(world, {
          sourceId: proj.ownerId,
          targetId: ally.id,
          amount: proj.heal,
        });
        if (proj.selfHeal > 0) {
          applyHeal(world, {
            sourceId: proj.ownerId,
            targetId: proj.ownerId,
            amount: proj.selfHeal,
          });
        }

        if ((proj.bouncesRemaining ?? 0) > 0) {
          proj.bouncesRemaining!--;
          const bounceTarget = findBounceTarget(world, proj);
          if (bounceTarget) {
            proj.expiresAt = now + 0.85;
            const dx = bounceTarget.x - proj.x;
            const dy = bounceTarget.y - proj.y;
            const dist = Math.hypot(dx, dy);
            const speed = Math.hypot(proj.vx, proj.vy);
            if (dist > 1e-4) {
              proj.vx = (dx / dist) * speed;
              proj.vy = (dy / dist) * speed;
            }
          } else {
            world.destroyProjectile(id);
          }
        } else {
          world.destroyProjectile(id);
        }

        hitAlly = true;
        break;
      }
      if (hitAlly) continue;
    }

    // Check enemies
    const nearEnemies = world.enemySpatialHash.queryRadius(
      proj.x,
      proj.y,
      proj.radius
    );
    for (const enemy of nearEnemies) {
      if (enemy.dead || proj.hitTargetIds.has(enemy.id)) continue;

      proj.hitTargetIds.add(enemy.id);

      if (proj.kind === 'HEAL_BOLT' && proj.markMagnitude > 0) {
        addEffect(enemy, {
          type: 'MARK',
          sourceId: proj.ownerId,
          magnitude: proj.markMagnitude,
          stacks: 1,
          expiresAt: now + proj.markDuration,
          stackRule: 'REFRESH',
        });
      }

      applyDamage(world, {
        sourceId: proj.ownerId,
        targetId: enemy.id,
        amount: proj.damage,
        kind: 'ABILITY_1',
      });

      if (proj.kind === 'HEAL_BOLT' && (proj.bouncesRemaining ?? 0) > 0) {
        proj.bouncesRemaining!--;
        const bounceTarget = findBounceTarget(world, proj);
        if (bounceTarget) {
          proj.expiresAt = now + 0.85;
          const dx = bounceTarget.x - proj.x;
          const dy = bounceTarget.y - proj.y;
          const dist = Math.hypot(dx, dy);
          const speed = Math.hypot(proj.vx, proj.vy);
          if (dist > 1e-4) {
            proj.vx = (dx / dist) * speed;
            proj.vy = (dy / dist) * speed;
          }
        } else {
          world.destroyProjectile(id);
        }
      } else {
        world.destroyProjectile(id);
      }
      break;
    }
  }
}

function resolveZones(world: GameWorld): void {
  const now = world.time;

  for (const [id, zone] of world.zones.entries()) {
    if (now >= zone.expiresAt) {
      if (zone.kind === 'DD_SHADOW_MINE' && !zone.triggered) {
        zone.triggered = true;
        world.events.push({
          type: 'zone_detonate',
          kind: zone.kind,
          x: zone.x,
          y: zone.y,
          radius: zone.radius,
        });
        const enemies = world.enemySpatialHash.queryRadius(
          zone.x,
          zone.y,
          zone.radius
        );
        for (const enemy of enemies) {
          if (enemy.dead) continue;
          applyDamage(world, {
            sourceId: zone.ownerId,
            targetId: enemy.id,
            amount: zone.damage,
            kind: 'ABILITY_2',
          });
        }
      } else if (zone.kind === 'HAZARD_ZONE' && !zone.triggered) {
        zone.triggered = true;
        if (zone.damage > 0) {
          world.events.push({
            type: 'zone_detonate',
            kind: zone.kind,
            variant: zone.variant,
            x: zone.x,
            y: zone.y,
            radius: zone.radius,
          });
          const players = world.playerSpatialHash.queryRadius(
            zone.x,
            zone.y,
            zone.radius
          );
          for (const player of players) {
            if (player.dead) continue;
            applyDamage(world, {
              sourceId: zone.ownerId,
              targetId: player.id,
              amount: zone.damage,
              kind: 'ZONE',
            });
          }
        }
      }
      world.zones.delete(id);
    }
  }
}
