import { describe, expect, it } from 'vitest';
import {
  parseClientMessage,
  sanitizePlayerName,
  validatePlayerInput,
} from '../src/shared/protocol.js';

describe('Protocol Validation & Sanitization', () => {
  describe('sanitizePlayerName', () => {
    it('trims whitespace and enforces 16 char max', () => {
      expect(sanitizePlayerName('   ArcherMasterExtraLongName   ')).toBe(
        'ArcherMasterExtr'
      );
    });

    it('strips control characters', () => {
      expect(sanitizePlayerName('Hello\x00\x1FWorld')).toBe('HelloWorld');
    });

    it('falls back to "Runner" if empty or non-string', () => {
      expect(sanitizePlayerName('')).toBe('Runner');
      expect(sanitizePlayerName('   ')).toBe('Runner');
      expect(sanitizePlayerName(null)).toBe('Runner');
      expect(sanitizePlayerName(123)).toBe('Runner');
    });
  });

  describe('validatePlayerInput', () => {
    it('accepts valid input with strictly monotonic seq', () => {
      const valid = validatePlayerInput(
        {
          seq: 5,
          moveX: 0.5,
          moveY: -0.5,
          aimX: 1,
          aimY: 0,
          ability1: true,
          ability2: false,
        },
        4
      );

      expect(valid).not.toBeNull();
      expect(valid?.seq).toBe(5);
      expect(valid?.ability1).toBe(true);
    });

    it('rejects seq <= lastSeq', () => {
      expect(
        validatePlayerInput(
          { seq: 4, moveX: 0, moveY: 0, aimX: 1, aimY: 0 },
          4
        )
      ).toBeNull();
      expect(
        validatePlayerInput(
          { seq: 3, moveX: 0, moveY: 0, aimX: 1, aimY: 0 },
          4
        )
      ).toBeNull();
    });

    it('rejects NaN, Infinity, and non-numeric fields', () => {
      expect(
        validatePlayerInput({
          seq: 1,
          moveX: NaN,
          moveY: 0,
          aimX: 1,
          aimY: 0,
        })
      ).toBeNull();
      expect(
        validatePlayerInput({
          seq: 1,
          moveX: 0,
          moveY: Infinity,
          aimX: 1,
          aimY: 0,
        })
      ).toBeNull();
      expect(
        validatePlayerInput({
          seq: '1',
          moveX: 0,
          moveY: 0,
          aimX: 1,
          aimY: 0,
        })
      ).toBeNull();
    });

    it('clamps move vector to length <= 1', () => {
      const input = validatePlayerInput({
        seq: 1,
        moveX: 3,
        moveY: 4,
        aimX: 1,
        aimY: 0,
      });
      expect(input).not.toBeNull();
      expect(Math.hypot(input!.moveX, input!.moveY)).toBeCloseTo(1.0);
      expect(input!.moveX).toBeCloseTo(0.6);
      expect(input!.moveY).toBeCloseTo(0.8);
    });

    it('normalizes aim vector and defaults zero vector to (1, 0)', () => {
      const input = validatePlayerInput({
        seq: 1,
        moveX: 0,
        moveY: 0,
        aimX: 0,
        aimY: 0,
      });
      expect(input!.aimX).toBe(1);
      expect(input!.aimY).toBe(0);

      const input2 = validatePlayerInput({
        seq: 2,
        moveX: 0,
        moveY: 0,
        aimX: 0,
        aimY: 5,
      });
      expect(input2!.aimX).toBe(0);
      expect(input2!.aimY).toBe(1);
    });
  });

  describe('parseClientMessage', () => {
    it('parses valid join message', () => {
      const msg = parseClientMessage(
        JSON.stringify({ type: 'join', name: '  Hero  ', role: 'DD' })
      );
      expect(msg).toEqual({ type: 'join', name: 'Hero', role: 'DD' });
    });

    it('rejects join with invalid role', () => {
      const msg = parseClientMessage(
        JSON.stringify({ type: 'join', name: 'Hero', role: 'INVALID' })
      );
      expect(msg).toBeNull();
    });

    it('parses valid input message', () => {
      const msg = parseClientMessage(
        JSON.stringify({
          type: 'input',
          seq: 1,
          moveX: 0,
          moveY: 0,
          aimX: 1,
          aimY: 0,
        })
      );
      expect(msg?.type).toBe('input');
    });

    it('parses ping and choose_perk messages', () => {
      const ping = parseClientMessage(JSON.stringify({ type: 'ping', t: 1234 }));
      expect(ping).toEqual({ type: 'ping', t: 1234 });

      const perk = parseClientMessage(
        JSON.stringify({ type: 'choose_perk', perkId: 'perk_1' })
      );
      expect(perk).toEqual({ type: 'choose_perk', perkId: 'perk_1' });
    });

    it('returns null on invalid JSON or unknown types', () => {
      expect(parseClientMessage('{invalid-json')).toBeNull();
      expect(parseClientMessage(JSON.stringify({ type: 'unknown' }))).toBeNull();
    });
  });
});
