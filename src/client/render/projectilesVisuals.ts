import type {
  ProjectileKind,
  ProjectileNetState,
} from '../../shared/types.js';

export type ProjectileVisualRenderer = (
  ctx: CanvasRenderingContext2D,
  proj: ProjectileNetState,
  nowMs: number
) => void;

export const PROJECTILE_VISUAL_RENDERERS: Record<
  ProjectileKind,
  ProjectileVisualRenderer
> = {
  HEAL_BOLT(ctx, p, nowMs) {
    const speed = Math.hypot(p.vx, p.vy);
    const r = p.radius;
    const dirX = speed > 1e-4 ? p.vx / speed : 1;
    const dirY = speed > 1e-4 ? p.vy / speed : 0;

    ctx.save();
    ctx.strokeStyle = 'rgba(0, 255, 136, 0.35)';
    ctx.lineWidth = r * 0.9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x - dirX * r * 2.8, p.y - dirY * r * 2.8);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();

    ctx.fillStyle = 'rgba(167, 243, 208, 0.75)';
    ctx.beginPath();
    ctx.arc(p.x - dirX * r * 2.1, p.y - dirY * r * 2.1, r * 0.3, 0, Math.PI * 2);
    ctx.fill();

    ctx.translate(p.x, p.y);
    ctx.rotate(nowMs * 0.008);

    ctx.fillStyle = 'rgba(0, 255, 136, 0.22)';
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.2, 0, Math.PI * 2);
    ctx.fill();

    const tip = r * 1.3;
    const waist = r * 0.38;
    ctx.fillStyle = '#00ff88';
    ctx.strokeStyle = '#a7f3d0';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -tip);
    ctx.lineTo(waist, -waist);
    ctx.lineTo(tip, 0);
    ctx.lineTo(waist, waist);
    ctx.lineTo(0, tip);
    ctx.lineTo(-waist, waist);
    ctx.lineTo(-tip, 0);
    ctx.lineTo(-waist, -waist);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.48);
    ctx.lineTo(r * 0.48, 0);
    ctx.lineTo(0, r * 0.48);
    ctx.lineTo(-r * 0.48, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  },

  DD_PLASMA(ctx, p) {
    const speed = Math.hypot(p.vx, p.vy);
    const angle = speed > 1e-4 ? Math.atan2(p.vy, p.vx) : 0;
    const r = p.radius;

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(angle);

    ctx.strokeStyle = 'rgba(255, 42, 85, 0.32)';
    ctx.lineWidth = r * 1.15;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-r * 3.8, 0);
    ctx.lineTo(-r * 0.3, 0);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(251, 146, 60, 0.72)';
    ctx.lineWidth = r * 0.45;
    ctx.beginPath();
    ctx.moveTo(-r * 2.6, 0);
    ctx.lineTo(r * 0.4, 0);
    ctx.stroke();

    ctx.fillStyle = '#ff2a55';
    ctx.strokeStyle = '#fda4af';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(r * 1.9, 0);
    ctx.lineTo(-r * 1.05, r * 0.95);
    ctx.lineTo(-r * 0.45, 0);
    ctx.lineTo(-r * 1.05, -r * 0.95);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fff1f2';
    ctx.beginPath();
    ctx.moveTo(r * 1.3, 0);
    ctx.lineTo(-r * 0.2, r * 0.35);
    ctx.lineTo(-r * 0.55, 0);
    ctx.lineTo(-r * 0.2, -r * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  },
};
