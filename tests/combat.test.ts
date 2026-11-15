import { beforeEach, describe, expect, it } from 'vitest';
import { GameWorld } from '../src/server/gameWorld.js';
import { getTetherState } from '../src/server/perks/heal/tether.js';
import { getThornsState } from '../src/server/perks/tank/thorns.js';
import { respawnPlayer } from '../src/server/playerLifecycle.js';
import { resetArenaForNextRun } from '../src/server/boss/runState.js';
import {
  CombatPipeline,
  applyDamage,
  applyHeal,
  type CombatEntity,
  type CombatWorld,
} from '../src/server/systems/combat.js';
import { addEffect } from '../src/server/systems/effectSystem.js';
import type { WorldEvent } from '../src/shared/types.js';

describe('Combat Pipeline', () => {
  let world: CombatWorld;
  let pipeline: CombatPipeline;
  let entities: Map<string, CombatEntity>;

  beforeEach(() => {
    entities = new Map();
    pipeline = new CombatPipeline();
    world = {
      time: 1.0,
      events: [] as WorldEvent[],
      combat: pipeline,
      getEntity: (id) => entities.get(id),
    };
  });

  function createEntity(
    id: string,
    hp: number,
    maxHp: number,
    isPlayer = false
  ): CombatEntity {
    const e: CombatEntity = {
      id,
      x: 0,
      y: 0,
      radius: 20,
      hp,
      maxHp,
      dead: false,
      isPlayer,
      effects: [],
      effectsDirty: true,
    };
    entities.set(id, e);
    return e;
  }

  it('absorbs damage using shield before reducing HP', () => {
    const attacker = createEntity('p1', 100, 100, true);
    const target = createEntity('t1', 100, 100);

    addEffect(target, {
      type: 'SHIELD',
      sourceId: 't1',
      magnitude: 40,
      stacks: 1,
      expiresAt: 10,
      stackRule: 'REFRESH',
    });

    const result = applyDamage(world, {
      sourceId: attacker.id,
      targetId: target.id,
      amount: 50,
    });

    expect(result.rawAmount).toBe(50);
    expect(result.absorbed).toBe(40);
    expect(result.hpDamage).toBe(10);
    expect(target.hp).toBe(90);
    expect(target.dead).toBe(false);

    expect(world.events).toHaveLength(1);
    expect(world.events[0]).toMatchObject({
      type: 'damage',
      sourceId: 'p1',
      targetId: 't1',
      amount: 10,
      absorbed: 40,
    });
  });

  it('amplifies damage when target has MARK effect', () => {
    const attacker = createEntity('p1', 100, 100, true);
    const target = createEntity('t1', 100, 100);

    addEffect(target, {
      type: 'MARK',
      sourceId: attacker.id,
      magnitude: 0.15,
      stacks: 1,
      expiresAt: 10,
      stackRule: 'REFRESH',
    });

    const result = applyDamage(world, {
      sourceId: attacker.id,
      targetId: target.id,
      amount: 100,
    });

    expect(result.modifiedAmount).toBe(115);
    expect(result.hpDamage).toBe(100);
    expect(target.hp).toBe(0);
    expect(target.dead).toBe(true);
    expect(result.killed).toBe(true);

    const deathEv = world.events.find((e) => e.type === 'death');
    expect(deathEv).toBeDefined();
  });

  it('calculates effectiveHeal vs overheal accurately', () => {
    const healer = createEntity('h1', 100, 100, true);
    const target = createEntity('t1', 70, 100, true);

    const result = applyHeal(world, {
      sourceId: healer.id,
      targetId: target.id,
      amount: 50,
    });

    expect(result.effectiveHeal).toBe(30);
    expect(result.overheal).toBe(20);
    expect(target.hp).toBe(100);

    expect(world.events).toHaveLength(1);
    expect(world.events[0]).toMatchObject({
      type: 'heal',
      sourceId: 'h1',
      targetId: 't1',
      effectiveHeal: 30,
      overheal: 20,
    });
  });

  it('prevents hook recursion beyond MAX_PROC_DEPTH = 1', () => {
    const attacker = createEntity('p1', 100, 100, true);
    const target = createEntity('t1', 200, 200);

    let hookCallCount = 0;

    pipeline.registerHook('proc-chain-test', {
      onDamageDealt: (ctx) => {
        hookCallCount++;
        applyDamage(ctx.world, {
          sourceId: ctx.sourceId,
          targetId: ctx.targetId,
          amount: 10,
          kind: 'PROC',
          isProc: true,
          procDepth: ctx.procDepth + 1,
        });
      },
    });

    applyDamage(world, {
      sourceId: attacker.id,
      targetId: target.id,
      amount: 20,
    });

    expect(hookCallCount).toBe(1);
  });

  it('isolates registered combat hooks across independent worlds', () => {
    const worldA = new GameWorld({ targetSwarmerCount: 0 });
    const worldB = new GameWorld({ targetSwarmerCount: 0 });

    const attackerA = worldA.addPlayer({ name: 'A1', role: 'DD', x: 0, y: 0 });
    const enemyA = worldA.spawnEnemy('SWARMER', { x: 20, y: 0 });

    const attackerB = worldB.addPlayer({ name: 'B1', role: 'DD', x: 0, y: 0 });
    const enemyB = worldB.spawnEnemy('SWARMER', { x: 20, y: 0 });

    let hookAFired = 0;
    let hookBFired = 0;

    worldA.combat.registerHook('custom-a', {
      onDamageDealt: () => {
        hookAFired++;
      },
    });
    worldB.combat.registerHook('custom-b', {
      onDamageDealt: () => {
        hookBFired++;
      },
    });

    applyDamage(worldA, {
      sourceId: attackerA.id,
      targetId: enemyA.id,
      amount: 10,
    });
    expect(hookAFired).toBe(1);
    expect(hookBFired).toBe(0);

    // Clearing worldA's pipeline must not affect worldB's pipeline or built-in hooks
    worldA.combat.clearHooks();
    applyDamage(worldB, {
      sourceId: attackerB.id,
      targetId: enemyB.id,
      amount: 10,
    });
    expect(hookBFired).toBe(1);
    expect(enemyB.threatTable.get(attackerB.id)).toBeGreaterThan(0);
    expect(worldB.combat.hasHook('threatSystem')).toBe(true);
    expect(worldA.combat.hasHook('threatSystem')).toBe(false);
  });
});

