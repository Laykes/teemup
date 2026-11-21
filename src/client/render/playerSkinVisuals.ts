import type { PlayerSkinId } from '../../shared/cosmetics.js';

export type SkinVisualRenderer = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  nowMs: number
) => void;

export const PLAYER_SKIN_RENDERERS: Record<PlayerSkinId, SkinVisualRenderer> = {
  default: () => {},

  plasma_vortex(ctx, x, y, radius, nowMs) {
    const rot = nowMs * 0.004;
    const arcR = radius * 0.7;
    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const angle = rot + (i * 2 * Math.PI) / 3;
      const isCyan = i % 2 === 0;

      // Soft outer halo stroke instead of expensive shadowBlur
      ctx.strokeStyle = isCyan
        ? 'rgba(56, 189, 248, 0.28)'
        : 'rgba(232, 121, 249, 0.28)';
      ctx.lineWidth = 5.4;
      ctx.beginPath();
      ctx.arc(x, y, arcR, angle, angle + (Math.PI * 2) / 4.5);
      ctx.stroke();

      ctx.strokeStyle = isCyan ? '#38bdf8' : '#e879f9';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }
    ctx.restore();
  },

  cyber_hex(ctx, x, y, radius, nowMs) {
    const rot = nowMs * 0.002;
    const hexR = radius * 0.62;
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = rot + (i * Math.PI) / 3;
      const hx = x + Math.cos(a) * hexR;
      const hy = y + Math.sin(a) * hexR;
      if (i === 0) ctx.moveTo(hx, hy);
      else ctx.lineTo(hx, hy);
    }
    ctx.closePath();

    ctx.strokeStyle = 'rgba(34, 211, 238, 0.26)';
    ctx.lineWidth = 5.2;
    ctx.stroke();

    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = 'rgba(250, 204, 21, 0.3)';
    ctx.beginPath();
    ctx.arc(x, y, 5.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  },

  void_star(ctx, x, y, radius, nowMs) {
    const pulseR = radius * (0.48 + 0.08 * Math.sin(nowMs * 0.008));
    ctx.save();
    ctx.fillStyle = '#02040a';
    ctx.beginPath();
    ctx.arc(x, y, radius * 0.68, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(192, 132, 252, 0.28)';
    ctx.lineWidth = 6.5;
    ctx.beginPath();
    ctx.arc(x, y, pulseR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#a855f7';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.restore();
  },

  celestial_prime(ctx, x, y, radius, nowMs) {
    const rot = nowMs * 0.0015;
    const rOuter = radius * 0.65;
    const rInner = radius * 0.22;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);

    ctx.fillStyle = 'rgba(253, 224, 71, 0.22)';
    ctx.beginPath();
    ctx.arc(0, 0, rOuter * 0.95, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#fde047';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const r = i % 2 === 0 ? rOuter : rInner;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  },
};

export function renderPlayerSkinCore(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  skin: string,
  nowMs: number
): void {
  const renderer =
    PLAYER_SKIN_RENDERERS[skin as PlayerSkinId] ??
    PLAYER_SKIN_RENDERERS.default;
  renderer(ctx, x, y, radius, nowMs);
}
