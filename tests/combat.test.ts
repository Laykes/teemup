import { beforeEach, describe, expect, it } from 'vitest';
import type { WorldEvent } from '../src/shared/types.js';
import {
  applyDamage,
  applyHeal,
  clearCombatHooks,
  registerCombatHook,
  type CombatEntity,
  type CombatWorldContext,
} from '../src/server/systems/combat.js';
import { addEffect } from '../src/server/systems/effectSystem.js';

describe('Combat Pipeline', () => {
  let world: CombatWorldContext;
  let entities: Map<string, CombatEntity>;

  beforeEach(() => {
    clearCombatHooks();
    entities = new Map();
    world = {
      time: 1.0,
      events: [] as WorldEvent[],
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

    registerCombatHook('proc-chain-test', {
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
});