describe('playerLifecycle reset consistency', () => {
  it('respawnPlayer resets transient combat/dash/cooldown/perkState fields while keeping progression', () => {
    const world = new GameWorld({ targetSwarmerCount: 0 });
    const player = world.addPlayer({ name: 'Tank', role: 'TANK', x: 100, y: 200 });
    player.level = 3;
    player.xp = 250;
    player.activePerks = { tank_thorns: 1, heal_tether: 1 };
    player.perkHistory = ['tank_thorns', 'heal_tether'];
    player.dead = true;
    player.respawnAt = 42;
    player.vx = 99;
    player.vy = -77;
    player.dashVx = 300;
    player.dashVy = -200;
    player.dashUntil = 50;
    player.cd1Until = 12;
    player.cd2Until = 15;
    addEffect(player, {
      type: 'SLOW',
      sourceId: 'e1',
      magnitude: 0.4,
      stacks: 1,
      expiresAt: 100,
      stackRule: 'REFRESH',
    });
    getThornsState(player).storedDamage = 120;
    getThornsState(player).nextNovaAt = 75;
    getTetherState(player).targetId = 'ally_1';
    getTetherState(player).nextTickAt = 80;

    respawnPlayer(player, { x: 2000, y: -500 });

    expect(player.x).toBe(2000);
    expect(player.y).toBe(-500);
    expect(player.vx).toBe(0);
    expect(player.vy).toBe(0);
    expect(player.dashVx).toBe(0);
    expect(player.dashVy).toBe(0);
    expect(player.dashUntil).toBe(0);
    expect(player.cd1Until).toBe(0);
    expect(player.cd2Until).toBe(0);
    expect(player.dead).toBe(false);
    expect(player.respawnAt).toBe(0);
    expect(player.effects).toEqual([]);
    expect(player.perkState).toEqual({});
    expect(player.hp).toBe(player.maxHp);
    expect(player.level).toBe(3);
    expect(player.activePerks).toEqual({ tank_thorns: 1, heal_tether: 1 });
  });

  it('resetArenaForNextRun clears perkState timers/buffers consistently across defeat and victory resets', () => {
    const world = new GameWorld({ targetSwarmerCount: 0 });
    const player = world.addPlayer({ name: 'ResetCheck', role: 'HEAL' });
    player.level = 5;
    player.xp = 900;
    player.activePerks = { heal_tether: 1, tank_thorns: 1 };
    player.perkHistory = ['heal_tether', 'tank_thorns'];
    player.bossContribution = 450;
    player.cd1Until = 25;
    player.cd2Until = 30;
    getTetherState(player).targetId = 'ally_x';
    getTetherState(player).nextTickAt = 999;
    getThornsState(player).storedDamage = 220;
    getThornsState(player).nextNovaAt = 888;

    // Victory reset preserves progression but clears transient perkState & timers
    resetArenaForNextRun(world, { preserveProgression: true });
    expect(player.level).toBe(5);
    expect(player.activePerks).toEqual({ heal_tether: 1, tank_thorns: 1 });
    expect(player.bossContribution).toBe(0);
    expect(player.cd1Until).toBe(0);
    expect(player.cd2Until).toBe(0);
    expect(player.perkState).toEqual({});

    // Re-seed perkState and test defeat reset
    getTetherState(player).targetId = 'ally_y';
    getTetherState(player).nextTickAt = 555;
    getThornsState(player).storedDamage = 90;
    getThornsState(player).nextNovaAt = 444;

    resetArenaForNextRun(world, { preserveProgression: false });
    expect(player.level).toBe(1);
    expect(player.xp).toBe(0);
    expect(player.activePerks).toEqual({});
    expect(player.perkHistory).toEqual([]);
    expect(player.bossContribution).toBe(0);
    expect(player.perkState).toEqual({});
  });
});
