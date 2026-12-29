import {
  BOSS_ATTACK_CONFIG,
  MAP_RADIUS,
  PERK_CONFIG,
  ROLE_CONFIGS,
} from '../../shared/config.js';
import {
  isPointInZone,
  isShapedHazardVariant,
} from '../../shared/sim/zoneGeometry.js';
import {
  clampToArena,
  computeDashImpulse,
} from '../../shared/sim/movement.js';
import type { ProjectileKind, Role, ZoneKind } from '../../shared/types.js';
import type {
  ServerEnemy,
  ServerPlayer,
  ServerProjectile,
  ServerZone,
  SpawnProjectileParams,
} from '../entities.js';
import type { GameWorld } from '../gameWorld.js';
import type { StatBlock } from '../perks/types.js';
import { applyDamage, applyHeal } from './combat.js';
import { addEffect, getEffectModifiers } from './effectSystem.js';
import { notifyTankTauntFlow } from './flowSystem.js';
import { notifyAbilityCast } from './perkSystem.js';
import { getPlayerStats } from './statPipeline.js';
import { applyTaunt } from './threatSystem.js';

export interface RoleKit {
  castAbility1(
    world: GameWorld,
    player: ServerPlayer,
    stats: StatBlock,
    now: number
  ): void;
  castAbility2(
    world: GameWorld,
    player: ServerPlayer,
    stats: StatBlock,
    now: number
  ): void;
}

export interface ProjectileBehavior {
  canHitAllies: boolean;
  canBounce: boolean;
  onTick?(world: GameWorld, proj: ServerProjectile, dt: number): void;
  onHitAlly?(
    world: GameWorld,
    proj: ServerProjectile,
    ally: ServerPlayer,
    now: number
  ): void;
  onHitEnemy?(
    world: GameWorld,
    proj: ServerProjectile,
    enemy: ServerEnemy,
    now: number
  ): void;
}

export interface ZoneBehavior {
  maxPerOwner?: number;
  defaultTickInterval?: number;
  onTick?(world: GameWorld, zone: ServerZone, now: number): void;
  onExpire?(world: GameWorld, zone: ServerZone): void;
}

