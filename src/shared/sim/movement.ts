import { MAP_RADIUS, ROLE_CONFIGS } from '../config.js';
import type { MovementEntityState, StatusEffectType } from '../types.js';

export interface SpeedModifierEffect {
  type: StatusEffectType;
  magnitude?: number;
  remaining?: number;
}

/** Computes aggregate movement speed multiplier from active status effects. */
export function computeMoveSpeedMultiplier(
  effects: readonly SpeedModifierEffect[],
  includeExpired: boolean = false
): number {
  let mul = 1;
  for (const eff of effects) {
    if (!includeExpired && eff.remaining !== undefined && eff.remaining <= 0) {
      continue;
    }
    if (eff.type === 'SLOW') {
      const mag = eff.magnitude ?? ROLE_CONFIGS.TANK.ability1.slowMagnitude;
      mul *= Math.max(0.1, 1 - mag);
    } else if (eff.type === 'OVERCHARGE') {
      mul *= 1 + ROLE_CONFIGS.HEAL.ability2.overchargeMoveSpeedBonus;
    } else if (eff.type === 'STUN') {
      return 0;
    }
  }
  return mul;
}

/** Computes dash velocity along movement direction, falling back to aim when idle. */
export function computeDashImpulse(
  moveX: number,
  moveY: number,
  aimX: number,
  aimY: number,
  dashSpeed: number
): { dashVx: number; dashVy: number } {
  let dirX = moveX;
  let dirY = moveY;
  const len = Math.hypot(dirX, dirY);
  if (len > 0.1) {
    dirX /= len;
    dirY /= len;
  } else {
    dirX = aimX;
    dirY = aimY;
  }
  return {
    dashVx: dirX * dashSpeed,
    dashVy: dirY * dashSpeed,
  };
}

export interface StepMovementParams {
  moveX: number;
  moveY: number;
  baseSpeed: number;
  moveSpeedMul?: number;
  dt: number;
  now: number;
  mapRadius?: number;
  stunned?: boolean;
}

export function clampToArena(
  x: number,
  y: number,
  radius: number,
  mapRadius: number = MAP_RADIUS
): { x: number; y: number } {
  const maxDist = Math.max(0, mapRadius - radius);
  const distSq = x * x + y * y;
  if (distSq > maxDist * maxDist && distSq > 0) {
    const dist = Math.sqrt(distSq);
    const scale = maxDist / dist;
    return { x: x * scale, y: y * scale };
  }
  return { x, y };
}

export function stepMovement(
  state: MovementEntityState,
  params: StepMovementParams
): void {
  const {
    moveX,
    moveY,
    baseSpeed,
    moveSpeedMul = 1,
    dt,
    now,
    mapRadius = MAP_RADIUS,
    stunned = false,
  } = params;

  if (stunned) {
    state.vx = 0;
    state.vy = 0;
    state.dashVx = 0;
    state.dashVy = 0;
    state.dashUntil = 0;
    return;
  }

  if (now < state.dashUntil) {
    state.vx = state.dashVx;
    state.vy = state.dashVy;
  } else {
    state.dashVx = 0;
    state.dashVy = 0;

    let mx = moveX;
    let my = moveY;
    const len = Math.hypot(mx, my);
    if (len > 1) {
      mx /= len;
      my /= len;
    }

    const effectiveSpeed = Math.max(0, baseSpeed * Math.max(0, moveSpeedMul));
    state.vx = mx * effectiveSpeed;
    state.vy = my * effectiveSpeed;
  }

  const nextX = state.x + state.vx * dt;
  const nextY = state.y + state.vy * dt;
  const clamped = clampToArena(nextX, nextY, state.radius, mapRadius);
  state.x = clamped.x;
  state.y = clamped.y;
}
