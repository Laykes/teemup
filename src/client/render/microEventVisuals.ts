import { MICRO_EVENT_META } from '../../shared/config.js';
import type { MicroEventNetState, PlayerNetState } from '../../shared/types.js';
import {
  clamp01,
  drawDiamond,
  drawInwardRadialChevron,
} from './drawPrimitives.js';
import { isCircleInViewport, type ViewportBounds } from './viewport.js';

export function renderMicroEventWorldFx(
  ctx: CanvasRenderingContext2D,
  microEvent: MicroEventNetState | null | undefined,
  playerMap: ReadonlyMap<string, PlayerNetState>,
  nowMs: number,
  viewport?: ViewportBounds
): void {
  if (!microEvent || microEvent.phase !== 'ACTIVE') return;

  const cullRadius = Math.max(microEvent.maxRadius ?? microEvent.radius, 140) + 64;
  if (!isCircleInViewport(microEvent.x, microEvent.y, cullRadius, viewport)) {
    return;
  }

  const pulse = 0.85 + 0.15 * Math.sin(nowMs * 0.008);
  const rot = nowMs * 0.0014;

  if (microEvent.kind === 'OVERCHARGE_SHRINE') {
    const r = Math.max(24, microEvent.radius);
    const maxR = Math.max(r, microEvent.maxRadius ?? r);
    const isHolding = (microEvent.playersInside ?? 0) > 0;
    const progress = clamp01(microEvent.progress);

    ctx.save();

    if (maxR > r + 4) {
      ctx.strokeStyle = 'rgba(0, 255, 136, 0.22)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([10, 10]);
      ctx.beginPath();
      ctx.arc(microEvent.x, microEvent.y, maxR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const grad = ctx.createRadialGradient(
      microEvent.x,
      microEvent.y,
      r * 0.1,
      microEvent.x,
      microEvent.y,
      r
    );
    grad.addColorStop(
      0,
      isHolding ? 'rgba(0, 255, 136, 0.24)' : 'rgba(0, 255, 136, 0.1)'
    );
    grad.addColorStop(
      0.72,
      isHolding ? 'rgba(34, 211, 238, 0.16)' : 'rgba(34, 211, 238, 0.08)'
    );
    grad.addColorStop(
      1,
      isHolding ? 'rgba(0, 255, 136, 0.36)' : 'rgba(0, 255, 136, 0.22)'
    );
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(microEvent.x, microEvent.y, r, 0, Math.PI * 2);
    ctx.fill();

    // Shrinking neon perimeter ring with layered halo instead of shadowBlur
    ctx.beginPath();
    ctx.arc(microEvent.x, microEvent.y, r, 0, Math.PI * 2);
    ctx.strokeStyle = isHolding
      ? 'rgba(0, 255, 136, 0.28)'
      : 'rgba(74, 222, 128, 0.22)';
    ctx.lineWidth = isHolding ? 11 : 8;
    ctx.stroke();

    ctx.strokeStyle = isHolding ? '#00ff88' : '#4ade80';
    ctx.lineWidth = isHolding ? 4 : 3;
    ctx.stroke();

    ctx.strokeStyle = '#67e8f9';
    ctx.lineWidth = 2.4;
    for (let i = 0; i < 4; i++) {
      const a = rot + (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(microEvent.x, microEvent.y, r + 8, a, a + 0.52);
      ctx.stroke();
    }

    for (let i = 0; i < 4; i++) {
      drawInwardRadialChevron(
        ctx,
        microEvent.x,
        microEvent.y,
        -rot * 0.6 + (i * Math.PI) / 2,
        r - 12,
        8,
        isHolding ? '#fde047' : '#bbf7d0'
      );
    }

    const coreRingR = 38;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(microEvent.x, microEvent.y, coreRingR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = isHolding ? '#fde047' : '#00ff88';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.arc(
      microEvent.x,
      microEvent.y,
      coreRingR,
      -Math.PI / 2,
      -Math.PI / 2 + Math.PI * 2 * progress
    );
    ctx.stroke();

    ctx.fillStyle = '#064e3b';
    ctx.strokeStyle = '#00ff88';
    ctx.lineWidth = 2.5;
    drawDiamond(ctx, microEvent.x, microEvent.y, 19 * pulse);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isHolding ? '#fef08a' : '#a7f3d0';
    drawDiamond(ctx, microEvent.x, microEvent.y, 9 * pulse);
    ctx.fill();

    // Energy tether beams using shared playerMap (zero spread/Set allocation)
    const rSq = r * r;
    for (const p of playerMap.values()) {
      if (p.dead) continue;
      const dx = p.x - microEvent.x;
      const dy = p.y - microEvent.y;
      if (dx * dx + dy * dy <= rSq) {
        ctx.strokeStyle = 'rgba(0, 255, 136, 0.55)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(microEvent.x, microEvent.y);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();

        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(microEvent.x, microEvent.y);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
    }

    const holdLeft = (microEvent.holdRemaining ?? 0).toFixed(1);
    ctx.font = '900 12px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = isHolding ? '#fef08a' : '#a7f3d0';
    ctx.fillText(
      isHolding
        ? `◈ OVERCHARGE SHRINE • HOLD ${holdLeft}s (${microEvent.playersInside} INSIDE)`
        : `◈ OVERCHARGE SHRINE • STAND INSIDE (${holdLeft}s)`,
      microEvent.x,
      microEvent.y - 52
    );

    ctx.restore();
    return;
  }

  if (microEvent.kind === 'SWARM_FRENZY') {
    const r = Math.max(80, microEvent.radius);
    ctx.save();

    const grad = ctx.createRadialGradient(
      microEvent.x,
      microEvent.y,
      r * 0.25,
      microEvent.x,
      microEvent.y,
      r
    );
    grad.addColorStop(0, 'rgba(245, 158, 11, 0.03)');
    grad.addColorStop(0.75, 'rgba(232, 121, 249, 0.08)');
    grad.addColorStop(1, 'rgba(245, 158, 11, 0.22)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(microEvent.x, microEvent.y, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(245, 158, 11, 0.72)';
    ctx.lineWidth = 3;
    ctx.setLineDash([18, 10]);
    ctx.beginPath();
    ctx.arc(microEvent.x, microEvent.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 2.4;
    for (let i = 0; i < 12; i++) {
      const a = rot + (i * Math.PI) / 6;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      ctx.beginPath();
      ctx.moveTo(microEvent.x + cos * (r - 14), microEvent.y + sin * (r - 14));
      ctx.lineTo(microEvent.x + cos * (r + 8), microEvent.y + sin * (r + 8));
      ctx.stroke();
    }

    ctx.font = '900 13px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fde047';
    ctx.fillText(
      `⚡ SWARM FRENZY • ${microEvent.xpMultiplier ?? 2}× XP • ${microEvent.killsCount ?? 0} SLAIN`,
      microEvent.x,
      microEvent.y - 14
    );

    ctx.restore();
    return;
  }

  const pingPhase = (nowMs * 0.0018) % 1;
  const pingR = 36 + pingPhase * 95;
  ctx.save();
  ctx.globalAlpha = (1 - pingPhase) * 0.75;
  ctx.strokeStyle = '#fde047';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(microEvent.x, microEvent.y, pingR, 0, Math.PI * 2);
  ctx.stroke();

  ctx.globalAlpha = (1 - pingPhase) * 0.55;
  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(microEvent.x, microEvent.y, pingR * 0.65, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

export function renderMicroEventOffscreenPointer(
  ctx: CanvasRenderingContext2D,
  viewW: number,
  viewH: number,
  cameraX: number,
  cameraY: number,
  microEvent: MicroEventNetState | null | undefined,
  nowMs: number
): void {
  if (!microEvent || microEvent.phase !== 'ACTIVE') return;

  const dx = microEvent.x - cameraX;
  const dy = microEvent.y - cameraY;
  const halfW = viewW / 2;
  const halfH = viewH / 2;

  if (Math.abs(dx) <= halfW - 36 && Math.abs(dy) <= halfH - 36) {
    return;
  }

  const angle = Math.atan2(dy, dx);
  const dist = Math.round(Math.hypot(dx, dy));
  const marginX = Math.max(48, Math.min(96, viewW * 0.08));
  const marginY = Math.max(58, Math.min(96, viewH * 0.12));
  const boundW = Math.max(40, halfW - marginX);
  const boundH = Math.max(40, halfH - marginY);

  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const tx = Math.abs(cos) > 1e-4 ? boundW / Math.abs(cos) : Infinity;
  const ty = Math.abs(sin) > 1e-4 ? boundH / Math.abs(sin) : Infinity;
  const t = Math.min(tx, ty);

  const px = halfW + cos * t;
  const py = halfH + sin * t;
  const meta = MICRO_EVENT_META[microEvent.kind];
  const pulse = 0.85 + 0.15 * Math.sin(nowMs * 0.012);

  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(16, 0);
  ctx.lineTo(-10, -11);
  ctx.lineTo(-5, 0);
  ctx.lineTo(-10, 11);
  ctx.closePath();

  // Layered pulse glow instead of shadowBlur
  ctx.save();
  ctx.globalAlpha = 0.28 * pulse;
  ctx.strokeStyle = meta.color;
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = meta.color;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  const labelX = Math.max(90, Math.min(viewW - 90, px - cos * 38));
  const labelY = Math.max(76, Math.min(viewH - 34, py - sin * 34));
  const labelText = `${meta.icon} ${meta.title} • ${dist}m`;

  ctx.save();
  ctx.font = '800 11px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.strokeStyle = 'rgba(7, 10, 18, 0.92)';
  ctx.lineWidth = 4;
  ctx.strokeText(labelText, labelX, labelY + 4);
  ctx.fillStyle = meta.color;
  ctx.fillText(labelText, labelX, labelY + 4);
  ctx.restore();
}
