import type { ZoneKind, ZoneNetState, ZoneVariant } from '../../shared/types.js';
import {
  clamp01,
  drawDiamond,
  drawInwardRadialChevron,
  drawPlusIcon,
  drawUpChevron,
  zoneProgress,
} from './drawPrimitives.js';

export type ZoneVisualRenderer = (
  ctx: CanvasRenderingContext2D,
  zone: ZoneNetState,
  nowMs: number
) => void;

type HazardVariantRenderer = (
  ctx: CanvasRenderingContext2D,
  zone: ZoneNetState,
  progress: number,
  nowMs: number
) => void;

function renderShadowMineZone(
  ctx: CanvasRenderingContext2D,
  zone: ZoneNetState,
  nowMs: number
): void {
  const progress = zoneProgress(zone);
  const armFlash = progress > 0.7 ? 0.5 + 0.5 * Math.sin(nowMs * 0.035) : 0;

  ctx.save();
  ctx.fillStyle = `rgba(255, 42, 85, ${0.05 + 0.04 * armFlash})`;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 42, 85, 0.34)';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([4, 8]);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = 'rgba(244, 114, 182, 0.65)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(zone.x + cos * zone.radius, zone.y + sin * zone.radius);
    ctx.lineTo(
      zone.x + cos * (zone.radius - 10),
      zone.y + sin * (zone.radius - 10)
    );
    ctx.stroke();
  }

  if (progress > 0.45) {
    const shrinkR = zone.radius * (1 - (progress - 0.45) / 0.55);
    ctx.strokeStyle = `rgba(232, 121, 249, ${0.25 + 0.4 * armFlash})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, Math.max(18, shrinkR), 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.translate(zone.x, zone.y);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 21, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = armFlash > 0.5 ? '#fde047' : '#ff2a55';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 21, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
  ctx.stroke();

  const spin = nowMs * 0.0045 * (1 + progress * 2.2);
  ctx.rotate(spin);

  ctx.fillStyle = '#1f0b18';
  ctx.strokeStyle = armFlash > 0.5 ? '#fda4af' : '#ff2a55';
  ctx.lineWidth = 2;
  ctx.beginPath();
  const bladeOuter = 15;
  const bladeInner = 6;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const r = i % 2 === 0 ? bladeOuter : bladeInner;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = armFlash > 0.5 ? '#ffffff' : '#e879f9';
  ctx.beginPath();
  ctx.arc(0, 0, 4.5 + armFlash * 1.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function renderTankShockwaveZone(
  ctx: CanvasRenderingContext2D,
  zone: ZoneNetState
): void {
  const progress = zoneProgress(zone);
  const fade = 1 - progress * 0.75;
  const baseAngle = Math.atan2(zone.dirY ?? 0, zone.dirX ?? 1);
  const halfAngle = (zone.angleRad ?? (Math.PI * 2) / 3) / 2;

  ctx.save();
  ctx.globalAlpha = fade;

  ctx.fillStyle = 'rgba(0, 168, 255, 0.14)';
  ctx.beginPath();
  ctx.moveTo(zone.x, zone.y);
  ctx.arc(
    zone.x,
    zone.y,
    zone.radius,
    baseAngle - halfAngle,
    baseAngle + halfAngle
  );
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(
    zone.x + Math.cos(baseAngle - halfAngle) * 26,
    zone.y + Math.sin(baseAngle - halfAngle) * 26
  );
  ctx.lineTo(
    zone.x + Math.cos(baseAngle - halfAngle) * zone.radius,
    zone.y + Math.sin(baseAngle - halfAngle) * zone.radius
  );
  ctx.moveTo(
    zone.x + Math.cos(baseAngle + halfAngle) * 26,
    zone.y + Math.sin(baseAngle + halfAngle) * 26
  );
  ctx.lineTo(
    zone.x + Math.cos(baseAngle + halfAngle) * zone.radius,
    zone.y + Math.sin(baseAngle + halfAngle) * zone.radius
  );
  ctx.stroke();

  for (let w = 0; w < 3; w++) {
    const waveFrac = clamp01(0.28 + progress * 0.76 - w * 0.16);
    const waveR = zone.radius * waveFrac;
    if (waveR <= 18) continue;

    ctx.strokeStyle = w === 0 ? '#e0f2fe' : '#00a8ff';
    ctx.lineWidth = w === 0 ? 4.5 : 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(
      zone.x,
      zone.y,
      waveR,
      baseAngle - halfAngle * (0.95 - w * 0.08),
      baseAngle + halfAngle * (0.95 - w * 0.08)
    );
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(186, 230, 253, 0.7)';
  ctx.lineWidth = 1.6;
  for (let s = -2; s <= 2; s++) {
    const a = baseAngle + (s / 2.5) * halfAngle;
    const rStart = zone.radius * (0.2 + progress * 0.42);
    const rEnd = Math.min(zone.radius, rStart + zone.radius * 0.32);
    ctx.beginPath();
    ctx.moveTo(zone.x + Math.cos(a) * rStart, zone.y + Math.sin(a) * rStart);
    ctx.lineTo(zone.x + Math.cos(a) * rEnd, zone.y + Math.sin(a) * rEnd);
    ctx.stroke();
  }

  ctx.restore();
}

function renderTankTauntNovaZone(
  ctx: CanvasRenderingContext2D,
  zone: ZoneNetState
): void {
  const progress = zoneProgress(zone);
  const fade = 1 - progress * 0.65;

  ctx.save();
  ctx.globalAlpha = fade;

  ctx.fillStyle = 'rgba(0, 168, 255, 0.08)';
  ctx.strokeStyle = 'rgba(0, 168, 255, 0.5)';
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 8]);
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.setLineDash([]);

  const pullRadius = zone.radius * (1 - progress * 0.82);
  const secondRingR = zone.radius * Math.max(0.15, 0.65 - progress * 0.55);

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const cos = Math.cos(a);
    const sin = Math.sin(a);

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.38)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(zone.x + cos * zone.radius * 0.92, zone.y + sin * zone.radius * 0.92);
    ctx.lineTo(zone.x + cos * 38, zone.y + sin * 38);
    ctx.stroke();

    drawInwardRadialChevron(ctx, zone.x, zone.y, a, pullRadius, 9, '#bae6fd');
    if (secondRingR > 35) {
      drawInwardRadialChevron(
        ctx,
        zone.x,
        zone.y,
        a + Math.PI / 8,
        secondRingR,
        7,
        '#00a8ff'
      );
    }
  }

  const hexR = 36 + progress * 34;
  ctx.strokeStyle = '#e0f2fe';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + progress * 0.5;
    const px = zone.x + Math.cos(a) * hexR;
    const py = zone.y + Math.sin(a) * hexR;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.stroke();

  ctx.restore();
}

function renderHealOverchargeNovaZone(
  ctx: CanvasRenderingContext2D,
  zone: ZoneNetState
): void {
  const progress = zoneProgress(zone);
  const fade = 1 - progress * 0.7;

  ctx.save();
  ctx.globalAlpha = fade;

  const r1 = zone.radius * (0.2 + 0.8 * progress);
  const r2 = zone.radius * (0.1 + 0.65 * progress);

  ctx.fillStyle = 'rgba(0, 255, 136, 0.09)';
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, r1, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#00ff88';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, r1, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#a7f3d0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, r2, 0, Math.PI * 2);
  ctx.stroke();

  const iconRingR = Math.max(32, r1 * 0.72);
  const liftY = -progress * 18;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const ix = zone.x + Math.cos(a) * iconRingR;
    const iy = zone.y + Math.sin(a) * iconRingR + liftY;
    if (i % 2 === 0) {
      ctx.strokeStyle = '#6ee7b7';
      drawPlusIcon(ctx, ix, iy, 6.5, 2.2);
    } else {
      ctx.strokeStyle = '#fde047';
      drawUpChevron(ctx, ix, iy, 5.5, 2.2);
    }
  }

  ctx.restore();
}

function renderHotZone(
  ctx: CanvasRenderingContext2D,
  zone: ZoneNetState,
  nowMs: number
): void {
  const pulse = 0.9 + 0.1 * Math.sin(nowMs * 0.005);
  const rot = nowMs * 0.0008;
  const expireFade = zone.remaining < 0.6 ? clamp01(zone.remaining / 0.6) : 1;

  ctx.save();
  ctx.globalAlpha = expireFade;

  const grad = ctx.createRadialGradient(
    zone.x,
    zone.y,
    zone.radius * 0.15,
    zone.x,
    zone.y,
    zone.radius
  );
  grad.addColorStop(0, 'rgba(0, 255, 136, 0.04)');
  grad.addColorStop(0.75, 'rgba(0, 255, 136, 0.11)');
  grad.addColorStop(1, 'rgba(0, 255, 136, 0.22)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(0, 255, 136, 0.78)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = rot + (i * Math.PI) / 4;
    const px = zone.x + Math.cos(a) * zone.radius;
    const py = zone.y + Math.sin(a) * zone.radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.stroke();

  ctx.strokeStyle = '#a7f3d0';
  for (let i = 0; i < 4; i++) {
    const a = rot + (i * Math.PI) / 2;
    drawPlusIcon(
      ctx,
      zone.x + Math.cos(a) * zone.radius,
      zone.y + Math.sin(a) * zone.radius,
      5,
      2
    );
  }

  ctx.strokeStyle = 'rgba(110, 231, 183, 0.45)';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([8, 10]);
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, zone.radius * 0.58 * pulse, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = '#00ff88';
  ctx.lineCap = 'round';
  drawPlusIcon(ctx, zone.x, zone.y, 10 * pulse, 3);

  for (let i = 0; i < 3; i++) {
    const phase = (nowMs * 0.0009 + i / 3) % 1;
    const a = i * ((Math.PI * 2) / 3) + nowMs * 0.0005;
    const mx = zone.x + Math.cos(a) * zone.radius * 0.42;
    const my = zone.y + Math.sin(a) * zone.radius * 0.42 - phase * 18;
    ctx.globalAlpha = expireFade * Math.sin(phase * Math.PI) * 0.85;
    ctx.strokeStyle = '#6ee7b7';
    drawPlusIcon(ctx, mx, my, 4.5, 1.8);
  }

  ctx.restore();
}

function renderGravityZone(
  ctx: CanvasRenderingContext2D,
  zone: ZoneNetState,
  nowMs: number
): void {
  const rot = nowMs * 0.0032;
  const expireFade = zone.remaining < 0.6 ? clamp01(zone.remaining / 0.6) : 1;

  ctx.save();
  ctx.globalAlpha = expireFade;

  const grad = ctx.createRadialGradient(
    zone.x,
    zone.y,
    4,
    zone.x,
    zone.y,
    zone.radius
  );
  grad.addColorStop(0, 'rgba(15, 10, 42, 0.65)');
  grad.addColorStop(0.35, 'rgba(99, 102, 241, 0.20)');
  grad.addColorStop(1, 'rgba(56, 189, 248, 0.08)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
  ctx.fill();

  for (let i = 0; i < 4; i++) {
    const a = rot * 0.6 + (i * Math.PI) / 2;
    ctx.strokeStyle = i % 2 === 0 ? '#00a8ff' : '#a855f7';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, a, a + 0.95);
    ctx.stroke();
  }

  const armSteps = 10;
  for (let arm = 0; arm < 4; arm++) {
    const baseA = rot + (arm * Math.PI) / 2;
    ctx.strokeStyle =
      arm % 2 === 0 ? 'rgba(56, 189, 248, 0.65)' : 'rgba(168, 85, 247, 0.65)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let s = 0; s <= armSteps; s++) {
      const frac = s / armSteps;
      const r = zone.radius * (0.92 * (1 - frac) + 0.08);
      const theta = baseA + frac * 1.9;
      const px = zone.x + Math.cos(theta) * r;
      const py = zone.y + Math.sin(theta) * r;
      if (s === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  for (let k = 0; k < 2; k++) {
    const phase = 1 - ((nowMs * 0.0011 + k * 0.5) % 1);
    ctx.strokeStyle = `rgba(192, 132, 252, ${0.55 * (1 - Math.abs(phase - 0.5) * 1.5)})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, Math.max(10, zone.radius * phase), 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = '#09051a';
  ctx.strokeStyle = '#c084fc';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

const HAZARD_VARIANT_RENDERERS: Record<ZoneVariant, HazardVariantRenderer> = {
  BOSS_VOID_PULSE(ctx, zone, progress, nowMs) {
    const urgentFlash =
      progress > 0.75 ? 0.5 + 0.5 * Math.sin(nowMs * 0.035) : 0;

    ctx.save();
    const grad = ctx.createRadialGradient(
      zone.x,
      zone.y,
      zone.radius * 0.55,
      zone.x,
      zone.y,
      zone.radius
    );
    grad.addColorStop(0, 'rgba(244, 63, 94, 0.03)');
    grad.addColorStop(0.85, 'rgba(190, 18, 60, 0.14)');
    grad.addColorStop(1, `rgba(244, 63, 94, ${0.26 + 0.18 * urgentFlash})`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#f43f5e';
    ctx.lineWidth = 3;
    ctx.setLineDash([14, 10]);
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    const rot = nowMs * 0.0009;
    ctx.strokeStyle = '#fda4af';
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 16; i++) {
      const a = rot + (i * Math.PI) / 8;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      ctx.beginPath();
      ctx.moveTo(
        zone.x + cos * (zone.radius - 14),
        zone.y + sin * (zone.radius - 14)
      );
      ctx.lineTo(
        zone.x + cos * (zone.radius + 4),
        zone.y + sin * (zone.radius + 4)
      );
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(244, 63, 94, 0.25)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(zone.x + Math.cos(a) * 80, zone.y + Math.sin(a) * 80);
      ctx.lineTo(
        zone.x + Math.cos(a) * zone.radius,
        zone.y + Math.sin(a) * zone.radius
      );
      ctx.stroke();
    }

    const waveR = Math.max(20, zone.radius * progress);
    ctx.strokeStyle = urgentFlash > 0.5 ? '#fde047' : '#ff2a55';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, waveR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.font = '900 12px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fda4af';
    ctx.fillText('⚠ VOID PULSE ⚠', zone.x, zone.y - 84);
    ctx.restore();
  },

  BOSS_HEAVY_CRUSH(ctx, zone, progress, nowMs) {
    const urgent = progress > 0.72 ? 0.5 + 0.5 * Math.sin(nowMs * 0.04) : 0;
    const rot = nowMs * 0.0022;

    ctx.save();
    ctx.fillStyle = `rgba(239, 68, 68, ${0.14 + 0.1 * urgent})`;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 3.5;
    for (let i = 0; i < 4; i++) {
      const a = rot + (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(zone.x, zone.y, zone.radius, a - 0.35, a + 0.35);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(248, 113, 113, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(zone.x - zone.radius, zone.y);
    ctx.lineTo(zone.x + zone.radius, zone.y);
    ctx.moveTo(zone.x, zone.y - zone.radius);
    ctx.lineTo(zone.x, zone.y + zone.radius);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = 'rgba(239, 68, 68, 0.24)';
    ctx.strokeStyle = urgent > 0.5 ? '#fde047' : '#ef4444';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius * progress, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const reticleR = Math.max(10, zone.radius * (1 - progress) * 0.55);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    drawDiamond(ctx, zone.x, zone.y, reticleR);
    ctx.stroke();

    ctx.font = '900 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fde047';
    ctx.fillText('⚠ CRUSH', zone.x, zone.y - zone.radius - 8);
    ctx.restore();
  },

  ENEMY_CLEAVE(ctx, zone, progress, nowMs) {
    const rot = nowMs * 0.0015;
    const spikes = 16;

    ctx.save();
    ctx.fillStyle = 'rgba(249, 115, 22, 0.14)';
    ctx.strokeStyle = '#fb923c';
    ctx.lineWidth = 2.2;

    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const a = rot + (i * Math.PI) / spikes;
      const r = i % 2 === 0 ? zone.radius : zone.radius - 9;
      const px = zone.x + Math.cos(a) * r;
      const py = zone.y + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius * progress, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  },

  ENEMY_HAZARD(ctx, zone, progress, nowMs) {
    const pulse = 0.8 + 0.2 * Math.sin(nowMs * 0.02);

    ctx.save();
    ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2.2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const px = zone.x + Math.cos(a) * zone.radius;
      const py = zone.y + Math.sin(a) * zone.radius;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);

    for (let i = 0; i < 4; i++) {
      drawInwardRadialChevron(
        ctx,
        zone.x,
        zone.y,
        (i * Math.PI) / 2,
        zone.radius - 4,
        6,
        '#fca5a5'
      );
    }

    ctx.fillStyle = 'rgba(239, 68, 68, 0.24)';
    ctx.strokeStyle = `rgba(252, 165, 165, ${pulse})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius * progress, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fca5a5';
    ctx.font = '900 13px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('!', zone.x, zone.y + 4);
    ctx.restore();
  },
};

function renderHazardZone(
  ctx: CanvasRenderingContext2D,
  zone: ZoneNetState,
  nowMs: number
): void {
  const progress = zoneProgress(zone);
  const variant: ZoneVariant = zone.variant ?? 'ENEMY_HAZARD';
  const renderer =
    HAZARD_VARIANT_RENDERERS[variant] ?? HAZARD_VARIANT_RENDERERS.ENEMY_HAZARD;
  renderer(ctx, zone, progress, nowMs);
}

export const ZONE_VISUAL_RENDERERS: Record<ZoneKind, ZoneVisualRenderer> = {
  DD_SHADOW_MINE: (ctx, zone, nowMs) => renderShadowMineZone(ctx, zone, nowMs),
  TANK_SHOCKWAVE: (ctx, zone) => renderTankShockwaveZone(ctx, zone),
  TANK_TAUNT_NOVA: (ctx, zone) => renderTankTauntNovaZone(ctx, zone),
  HEAL_OVERCHARGE_NOVA: (ctx, zone) => renderHealOverchargeNovaZone(ctx, zone),
  HOT_ZONE: (ctx, zone, nowMs) => renderHotZone(ctx, zone, nowMs),
  GRAVITY_ZONE: (ctx, zone, nowMs) => renderGravityZone(ctx, zone, nowMs),
  HAZARD_ZONE: (ctx, zone, nowMs) => renderHazardZone(ctx, zone, nowMs),
};

export function renderFallbackZone(
  ctx: CanvasRenderingContext2D,
  zone: ZoneNetState
): void {
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
