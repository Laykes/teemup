import { describe, expect, it } from 'vitest';
import { PERK_CONFIG, ROLE_CONFIGS, TICK_DT } from '../src/shared/config.js';
import { GameWorld } from '../src/server/gameWorld.js';
import {
  PROJECTILE_BEHAVIORS,
  resolveZones,
  updateAbilitySystem,
  ZONE_BEHAVIORS,
} from '../src/server/systems/abilitySystem.js';
import { updateMovementSystem } from '../src/server/systems/movementSystem.js';

describe('Ability, Projectile & Zone Behavior Registries', () => {
  it('ZONE_BEHAVIORS enforces maxPerOwner eviction uniformly across capped zones', () => {
    const world = new GameWorld({ targetSwarmerCount: 0 });
    const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 0, y: 0 });
    const otherDd = world.addPlayer({ name: 'DD2', role: 'DD', x: 50, y: 0 });

    const spawnedIds: string[] = [];
    for (let i = 0; i < 4; i++) {
      world.time += 0.1;
      const z = world.spawnZone({
        ownerId: dd.id,
        kind: 'DD_SHADOW_MINE',
        x: i * 100,
        y: 0,
        radius: 50,
        duration: 5,
        damage: 40,
        triggered: false,
      });
      spawnedIds.push(z.id);
    }

    // Other owner's zone is untouched by dd's cap
    world.spawnZone({
      ownerId: otherDd.id,
      kind: 'DD_SHADOW_MINE',
      x: 400,
      y: 0,
      radius: 50,
      duration: 5,
      damage: 40,
      triggered: false,
    });

    const ddMines = Array.from(world.zones.values()).filter(
      (z) => z.kind === 'DD_SHADOW_MINE' && z.ownerId === dd.id
    );
    expect(ddMines).toHaveLength(PERK_CONFIG.maxMinesPerPlayer);
    expect(ddMines.map((z) => z.id)).toEqual(
      spawnedIds.slice(-PERK_CONFIG.maxMinesPerPlayer)
    );
  });

  it('ZONE_BEHAVIORS ticks HoT zones on schedule and detonates mines + hazard zones on expiry', () => {
    const world = new GameWorld({ targetSwarmerCount: 0 });
    const healer = world.addPlayer({ name: 'Healer', role: 'HEAL', x: 0, y: 0 });
    const target = world.addPlayer({ name: 'Ally', role: 'TANK', x: 10, y: 0 });
    target.hp = 100;

    const enemy = world.spawnEnemy('BRUISER', { x: 200, y: 0 });
    world.rebuildSpatialHashes();

    world.spawnZone({
      ownerId: healer.id,
      kind: 'HOT_ZONE',
      x: 10,
      y: 0,
      radius: 100,
      duration: 3.0,
      damage: 0,
      healAmount: 15,
      tickInterval: 0.5,
      nextTickAt: world.time + 0.5,
      triggered: false,
    });

    world.spawnZone({
      ownerId: healer.id,
      kind: 'DD_SHADOW_MINE',
      x: 200,
      y: 0,
      radius: 80,
      duration: 0.6,
      damage: 45,
      triggered: false,
    });

    world.spawnZone({
      ownerId: 'boss',
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_VOID_PULSE',
      x: 10,
      y: 0,
      radius: 80,
      duration: 0.8,
      damage: 30,
      triggered: false,
    });

    // Advance past 0.5s: HoT ticks once, mine & hazard still pending
    world.time += 0.55;
    resolveZones(world);
    expect(target.hp).toBe(115);
    expect(enemy.hp).toBe(enemy.maxHp);

    // Advance past 0.6s: mine detonates onto enemy
    world.time += 0.1;
    resolveZones(world);
    expect(enemy.hp).toBe(enemy.maxHp - 45);
    expect(
      world.events.some(
        (e) => e.type === 'zone_detonate' && e.kind === 'DD_SHADOW_MINE'
      )
    ).toBe(true);

    // Advance past 0.8s: hazard zone detonates onto target player
    world.time += 0.2;
    resolveZones(world);
    expect(target.hp).toBe(85);
    expect(
      world.events.some(
        (e) => e.type === 'zone_detonate' && e.kind === 'HAZARD_ZONE'
      )
    ).toBe(true);
    expect(ZONE_BEHAVIORS.DD_SHADOW_MINE.onExpire).toBeTypeOf('function');
  });

  it('PROJECTILE_BEHAVIORS steers homing bolts toward injured allies/enemies and bounces between targets', () => {
    const world = new GameWorld({ targetSwarmerCount: 0 });
    const healer = world.addPlayer({ name: 'Healer', role: 'HEAL', x: -100, y: 0 });
    const ally = world.addPlayer({ name: 'Ally', role: 'TANK', x: 0, y: 0 });
    ally.hp = 100;
    const enemy = world.spawnEnemy('BRUISER', { x: 120, y: 0 });

    const speed = ROLE_CONFIGS.HEAL.ability1.projectileSpeed;
    // Spawn bolt aimed slightly downward (+x, -y) so homing steers upward toward ally then bounces to enemy
    const proj = world.spawnProjectile({
      ownerId: healer.id,
      role: 'HEAL',
      kind: 'HEAL_BOLT',
      x: -20,
      y: -15,
      vx: speed * 0.8,
      vy: -speed * 0.6,
      radius: 10,
      ttl: 2.0,
      isBallistic: false,
      homing: true,
      bouncesRemaining: 1,
      damage: 35,
      heal: 25,
      selfHeal: 0,
      markMagnitude: 0.2,
      markDuration: 3.0,
    });

    world.rebuildSpatialHashes();
    const initialVy = proj.vy;
    updateMovementSystem(world, TICK_DT);
    // Homing turns velocity upward (vy increases toward y=0 ally)
    expect(proj.vy).toBeGreaterThan(initialVy);

    // Place bolt directly inside ally radius to verify ally hit + bounce redirect toward enemy
    proj.x = ally.x;
    proj.y = ally.y;
    world.rebuildSpatialHashes();
    updateAbilitySystem(world, TICK_DT);

    expect(ally.hp).toBe(125);
    expect(proj.bouncesRemaining).toBe(0);
    expect(world.projectiles.has(proj.id)).toBe(true);
    expect(proj.vx).toBeGreaterThan(speed * 0.99);
    expect(Math.abs(proj.vy)).toBeLessThan(1e-3);

    // Next collision on enemy consumes final bounce and marks + damages enemy
    proj.x = enemy.x;
    proj.y = enemy.y;
    world.rebuildSpatialHashes();
    updateAbilitySystem(world, TICK_DT);

    expect(enemy.hp).toBeCloseTo(enemy.maxHp - 35 * (1 + proj.markMagnitude), 4);
    expect(enemy.effects.some((e) => e.type === 'MARK')).toBe(true);
    expect(world.projectiles.has(proj.id)).toBe(false);
    expect(PROJECTILE_BEHAVIORS.HEAL_BOLT.canBounce).toBe(true);
    expect(PROJECTILE_BEHAVIORS.DD_PLASMA.canBounce).toBe(false);
  });
});
