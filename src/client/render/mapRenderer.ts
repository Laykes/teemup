import {
  BOSS_CRATER_RADIUS,
  MAP_RADIUS,
  MIDDLE_RING_RADIUS,
  SPATIAL_CELL_SIZE,
} from '../../shared/config.js';

export class MapRenderer {
  public render(
    ctx: CanvasRenderingContext2D,
    cameraX: number,
    cameraY: number,
    viewW: number,
    viewH: number
  ): void {
    const left = cameraX - viewW / 2;
    const right = cameraX + viewW / 2;
    const top = cameraY - viewH / 2;
    const bottom = cameraY + viewH / 2;

    const gridStep = SPATIAL_CELL_SIZE;
    const startX = Math.floor(left / gridStep) * gridStep;
    const endX = Math.ceil(right / gridStep) * gridStep;
    const startY = Math.floor(top / gridStep) * gridStep;
    const endY = Math.ceil(bottom / gridStep) * gridStep;

    ctx.save();
    ctx.strokeStyle = '#111927';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = startX; x <= endX; x += gridStep) {
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
    }
    for (let y = startY; y <= endY; y += gridStep) {
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
    }
    ctx.stroke();
    ctx.restore();

    // Boss Crater Fill & Border (muted violet landmark so red on the floor exclusively signals active danger)
    ctx.save();
    ctx.fillStyle = 'rgba(139, 92, 246, 0.04)';
    ctx.beginPath();
    ctx.arc(0, 0, BOSS_CRATER_RADIUS, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(167, 139, 250, 0.28)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 8]);
    ctx.stroke();
    ctx.restore();

    // Middle Ring Border
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 168, 255, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, MIDDLE_RING_RADIUS, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Outer Ring / Map Boundary
    ctx.save();
    ctx.strokeStyle = '#00a8ff';
    ctx.shadowColor = '#00a8ff';
    ctx.shadowBlur = 18;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(0, 0, MAP_RADIUS, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Center Crosshair Marker
    ctx.save();
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.32)';
    ctx.lineWidth = 1.5;
    const crossSize = 30;
    ctx.beginPath();
    ctx.moveTo(-crossSize, 0);
    ctx.lineTo(crossSize, 0);
    ctx.moveTo(0, -crossSize);
    ctx.lineTo(0, crossSize);
    ctx.stroke();
    ctx.restore();
  }
}
