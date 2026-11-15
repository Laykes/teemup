import type { ZoneNetState } from '../../shared/types.js';

export function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function zoneProgress(zone: ZoneNetState): number {
  return clamp01(1 - zone.remaining / Math.max(0.001, zone.duration));
}

export function drawPlusIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  lineWidth = 2
): void {
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(x - size, y);
  ctx.lineTo(x + size, y);
  ctx.moveTo(x, y - size);
  ctx.lineTo(x, y + size);
  ctx.stroke();
}

export function drawUpChevron(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  lineWidth = 2
): void {
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(x - size, y + size * 0.45);
  ctx.lineTo(x, y - size * 0.55);
  ctx.lineTo(x + size, y + size * 0.45);
  ctx.stroke();
}

export function drawDiamond(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number
): void {
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.lineTo(x + radius, y);
  ctx.lineTo(x, y + radius);
  ctx.lineTo(x - radius, y);
  ctx.closePath();
}

export function drawInwardRadialChevron(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  angle: number,
  radius: number,
  size: number,
  color: string
): void {
  const px = cx + Math.cos(angle) * radius;
  const py = cy + Math.sin(angle) * radius;
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(angle + Math.PI);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(-size * 0.7, -size * 0.8);
  ctx.lineTo(size * 0.5, 0);
  ctx.lineTo(-size * 0.7, size * 0.8);
  ctx.stroke();
  ctx.restore();
}
