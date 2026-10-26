import { describe, expect, it } from 'vitest';
import { PERK_HANDLERS } from '../src/server/perks/index.js';
import { PERK_LIST, PERK_REGISTRY } from '../src/shared/perks.js';

describe('Perk Registry & Handler Consistency', () => {
  it('has no duplicate ids in PERK_LIST', () => {
    const ids = PERK_LIST.map((p) => p.id);
    const uniqueIds = new Set(ids);
    expect(ids.length).toBe(uniqueIds.size);
  });

  it('every perk in PERK_LIST has a corresponding handler in PERK_HANDLERS', () => {
    for (const perk of PERK_LIST) {
      expect(
        PERK_HANDLERS.has(perk.id),
        `Missing handler for perk: ${perk.id}`
      ).toBe(true);
    }
  });

  it('every handler in PERK_HANDLERS exists in PERK_REGISTRY', () => {
    for (const handlerId of PERK_HANDLERS.keys()) {
      expect(
        Boolean(PERK_REGISTRY[handlerId]),
        `Handler ${handlerId} does not exist in PERK_REGISTRY`
      ).toBe(true);
    }
  });

  it('handler count matches PERK_LIST length', () => {
    expect(PERK_HANDLERS.size).toBe(PERK_LIST.length);
  });
});
