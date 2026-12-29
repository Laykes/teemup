import { describe, expect, it } from 'vitest';
import { BOT_NAMES, pickBotName } from '../src/server/bots/names.js';

describe('BOT_NAMES', () => {
  it('contains unique non-empty names', () => {
    expect(BOT_NAMES.length).toBeGreaterThan(0);

    const nameSet = new Set<string>();
    for (const name of BOT_NAMES) {
      expect(typeof name).toBe('string');
      expect(name.trim().length).toBeGreaterThan(0);
      expect(nameSet.has(name)).toBe(false);
      nameSet.add(name);
    }

    expect(nameSet.size).toBe(BOT_NAMES.length);
  });
});

describe('pickBotName', () => {
  it('returns an unused name when available using a deterministic rng', () => {
    // With empty used set and deterministic rng returning 0, it picks first available name
    const pickedFirst = pickBotName([], () => 0);
    expect(pickedFirst).toBe(BOT_NAMES[0]);

    // With first name used, rng returning 0 picks next available name
    const pickedSecond = pickBotName([BOT_NAMES[0]], () => 0);
    expect(pickedSecond).toBe(BOT_NAMES[1]);

    // Using deterministic rng index selection
    // If half the names are used, rng picking index 0 picks the first unused
    const usedHalf = new Set(BOT_NAMES.slice(0, 5));
    const pickedRemaining = pickBotName(usedHalf, () => 0);
    expect(pickedRemaining).toBe(BOT_NAMES[5]);
    expect(usedHalf.has(pickedRemaining)).toBe(false);
  });

  it('appends -2, -3, etc. when all base names (and -2) are already taken', () => {
    // When all base names are taken, rng returning 0 selects BOT_NAMES[0]
    const allUsed = new Set<string>(BOT_NAMES);
    const pickedSuffix2 = pickBotName(allUsed, () => 0);
    expect(pickedSuffix2).toBe(`${BOT_NAMES[0]}-2`);

    // When BOT_NAMES[0]-2 is also taken, it appends -3
    allUsed.add(`${BOT_NAMES[0]}-2`);
    const pickedSuffix3 = pickBotName(allUsed, () => 0);
    expect(pickedSuffix3).toBe(`${BOT_NAMES[0]}-3`);

    // When -3 is also taken, it appends -4
    allUsed.add(`${BOT_NAMES[0]}-3`);
    const pickedSuffix4 = pickBotName(allUsed, () => 0);
    expect(pickedSuffix4).toBe(`${BOT_NAMES[0]}-4`);
  });
});
