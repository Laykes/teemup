import {
  BOSS_CRATER_RADIUS,
  BOT_CONFIG,
  MAP_RADIUS,
} from '../../shared/config.js';
import {
  computeZoneEscapeVector,
  isPointInZone,
  isShapedHazardVariant,
} from '../../shared/sim/zoneGeometry.js';
import type { SpatialEntity, ZoneVariant } from '../../shared/types.js';

export interface Vec2 {
  x: number;
  y: number;
}

export interface HazardLike {
  x: number;
  y: number;
  radius: number;
  variant?: ZoneVariant;
  innerRadius?: number;
  dirX?: number;
  dirY?: number;
  angleRad?: number;
  halfWidth?: number;
}

export function normalizeVec(x: number, y: number): Vec2 {
  const len = Math.hypot(x, y);
  if (len <= 1e-6) return { x: 0, y: 0 };
  return { x: x / len, y: y / len };
}

export function clampVecMagnitude(x: number, y: number, maxMag = 1): Vec2 {
  const len = Math.hypot(x, y);
  if (len <= 1e-6) return { x: 0, y: 0 };
  if (len <= maxMag) return { x, y };
  return { x: (x / len) * maxMag, y: (y / len) * maxMag };
}

export function seek(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number
): Vec2 {
  return normalizeVec(toX - fromX, toY - fromY);
}

export function flee(
  fromX: number,
  fromY: number,
  threatX: number,
  threatY: number
): Vec2 {
  const dx = fromX - threatX;
  const dy = fromY - threatY;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-5) {
    // Deterministic fallback direction away from origin or along +X
    const centerLen = Math.hypot(fromX, fromY);
    if (centerLen > 1e-5) {
      return { x: -fromX / centerLen, y: -fromY / centerLen };
    }
    return { x: 1, y: 0 };
  }
  return { x: dx / len, y: dy / len };
}

export function arrive(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  stopRadius = 24,
  slowRadius = 120
): Vec2 {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const dist = Math.hypot(dx, dy);
  if (dist <= stopRadius || dist <= 1e-5) {
    return { x: 0, y: 0 };
  }
  const factor =
    slowRadius > stopRadius
      ? Math.min(1, (dist - stopRadius) / (slowRadius - stopRadius))
      : 1;
  return {
    x: (dx / dist) * factor,
    y: (dy / dist) * factor,
  };
}

export function orbit(
  fromX: number,
  fromY: number,
  centerX: number,
  centerY: number,
  desiredRadius: number,
  clockwise = true
): Vec2 {
  const dx = fromX - centerX;
  const dy = fromY - centerY;
  const dist = Math.hypot(dx, dy);
  if (dist <= 1e-5) {
    return { x: 1, y: 0 };
  }

  const radialX = dx / dist;
  const radialY = dy / dist;

  const tangentX = clockwise ? -radialY : radialY;
  const tangentY = clockwise ? radialX : -radialX;

  const radialError = (desiredRadius - dist) / Math.max(40, desiredRadius);
  const clampedRadial = Math.max(-1, Math.min(1, radialError * 1.6));

  return normalizeVec(
    tangentX * 0.75 + radialX * clampedRadial,
    tangentY * 0.75 + radialY * clampedRadial
  );
}

export function separation(
  self: Pick<SpatialEntity, 'id' | 'x' | 'y' | 'radius'>,
  neighbors: Iterable<Pick<SpatialEntity, 'id' | 'x' | 'y' | 'radius'>>,
  separationRadius: number = BOT_CONFIG.separationRadius
): Vec2 {
  let sx = 0;
  let sy = 0;

  for (const other of neighbors) {
    if (other.id === self.id) continue;
    const dx = self.x - other.x;
    const dy = self.y - other.y;
    const dist = Math.hypot(dx, dy);
    const minDist = Math.max(separationRadius, self.radius + other.radius + 14);
    if (dist < minDist) {
      if (dist <= 1e-5) {
        sx += 1;
      } else {
        const weight = (minDist - dist) / minDist;
        sx += (dx / dist) * weight;
        sy += (dy / dist) * weight;
      }
    }
  }

  return clampVecMagnitude(sx, sy, 1);
}

