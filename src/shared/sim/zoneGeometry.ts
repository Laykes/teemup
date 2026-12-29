import type { ZoneVariant } from '../types.js';

export interface ZoneGeometryLike {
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

export function normalizeAngleDiff(a: number, b: number): number {
  let diff = Math.abs(a - b) % (Math.PI * 2);
  if (diff > Math.PI) {
    diff = Math.PI * 2 - diff;
  }
  return diff;
}

function unitDir(dirX?: number, dirY?: number): { x: number; y: number } {
  const dx = dirX ?? 1;
  const dy = dirY ?? 0;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-6) {
    return { x: 1, y: 0 };
  }
  return { x: dx / len, y: dy / len };
}

export function isShapedHazardVariant(variant?: ZoneVariant): boolean {
  return (
    variant === 'BOSS_RING_OUTER' ||
    variant === 'BOSS_BEAM_LANE' ||
    variant === 'BOSS_SECTOR_SWEEP' ||
    variant === 'BOSS_LABYRINTH_ARC' ||
    variant === 'BOSS_LABYRINTH_WALL'
  );
}

export function isPointInZone(
  px: number,
  py: number,
  zone: ZoneGeometryLike,
  padding = 0
): boolean {
  const dx = px - zone.x;
  const dy = py - zone.y;
  const variant = zone.variant;

  if (variant === 'BOSS_RING_OUTER') {
    const dist = Math.hypot(dx, dy);
    const inner = zone.innerRadius ?? 0;
    return dist >= Math.max(0, inner - padding) && dist <= zone.radius + padding;
  }

  if (variant === 'BOSS_BEAM_LANE' || variant === 'BOSS_LABYRINTH_WALL') {
    const u = unitDir(zone.dirX, zone.dirY);
    const along = dx * u.x + dy * u.y;
    const perp = Math.abs(-dx * u.y + dy * u.x);
    const start = zone.innerRadius ?? 0;
    const hw = zone.halfWidth ?? 36;
    return (
      along >= start - padding &&
      along <= zone.radius + padding &&
      perp <= hw + padding
    );
  }

  if (variant === 'BOSS_SECTOR_SWEEP') {
    const dist = Math.hypot(dx, dy);
    if (dist > zone.radius + padding) return false;
    if (dist <= Math.max(1e-4, padding)) return true;
    const u = unitDir(zone.dirX, zone.dirY);
    const pointAngle = Math.atan2(dy, dx);
    const dirAngle = Math.atan2(u.y, u.x);
    const halfArc = (zone.angleRad ?? Math.PI / 4) * 0.5;
    const angularPad = Math.asin(Math.min(1, padding / Math.max(dist, 1)));
    return normalizeAngleDiff(pointAngle, dirAngle) <= halfArc + angularPad;
  }

  if (variant === 'BOSS_LABYRINTH_ARC') {
    const dist = Math.hypot(dx, dy);
    const inner = zone.innerRadius ?? Math.max(0, zone.radius - 50);
    if (dist < Math.max(0, inner - padding) || dist > zone.radius + padding) {
      return false;
    }
    const u = unitDir(zone.dirX, zone.dirY);
    const pointAngle = Math.atan2(dy, dx);
    const gapAngle = Math.atan2(u.y, u.x);
    const halfGap = (zone.angleRad ?? 0.6) * 0.5;
    const angularPad = Math.asin(Math.min(0.95, padding / Math.max(dist, 1)));
    const effectiveHalfGap = Math.max(0.05, halfGap - angularPad);
    return normalizeAngleDiff(pointAngle, gapAngle) > effectiveHalfGap;
  }

  return Math.hypot(dx, dy) <= zone.radius + padding;
}

export function computeZoneEscapeVector(
  px: number,
  py: number,
  zone: ZoneGeometryLike
): { x: number; y: number } {
  const dx = px - zone.x;
  const dy = py - zone.y;
  const dist = Math.hypot(dx, dy);
  const variant = zone.variant;

  if (variant === 'BOSS_RING_OUTER') {
    if (dist <= 1e-5) return { x: 0, y: 0 };
    return { x: -dx / dist, y: -dy / dist };
  }

  if (variant === 'BOSS_BEAM_LANE' || variant === 'BOSS_LABYRINTH_WALL') {
    const u = unitDir(zone.dirX, zone.dirY);
    const cross = -dx * u.y + dy * u.x;
    const side = cross >= 0 ? 1 : -1;
    return { x: -u.y * side, y: u.x * side };
  }

  if (variant === 'BOSS_SECTOR_SWEEP') {
    if (dist <= 1e-5) {
      const u = unitDir(zone.dirX, zone.dirY);
      return { x: -u.x, y: -u.y };
    }
    const u = unitDir(zone.dirX, zone.dirY);
    const pointAngle = Math.atan2(dy, dx);
    const dirAngle = Math.atan2(u.y, u.x);
    let signed = pointAngle - dirAngle;
    while (signed > Math.PI) signed -= Math.PI * 2;
    while (signed < -Math.PI) signed += Math.PI * 2;
    const side = signed >= 0 ? 1 : -1;
    const tx = (-dy / dist) * side;
    const ty = (dx / dist) * side;
    return { x: tx, y: ty };
  }

  if (variant === 'BOSS_LABYRINTH_ARC') {
    const inner = zone.innerRadius ?? Math.max(0, zone.radius - 50);
    const midR = (inner + zone.radius) * 0.5;
    if (dist <= 1e-5) {
      return unitDir(zone.dirX, zone.dirY);
    }
    const radialSign = dist >= midR ? 1 : -1;
    const rx = (dx / dist) * radialSign;
    const ry = (dy / dist) * radialSign;

    const u = unitDir(zone.dirX, zone.dirY);
    const pointAngle = Math.atan2(dy, dx);
    const gapAngle = Math.atan2(u.y, u.x);
    let signed = gapAngle - pointAngle;
    while (signed > Math.PI) signed -= Math.PI * 2;
    while (signed < -Math.PI) signed += Math.PI * 2;
    const tangentSign = signed >= 0 ? 1 : -1;
    const tx = (-dy / dist) * tangentSign;
    const ty = (dx / dist) * tangentSign;

    const vx = rx + tx * 0.55;
    const vy = ry + ty * 0.55;
    const vLen = Math.hypot(vx, vy);
    if (vLen <= 1e-6) return { x: rx, y: ry };
    return { x: vx / vLen, y: vy / vLen };
  }

  if (dist <= 1e-5) {
    return { x: 1, y: 0 };
  }
  return { x: dx / dist, y: dy / dist };
}