/** Finds nearest injured ally or enemy within `searchRadius` not yet hit by `proj`. */
export function findNearestProjectileTarget(
  world: GameWorld,
  proj: ServerProjectile,
  searchRadius: number
): { x: number; y: number } | null {
  let nearest: { x: number; y: number } | null = null;
  let nearestDistSq = Infinity;

  const nearbyPlayers = world.playerSpatialHash.queryRadius(
    proj.x,
    proj.y,
    searchRadius
  );
  for (const p of nearbyPlayers) {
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
      nearest = p;
    }
  }

  const nearbyEnemies = world.enemySpatialHash.queryRadius(
    proj.x,
    proj.y,
    searchRadius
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

function steerProjectileHoming(
  world: GameWorld,
  proj: ServerProjectile,
  dt: number
): void {
  const nearestTarget = findNearestProjectileTarget(
    world,
    proj,
    PERK_CONFIG.healMultiboltHomingRadius
  );
  if (!nearestTarget) return;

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

function redirectProjectileToward(
  proj: ServerProjectile,
  target: { x: number; y: number }
): void {
  const dx = target.x - proj.x;
  const dy = target.y - proj.y;
  const dist = Math.hypot(dx, dy);
  const speed = Math.hypot(proj.vx, proj.vy);
  if (dist > 1e-4) {
    proj.vx = (dx / dist) * speed;
    proj.vy = (dy / dist) * speed;
  }
}

function spawnProjectileFan(
  world: GameWorld,
  player: ServerPlayer,
  projectileRadius: number,
  projectileSpeed: number,
  stats: StatBlock,
  buildParams: (
    x: number,
    y: number,
    vx: number,
    vy: number
  ) => SpawnProjectileParams
): void {
  const totalProjectiles = 1 + stats.extraProjectiles;
  const spawnOffset = player.radius + projectileRadius + 2;
  const baseAngle = Math.atan2(player.aimY, player.aimX);

  for (let i = 0; i < totalProjectiles; i++) {
    const offset = (i - (totalProjectiles - 1) / 2) * stats.projectileSpreadRad;
    const angle = baseAngle + offset;
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);

    world.spawnProjectile(
      buildParams(
        player.x + dirX * spawnOffset,
        player.y + dirY * spawnOffset,
        dirX * projectileSpeed,
        dirY * projectileSpeed
      )
    );
  }
}

/** Evicts oldest matching zones until fewer than `maxPerOwner` remain before spawning. */
export function enforceZoneOwnerCap(
  zones: Map<string, ServerZone>,
  kind: ZoneKind,
  ownerId: string,
  maxPerOwner: number
): void {
  if (maxPerOwner <= 0) return;

  let count = 0;
  let oldestZone: ServerZone | null = null;
  for (const z of zones.values()) {
    if (z.kind === kind && z.ownerId === ownerId) {
      count++;
      if (!oldestZone || z.createdAt < oldestZone.createdAt) {
        oldestZone = z;
      }
    }
  }

  if (count >= maxPerOwner && oldestZone) {
    zones.delete(oldestZone.id);
  }
}

export const ROLE_KITS: Record<Role, RoleKit> = {
  DD: {
    castAbility1(world, player, stats) {
      const cfg = ROLE_CONFIGS.DD.ability1;
      spawnProjectileFan(
        world,
        player,
        cfg.projectileRadius,
        cfg.projectileSpeed,
        stats,
        (x, y, vx, vy) => ({
          ownerId: player.id,
          role: 'DD',
          kind: 'DD_PLASMA',
          x,
          y,
          vx,
          vy,
          radius: cfg.projectileRadius,
          ttl: cfg.projectileTtl,
          isBallistic: true,
          damage: cfg.damage * stats.damageMul,
          heal: 0,
          selfHeal: 0,
          markMagnitude: 0,
          markDuration: 0,
        })
      );
    },

    castAbility2(world, player, stats, now) {
      const cfg = ROLE_CONFIGS.DD.ability2;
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

      const input = player.lastProcessedInput;
      const dash = computeDashImpulse(
        input.moveX,
        input.moveY,
        player.aimX,
        player.aimY,
        cfg.dashSpeed
      );
      player.dashVx = dash.dashVx;
      player.dashVy = dash.dashVy;
      player.dashUntil = now + cfg.dashDuration;
    },
  },

  TANK: {
    castAbility1(world, player, stats, now) {
      const cfg = ROLE_CONFIGS.TANK.ability1;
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
    },

    castAbility2(world, player, stats, now) {
      const cfg = ROLE_CONFIGS.TANK.ability2;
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

      let tauntedCount = 0;
      let pulledAnyEnemy = false;
      for (const enemy of enemies) {
        if (enemy.dead) continue;

        const dx = player.x - enemy.x;
        const dy = player.y - enemy.y;
        const dist = Math.hypot(dx, dy);
        const minStopDist = player.radius + enemy.radius + 6;
        if (dist > minStopDist) {
          const pull = Math.min(pullDistMax, dist - minStopDist);
          const clamped = clampToArena(
            enemy.x + (dx / dist) * pull,
            enemy.y + (dy / dist) * pull,
            enemy.radius,
            MAP_RADIUS
          );
          if (clamped.x !== enemy.x || clamped.y !== enemy.y) {
            enemy.x = clamped.x;
            enemy.y = clamped.y;
            pulledAnyEnemy = true;
          }
        }

        applyTaunt(enemy, player.id, cfg.tauntDuration, now);
        tauntedCount++;
        applyDamage(world, {
          sourceId: player.id,
          targetId: enemy.id,
          amount: cfg.damage * stats.damageMul,
          kind: 'ABILITY_2',
        });
      }

      if (pulledAnyEnemy) {
        world.rebuildEnemySpatialHash();
      }

      if (tauntedCount > 0) {
        notifyTankTauntFlow(world, player, tauntedCount, now);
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
    },
  },

  HEAL: {
    castAbility1(world, player, stats) {
      const cfg = ROLE_CONFIGS.HEAL.ability1;
      spawnProjectileFan(
        world,
        player,
        cfg.projectileRadius,
        cfg.projectileSpeed,
        stats,
        (x, y, vx, vy) => ({
          ownerId: player.id,
          role: 'HEAL',
          kind: 'HEAL_BOLT',
          x,
          y,
          vx,
          vy,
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
        })
      );
    },

    castAbility2(world, player, stats, now) {
      const cfg = ROLE_CONFIGS.HEAL.ability2;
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
    },
  },
};

export const PROJECTILE_BEHAVIORS: Record<ProjectileKind, ProjectileBehavior> = {
  DD_PLASMA: {
    canHitAllies: false,
    canBounce: false,
    onHitEnemy(world, proj, enemy) {
      applyDamage(world, {
        sourceId: proj.ownerId,
        targetId: enemy.id,
        amount: proj.damage,
        kind: 'ABILITY_1',
      });
    },
  },

  HEAL_BOLT: {
    canHitAllies: true,
    canBounce: true,
    onTick(world, proj, dt) {
      if (proj.homing) {
        steerProjectileHoming(world, proj, dt);
      }
    },
    onHitAlly(world, proj, ally) {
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
    },
    onHitEnemy(world, proj, enemy, now) {
      if (proj.markMagnitude > 0) {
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
    },
  },
};

export const ZONE_BEHAVIORS: Record<ZoneKind, ZoneBehavior> = {
  DD_SHADOW_MINE: {
    maxPerOwner: PERK_CONFIG.maxMinesPerPlayer,
    onExpire(world, zone) {
      if (zone.triggered) return;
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
    },
  },

  TANK_SHOCKWAVE: {},
  TANK_TAUNT_NOVA: {},
  HEAL_OVERCHARGE_NOVA: {},

  HAZARD_ZONE: {
    onTick(world, zone, now) {
      if (
        zone.variant !== 'BOSS_LABYRINTH_ARC' &&
        zone.variant !== 'BOSS_LABYRINTH_WALL'
      ) {
        return;
      }
      if (zone.damage <= 0) return;
      const players = world.playerSpatialHash.queryRadius(
        zone.x,
        zone.y,
        zone.radius
      );
      for (const player of players) {
        if (player.dead) continue;
        if (!isPointInZone(player.x, player.y, zone, player.radius * 0.5)) {
          continue;
        }
        applyDamage(world, {
          sourceId: zone.ownerId,
          targetId: player.id,
          amount: zone.damage,
          kind: 'ZONE',
        });
        addEffect(player, {
          type: 'SLOW',
          sourceId: zone.ownerId,
          magnitude: BOSS_ATTACK_CONFIG.labyrinthWave.wallSlowMagnitude,
          stacks: 1,
          expiresAt: now + BOSS_ATTACK_CONFIG.labyrinthWave.wallSlowDurationSec,
          stackRule: 'REFRESH',
        });
      }
    },
    onExpire(world, zone) {
      if (zone.triggered) return;
      zone.triggered = true;
      if (zone.damage <= 0 || (zone.tickInterval && zone.tickInterval > 0)) {
        return;
      }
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
      const shaped = isShapedHazardVariant(zone.variant);
      for (const player of players) {
        if (player.dead) continue;
        if (shaped && !isPointInZone(player.x, player.y, zone, player.radius * 0.5)) {
          continue;
        }
        applyDamage(world, {
          sourceId: zone.ownerId,
          targetId: player.id,
          amount: zone.damage,
          kind: 'ZONE',
        });
      }
    },
  },

  BOSS_SOAK_ZONE: {},
  BOSS_SAFE_ZONE: {},

  HOT_ZONE: {
    maxPerOwner: PERK_CONFIG.maxHotZonesPerPlayer,
    defaultTickInterval: PERK_CONFIG.healHotZoneTickIntervalSec,
    onTick(world, zone) {
      const allies = world.playerSpatialHash.queryRadius(
        zone.x,
        zone.y,
        zone.radius
      );
      for (const ally of allies) {
        if (ally.dead) continue;
        applyHeal(world, {
          sourceId: zone.ownerId,
          targetId: ally.id,
          amount: zone.healAmount ?? PERK_CONFIG.healHotZoneHealPerTickBase,
          isProc: true,
          procDepth: 1,
        });
      }
    },
  },

  GRAVITY_ZONE: {
    maxPerOwner: PERK_CONFIG.maxGravityZonesPerPlayer,
    defaultTickInterval: PERK_CONFIG.tankGravityZoneTickIntervalSec,
    onTick(world, zone, now) {
      const enemies = world.enemySpatialHash.queryRadius(
        zone.x,
        zone.y,
        zone.radius
      );
      for (const enemy of enemies) {
        if (enemy.dead) continue;
        addEffect(enemy, {
          type: 'SLOW',
          sourceId: zone.ownerId,
          magnitude: PERK_CONFIG.tankGravityZoneSlowMagnitude,
          stacks: 1,
          expiresAt: now + 1.0,
          stackRule: 'MAX',
        });
        applyDamage(world, {
          sourceId: zone.ownerId,
          targetId: enemy.id,
          amount: zone.damage,
          kind: 'ZONE',
          isProc: true,
          procDepth: 1,
        });
      }
    },
  },
};

export function updateAbilitySystem(world: GameWorld, _dt: number): void {
  const now = world.time;

  for (const player of world.players.values()) {
    if (player.dead) continue;

    const mods = getEffectModifiers(player);
    if (mods.stunned) continue;

    const stats = getPlayerStats(player);
    const input = player.lastProcessedInput;
    const cfg = ROLE_CONFIGS[player.role];

    if (input.ability1 && now >= player.cd1Until) {
      const attackSpeedMul = Math.max(0.25, stats.attackSpeedMul);
      const cd = (cfg.ability1.cooldown * stats.cooldownMul) / attackSpeedMul;
      player.cd1Total = cd;
      player.cd1Until = now + cd;
      castAbilitySlot(world, player, 1, stats, now);
    }

    if (input.ability2 && now >= player.cd2Until) {
      const cd = cfg.ability2.cooldown * stats.cooldownMul;
      player.cd2Total = cd;
      player.cd2Until = now + cd;
      castAbilitySlot(world, player, 2, stats, now);
    }
  }

  resolveProjectileHits(world);
  resolveZones(world);
}

function castAbilitySlot(
  world: GameWorld,
  player: ServerPlayer,
  slot: 1 | 2,
  stats: StatBlock,
  now: number
): void {
  world.events.push({
    type: 'ability_cast',
    playerId: player.id,
    role: player.role,
    slot,
    x: player.x,
    y: player.y,
    aimX: player.aimX,
    aimY: player.aimY,
  });

  const kit = ROLE_KITS[player.role];
  if (slot === 1) {
    kit.castAbility1(world, player, stats, now);
  } else {
    kit.castAbility2(world, player, stats, now);
  }

  notifyAbilityCast(world, player, slot);
}

function finishProjectileHit(
  world: GameWorld,
  id: string,
  proj: ServerProjectile,
  behavior: ProjectileBehavior,
  now: number
): void {
  if (behavior.canBounce && (proj.bouncesRemaining ?? 0) > 0) {
    proj.bouncesRemaining!--;
    const bounceTarget = findNearestProjectileTarget(
      world,
      proj,
      PERK_CONFIG.healMultiboltBounceRadius
    );
    if (bounceTarget) {
      proj.expiresAt = now + 0.85;
      redirectProjectileToward(proj, bounceTarget);
      return;
    }
  }
  world.destroyProjectile(id);
}

function resolveProjectileHits(world: GameWorld): void {
  const now = world.time;

  for (const [id, proj] of world.projectiles.entries()) {
    if (!proj.hitTargetIds) {
      proj.hitTargetIds = new Set<string>();
    }

    const behavior = PROJECTILE_BEHAVIORS[proj.kind];

    if (behavior.canHitAllies && behavior.onHitAlly) {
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
        behavior.onHitAlly(world, proj, ally, now);
        finishProjectileHit(world, id, proj, behavior, now);
        hitAlly = true;
        break;
      }
      if (hitAlly) continue;
    }

    if (behavior.onHitEnemy) {
      const nearEnemies = world.enemySpatialHash.queryRadius(
        proj.x,
        proj.y,
        proj.radius
      );
      for (const enemy of nearEnemies) {
        if (enemy.dead || proj.hitTargetIds.has(enemy.id)) continue;
        proj.hitTargetIds.add(enemy.id);
        behavior.onHitEnemy(world, proj, enemy, now);
        finishProjectileHit(world, id, proj, behavior, now);
        break;
      }
    }
  }
}

export function resolveZones(world: GameWorld): void {
  const now = world.time;

  for (const [id, zone] of world.zones.entries()) {
    const behavior = ZONE_BEHAVIORS[zone.kind];

    if (now >= zone.expiresAt) {
      behavior.onExpire?.(world, zone);
      world.zones.delete(id);
      continue;
    }

    if (behavior.onTick) {
      const interval = zone.tickInterval ?? behavior.defaultTickInterval ?? 0;
      if (interval > 0) {
        let nextTick = zone.nextTickAt ?? zone.createdAt + interval;
        while (now >= nextTick && now < zone.expiresAt) {
          nextTick += interval;
          zone.nextTickAt = nextTick;
          behavior.onTick(world, zone, now);
        }
      }
    }
  }
}