export function hazardAvoidance(
  self: Pick<SpatialEntity, 'x' | 'y' | 'radius'>,
  hazards: Iterable<HazardLike>,
  safetyMargin: number = BOT_CONFIG.hazardSafetyMargin
): Vec2 {
  let escapeX = 0;
  let escapeY = 0;

  for (const hz of hazards) {
    if (isShapedHazardVariant(hz.variant)) {
      const pad = self.radius + safetyMargin * 0.45;
      if (isPointInZone(self.x, self.y, hz, pad)) {
        const dir = computeZoneEscapeVector(self.x, self.y, hz);
        escapeX += dir.x * 1.5;
        escapeY += dir.y * 1.5;
      }
      continue;
    }

    const dx = self.x - hz.x;
    const dy = self.y - hz.y;
    const dist = Math.hypot(dx, dy);
    const safeDist = hz.radius + self.radius + safetyMargin;

    if (dist < safeDist) {
      const dir = flee(self.x, self.y, hz.x, hz.y);
      const urgency = 1 + (safeDist - dist) / Math.max(1, hz.radius);
      escapeX += dir.x * urgency;
      escapeY += dir.y * urgency;
    }
  }

  return normalizeVec(escapeX, escapeY);
}

export function preventHazardEntry(
  self: Pick<SpatialEntity, 'x' | 'y' | 'radius'>,
  desiredMove: Vec2,
  hazards: Iterable<HazardLike>,
  safetyMargin: number = BOT_CONFIG.hazardSafetyMargin
): Vec2 {
  const avoidance = hazardAvoidance(self, hazards, safetyMargin);
  if (Math.hypot(avoidance.x, avoidance.y) > 0.01) {
    return avoidance;
  }

  // Look ahead ~0.25s to avoid stepping back into an active telegraph
  const lookAheadDist = 70;
  const nextX = self.x + desiredMove.x * lookAheadDist;
  const nextY = self.y + desiredMove.y * lookAheadDist;

  for (const hz of hazards) {
    if (isShapedHazardVariant(hz.variant)) {
      const pad = self.radius + safetyMargin * 0.35;
      if (isPointInZone(nextX, nextY, hz, pad)) {
        const away = computeZoneEscapeVector(self.x, self.y, hz);
        const dot = desiredMove.x * away.x + desiredMove.y * away.y;
        if (dot < 0) {
          const tx = desiredMove.x - dot * away.x + away.x * 0.35;
          const ty = desiredMove.y - dot * away.y + away.y * 0.35;
          return normalizeVec(tx, ty);
        }
      }
      continue;
    }

    const nextDist = Math.hypot(nextX - hz.x, nextY - hz.y);
    const safeDist = hz.radius + self.radius + safetyMargin * 0.8;
    if (nextDist < safeDist) {
      // Project movement tangent to hazard circle
      const away = flee(self.x, self.y, hz.x, hz.y);
      const dot = desiredMove.x * away.x + desiredMove.y * away.y;
      if (dot < 0) {
        const tx = desiredMove.x - dot * away.x + away.x * 0.35;
        const ty = desiredMove.y - dot * away.y + away.y * 0.35;
        return normalizeVec(tx, ty);
      }
    }
  }

  return desiredMove;
}

export function arenaBoundarySteering(
  self: Pick<SpatialEntity, 'x' | 'y' | 'radius'>,
  avoidInnerCrater = false
): Vec2 {
  const distFromCenter = Math.hypot(self.x, self.y);
  const maxSafeRadius = MAP_RADIUS - self.radius - 90;

  if (distFromCenter > maxSafeRadius && distFromCenter > 1e-5) {
    const pullIn = Math.min(1, (distFromCenter - maxSafeRadius) / 140);
    return {
      x: (-self.x / distFromCenter) * pullIn,
      y: (-self.y / distFromCenter) * pullIn,
    };
  }

  if (
    avoidInnerCrater &&
    distFromCenter < BOSS_CRATER_RADIUS + 80 &&
    distFromCenter > 1e-5
  ) {
    const pushOut = Math.min(
      1,
      (BOSS_CRATER_RADIUS + 80 - distFromCenter) / 120
    );
    return {
      x: (self.x / distFromCenter) * pushOut,
      y: (self.y / distFromCenter) * pushOut,
    };
  }

  return { x: 0, y: 0 };
}

export function applyAimSpread(
  aimX: number,
  aimY: number,
  distance: number,
  spreadNoise: number,
  baseSpreadRad = BOT_CONFIG.aimSpreadBaseRad,
  spreadPerDistRad = BOT_CONFIG.aimSpreadPerDistRad
): Vec2 {
  const norm = normalizeVec(aimX, aimY);
  if (norm.x === 0 && norm.y === 0) return { x: 1, y: 0 };

  const maxAngle = baseSpreadRad + distance * spreadPerDistRad;
  // spreadNoise in [-1, 1]
  const deltaAngle = spreadNoise * maxAngle;
  const baseAngle = Math.atan2(norm.y, norm.x);
  const finalAngle = baseAngle + deltaAngle;
  return {
    x: Math.cos(finalAngle),
    y: Math.sin(finalAngle),
  };
}
