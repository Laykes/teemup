import { describe, expect, it } from 'vitest';
import { clampToArena, stepMovement } from '../src/shared/sim/movement.js';
import type { MovementEntityState } from '../src/shared/types.js';

describe('Movement & Arena Clamping', () => {
  it('clampToArena constrains entity within radius limit', () => {
    const mapRadius = 1000;
    const radius = 20;
    const maxDist = 980;

    const pInside = clampToArena(500, 500, radius, mapRadius);
    expect(pInside.x).toBe(500);
    expect(pInside.y).toBe(500);

    const pOutsideX = clampToArena(1200, 0, radius, mapRadius);
    expect(pOutsideX.x).toBeCloseTo(maxDist);
    expect(pOutsideX.y).toBe(0);

    const pDiag = clampToArena(1000, 1000, radius, mapRadius);
    const dist = Math.hypot(pDiag.x, pDiag.y);
    expect(dist).toBeCloseTo(maxDist);
  });

  it('normalizes movement vector if magnitude exceeds 1', () => {
    const state: MovementEntityState = {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      radius: 10,
      dashVx: 0,
      dashVy: 0,
      dashUntil: 0,
    };

    stepMovement(state, {
      moveX: 1,
      moveY: 1,
      baseSpeed: 100,
      moveSpeedMul: 1,
      dt: 1.0,
      now: 0,
      mapRadius: 1000,
    });

    const speed = Math.hypot(state.vx, state.vy);
    expect(speed).toBeCloseTo(100);
    expect(state.x).toBeCloseTo(100 / Math.SQRT2);
    expect(state.y).toBeCloseTo(100 / Math.SQRT2);
  });

  it('applies moveSpeedMul to effective speed', () => {
    const state: MovementEntityState = {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      radius: 10,
      dashVx: 0,
      dashVy: 0,
      dashUntil: 0,
    };

    stepMovement(state, {
      moveX: 1,
      moveY: 0,
      baseSpeed: 200,
      moveSpeedMul: 0.5,
      dt: 0.5,
      now: 0,
      mapRadius: 1000,
    });

    expect(state.vx).toBe(100);
    expect(state.x).toBe(50);
  });

  it('dash impulse overrides move vector while now < dashUntil', () => {
    const state: MovementEntityState = {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      radius: 10,
      dashVx: 500,
      dashVy: 0,
      dashUntil: 1.0,
    };

    stepMovement(state, {
      moveX: -1,
      moveY: 0,
      baseSpeed: 100,
      dt: 0.1,
      now: 0.5,
      mapRadius: 1000,
    });

    expect(state.vx).toBe(500);
    expect(state.x).toBe(50);

    stepMovement(state, {
      moveX: -1,
      moveY: 0,
      baseSpeed: 100,
      dt: 0.1,
      now: 1.0,
      mapRadius: 1000,
    });

    expect(state.vx).toBe(-100);
    expect(state.dashVx).toBe(0);
    expect(state.x).toBe(40);
  });

  it('stunned state halts movement completely', () => {
    const state: MovementEntityState = {
      x: 50,
      y: 50,
      vx: 100,
      vy: 100,
      radius: 10,
      dashVx: 200,
      dashVy: 200,
      dashUntil: 5.0,
    };

    stepMovement(state, {
      moveX: 1,
      moveY: 0,
      baseSpeed: 200,
      dt: 0.1,
      now: 1.0,
      stunned: true,
      mapRadius: 1000,
    });

    expect(state.vx).toBe(0);
    expect(state.vy).toBe(0);
    expect(state.dashVx).toBe(0);
    expect(state.dashUntil).toBe(0);
    expect(state.x).toBe(50);
    expect(state.y).toBe(50);
  });
});
