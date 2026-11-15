import { describe, expect, it } from 'vitest';
import { ROLE_CONFIGS } from '../src/shared/config.js';
import type { EffectEntity } from '../src/shared/types.js';
import {
  addEffect,
  consumeShield,
  getEffectModifiers,
  removeEffect,
  tickEntitiesEffects,
  tickEntityEffects,
  tickWorldEffects,
} from '../src/server/systems/effectSystem.js';

describe('EffectSystem', () => {
  it('applies REFRESH stack rule correctly', () => {
    const entity: EffectEntity = { id: 'e1', effects: [], effectsDirty: false };

    addEffect(entity, {
      type: 'SLOW',
      sourceId: 's1',
      magnitude: 0.2,
      stacks: 1,
      expiresAt: 5.0,
      stackRule: 'REFRESH',
    });
    expect(entity.effects).toHaveLength(1);
    expect(entity.effectsDirty).toBe(true);

    addEffect(entity, {
      type: 'SLOW',
      sourceId: 's2',
      magnitude: 0.3,
      stacks: 1,
      expiresAt: 7.0,
      stackRule: 'REFRESH',
    });
    expect(entity.effects).toHaveLength(1);
    expect(entity.effects[0].magnitude).toBe(0.3);
    expect(entity.effects[0].expiresAt).toBe(7.0);
    expect(entity.effects[0].sourceId).toBe('s2');
  });

  it('applies STACK rule correctly', () => {
    const entity: EffectEntity = { id: 'e1', effects: [], effectsDirty: false };

    addEffect(entity, {
      type: 'HASTE',
      sourceId: 's1',
      magnitude: 0.1,
      stacks: 1,
      expiresAt: 3.0,
      stackRule: 'STACK',
    });

    addEffect(entity, {
      type: 'HASTE',
      sourceId: 's1',
      magnitude: 0.1,
      stacks: 1,
      expiresAt: 5.0,
      stackRule: 'STACK',
    });

    expect(entity.effects[0].stacks).toBe(2);
    expect(entity.effects[0].magnitude).toBeCloseTo(0.2);
    expect(entity.effects[0].expiresAt).toBe(5.0);
  });

  it('applies MAX rule correctly', () => {
    const entity: EffectEntity = { id: 'e1', effects: [], effectsDirty: false };

    addEffect(entity, {
      type: 'SLOW',
      sourceId: 's1',
      magnitude: 0.5,
      stacks: 1,
      expiresAt: 5.0,
      stackRule: 'MAX',
    });

    addEffect(entity, {
      type: 'SLOW',
      sourceId: 's2',
      magnitude: 0.3,
      stacks: 1,
      expiresAt: 8.0,
      stackRule: 'MAX',
    });
    expect(entity.effects[0].magnitude).toBe(0.5);
    expect(entity.effects[0].expiresAt).toBe(5.0);

    addEffect(entity, {
      type: 'SLOW',
      sourceId: 's3',
      magnitude: 0.7,
      stacks: 1,
      expiresAt: 9.0,
      stackRule: 'MAX',
    });
    expect(entity.effects[0].magnitude).toBe(0.7);
    expect(entity.effects[0].expiresAt).toBe(9.0);
  });

  it('removes effects correctly and marks dirty', () => {
    const entity: EffectEntity = {
      id: 'e1',
      effects: [
        {
          type: 'SLOW',
          sourceId: 's1',
          magnitude: 0.2,
          stacks: 1,
          expiresAt: 10,
          stackRule: 'REFRESH',
        },
      ],
      effectsDirty: false,
    };

    removeEffect(entity, 'SLOW');
    expect(entity.effects).toHaveLength(0);
    expect(entity.effectsDirty).toBe(true);
  });

  it('ticks entity effects and removes expired effects', () => {
    const entity: EffectEntity = {
      id: 'e1',
      effects: [
        {
          type: 'SLOW',
          sourceId: 's1',
          magnitude: 0.2,
          stacks: 1,
          expiresAt: 2.0,
          stackRule: 'REFRESH',
        },
        {
          type: 'MARK',
          sourceId: 's1',
          magnitude: 0.15,
          stacks: 1,
          expiresAt: 5.0,
          stackRule: 'REFRESH',
        },
      ],
      effectsDirty: false,
    };

    tickEntityEffects(entity, 3.0);
    expect(entity.effects).toHaveLength(1);
    expect(entity.effects[0].type).toBe('MARK');
    expect(entity.effectsDirty).toBe(true);
  });

  it('tickWorldEffects and tickEntitiesEffects expire effects on worlds and iterables', () => {
    const p1: EffectEntity = {
      id: 'p1',
      effects: [
        {
          type: 'SLOW',
          sourceId: 's',
          magnitude: 0.1,
          stacks: 1,
          expiresAt: 2,
          stackRule: 'REFRESH',
        },
      ],
      effectsDirty: false,
    };
    const e1: EffectEntity = {
      id: 'e1',
      effects: [
        {
          type: 'MARK',
          sourceId: 's',
          magnitude: 0.1,
          stacks: 1,
          expiresAt: 1,
          stackRule: 'REFRESH',
        },
      ],
      effectsDirty: false,
    };

    const world = {
      time: 1.5,
      players: new Map([['p1', p1]]),
      enemies: new Map([['e1', e1]]),
    };
    tickWorldEffects(world);
    expect(p1.effects).toHaveLength(1);
    expect(e1.effects).toHaveLength(0);

    tickEntitiesEffects([p1], 2.5);
    expect(p1.effects).toHaveLength(0);
  });

  it('uses dirty-flag caching in getEffectModifiers', () => {
    const entity: EffectEntity = {
      id: 'e1',
      effects: [
        {
          type: 'SLOW',
          sourceId: 's1',
          magnitude: 0.3,
          stacks: 1,
          expiresAt: 10,
          stackRule: 'REFRESH',
        },
      ],
      effectsDirty: true,
    };

    const mods1 = getEffectModifiers(entity);
    expect(mods1.moveSpeedMul).toBeCloseTo(0.7);
    expect(entity.effectsDirty).toBe(false);

    const mods2 = getEffectModifiers(entity);
    expect(mods2).toBe(mods1);

    addEffect(entity, {
      type: 'MARK',
      sourceId: 's2',
      magnitude: 0.15,
      stacks: 1,
      expiresAt: 10,
      stackRule: 'REFRESH',
    });
    const mods3 = getEffectModifiers(entity);
    expect(mods3).not.toBe(mods1);
    expect(mods3.damageTakenMul).toBeCloseTo(1.15);
  });

  it('computes effect modifiers for OVERCHARGE, SHIELD, TAUNT, STUN', () => {
    const entity: EffectEntity = {
      id: 'e1',
      effects: [
        {
          type: 'OVERCHARGE',
          sourceId: 'healer',
          magnitude: 0.35,
          stacks: 1,
          expiresAt: 10,
          stackRule: 'REFRESH',
        },
        {
          type: 'SHIELD',
          sourceId: 'tank',
          magnitude: 50,
          stacks: 1,
          expiresAt: 10,
          stackRule: 'REFRESH',
        },
        {
          type: 'TAUNT',
          sourceId: 'tank',
          magnitude: 1,
          stacks: 1,
          expiresAt: 10,
          stackRule: 'REFRESH',
        },
      ],
      effectsDirty: true,
    };

    let mods = getEffectModifiers(entity);
    expect(mods.attackSpeedMul).toBeCloseTo(1.35);
    expect(mods.moveSpeedMul).toBeCloseTo(
      1 + ROLE_CONFIGS.HEAL.ability2.overchargeMoveSpeedBonus
    );
    expect(mods.shieldAmount).toBe(50);
    expect(mods.tauntTargetId).toBe('tank');
    expect(mods.stunned).toBe(false);

    addEffect(entity, {
      type: 'STUN',
      sourceId: 'boss',
      magnitude: 1,
      stacks: 1,
      expiresAt: 10,
      stackRule: 'REFRESH',
    });
    mods = getEffectModifiers(entity);
    expect(mods.stunned).toBe(true);
    expect(mods.moveSpeedMul).toBe(0);
  });

  it('consumes shield correctly and removes depleted shields', () => {
    const entity: EffectEntity = {
      id: 'e1',
      effects: [
        {
          type: 'SHIELD',
          sourceId: 'tank',
          magnitude: 30,
          stacks: 1,
          expiresAt: 10,
          stackRule: 'REFRESH',
        },
        {
          type: 'SHIELD',
          sourceId: 'perk',
          magnitude: 20,
          stacks: 1,
          expiresAt: 10,
          stackRule: 'REFRESH',
        },
      ],
      effectsDirty: true,
    };

    const absorbed1 = consumeShield(entity, 25);
    expect(absorbed1).toBe(25);
    expect(entity.effects).toHaveLength(2);
    expect(entity.effects[0].magnitude).toBe(5);

    const absorbed2 = consumeShield(entity, 15);
    expect(absorbed2).toBe(15);
    expect(entity.effects).toHaveLength(1);
    expect(entity.effects[0].magnitude).toBe(10);

    const absorbed3 = consumeShield(entity, 50);
    expect(absorbed3).toBe(10);
    expect(entity.effects).toHaveLength(0);
  });
});
