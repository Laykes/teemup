import type { ZoneKind, ZoneNetState, ZoneVariant } from '../../shared/types.js';
import {
  clamp01,
  drawDiamond,
  drawInwardRadialChevron,
  drawPlusIcon,
  drawUpChevron,
  zoneProgress,
} from './drawPrimitives.js';

/**
 * Semantic color palette for ground zones so players can tell at a glance:
 * - beneficial (green / lime): step inside for heals & buffs
 * - alliedSafe (sky blue / cyan): allied control & offense, safe for all players
 * - danger (crimson red / fiery orange): enemy & boss damage telegraphs, run out
 */
export const ZONE_COLOR_PALETTE = {
  beneficial: {
    primary: '#00ff88',
    secondary: '#4ade80',
    highlight: '#bbf7d0',
    buffAccent: '#bef264',
    softFill: 'rgba(0, 255, 136, 0.14)',
  },
  alliedSafe: {
    tankPrimary: '#00a8ff',
    tankSecondary: '#38bdf8',
    tankHighlight: '#e0f2fe',
    cyanPrimary: '#22d3ee',
    cyanSecondary: '#67e8f9',
    cyanHighlight: '#cffafe',
    coreFill: '#082038',
  },
  danger: {
    crimson: '#ff1e2d',
    red: '#ef4444',
    orangeRed: '#ff5722',
    spikeHighlight: '#ff8a65',
    warningText: '#fecaca',
    urgentFlash: '#fff1f2',
  },
  mechanic: {
    primary: '#fbbf24',
    secondary: '#f59e0b',
    highlight: '#fef08a',
    bright: '#ffffff',
  },
} as const;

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
  const { cyanPrimary, cyanSecondary, cyanHighlight } =
    ZONE_COLOR_PALETTE.alliedSafe;

  ctx.save();
  // Cool cyan-teal allied fill so teammates never mistake an allied mine for an enemy bomb
  ctx.fillStyle = `rgba(6, 182, 212, ${0.06 + 0.04 * armFlash})`;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(34, 211, 238, 0.42)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 8]);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = 'rgba(103, 232, 249, 0.65)';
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
    ctx.strokeStyle = `rgba(103, 232, 249, ${0.28 + 0.35 * armFlash})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, Math.max(18, shrinkR), 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.translate(zone.x, zone.y);

  ctx.strokeStyle = 'rgba(186, 230, 253, 0.22)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 21, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = armFlash > 0.5 ? cyanHighlight : cyanPrimary;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 21, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
  ctx.stroke();

  const spin = nowMs * 0.0045 * (1 + progress * 2.2);
  ctx.rotate(spin);

  ctx.fillStyle = '#082f49';
  ctx.strokeStyle = armFlash > 0.5 ? cyanHighlight : cyanSecondary;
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

  ctx.fillStyle = armFlash > 0.5 ? '#ffffff' : cyanHighlight;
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
  const { primary, secondary, highlight, buffAccent, softFill } =
    ZONE_COLOR_PALETTE.beneficial;

  ctx.save();
  ctx.globalAlpha = fade;

  const r1 = zone.radius * (0.2 + 0.8 * progress);
  const r2 = zone.radius * (0.1 + 0.65 * progress);

  ctx.fillStyle = softFill;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, r1, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = primary;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, r1, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = highlight;
  ctx.lineWidth = 2.2;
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
      ctx.strokeStyle = secondary;
      drawPlusIcon(ctx, ix, iy, 6.5, 2.2);
    } else {
      ctx.strokeStyle = buffAccent;
      drawUpChevron(ctx, ix, iy, 5.8, 2.3);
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
  const { primary, secondary, highlight } = ZONE_COLOR_PALETTE.beneficial;

  ctx.save();
  ctx.globalAlpha = expireFade;

  const grad = ctx.createRadialGradient(
    zone.x,
    zone.y,
    zone.radius * 0.12,
    zone.x,
    zone.y,
    zone.radius
  );
  grad.addColorStop(0, 'rgba(0, 255, 136, 0.12)');
  grad.addColorStop(0.7, 'rgba(34, 197, 94, 0.20)');
  grad.addColorStop(1, 'rgba(0, 255, 136, 0.36)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
  ctx.fill();

  // Soft outer beneficial aura ring so healing oasis reads clearly as "stand here"
  ctx.strokeStyle = 'rgba(0, 255, 136, 0.28)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, zone.radius + 2, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = primary;
  ctx.lineWidth = 2.4;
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

  ctx.strokeStyle = highlight;
  for (let i = 0; i < 4; i++) {
    const a = rot + (i * Math.PI) / 2;
    drawPlusIcon(
      ctx,
      zone.x + Math.cos(a) * zone.radius,
      zone.y + Math.sin(a) * zone.radius,
      5.5,
      2.1
    );
  }

  ctx.strokeStyle = 'rgba(134, 239, 172, 0.65)';
  ctx.lineWidth = 1.6;
  ctx.setLineDash([8, 10]);
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, zone.radius * 0.58 * pulse, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.lineCap = 'round';
  ctx.strokeStyle = primary;
  drawPlusIcon(ctx, zone.x, zone.y, 11 * pulse, 3.4);
  ctx.strokeStyle = highlight;
  drawPlusIcon(ctx, zone.x, zone.y, 6 * pulse, 1.8);

  for (let i = 0; i < 4; i++) {
    const phase = (nowMs * 0.0009 + i / 4) % 1;
    const a = i * (Math.PI / 2) + nowMs * 0.0005;
    const mx = zone.x + Math.cos(a) * zone.radius * 0.45;
    const my = zone.y + Math.sin(a) * zone.radius * 0.45 - phase * 20;
    ctx.globalAlpha = expireFade * Math.sin(phase * Math.PI) * 0.9;
    ctx.strokeStyle = i % 2 === 0 ? secondary : highlight;
    drawPlusIcon(ctx, mx, my, 4.8, 1.9);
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
  const { tankPrimary, tankSecondary, tankHighlight, coreFill } =
    ZONE_COLOR_PALETTE.alliedSafe;

  ctx.save();
  ctx.globalAlpha = expireFade;

  // Translucent Tank cyan-blue well (no enemy purple or dark void black-hole fill)
  const grad = ctx.createRadialGradient(
    zone.x,
    zone.y,
    4,
    zone.x,
    zone.y,
    zone.radius
  );
  grad.addColorStop(0, 'rgba(0, 168, 255, 0.24)');
  grad.addColorStop(0.45, 'rgba(14, 165, 233, 0.14)');
  grad.addColorStop(1, 'rgba(56, 189, 248, 0.05)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
  ctx.fill();

  for (let i = 0; i < 4; i++) {
    const a = rot * 0.6 + (i * Math.PI) / 2;
    ctx.strokeStyle = i % 2 === 0 ? tankPrimary : tankSecondary;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, a, a + 0.95);
    ctx.stroke();
  }

  const armSteps = 10;
  for (let arm = 0; arm < 4; arm++) {
    const baseA = rot + (arm * Math.PI) / 2;
    ctx.strokeStyle =
      arm % 2 === 0
        ? 'rgba(56, 189, 248, 0.72)'
        : 'rgba(125, 211, 252, 0.65)';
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
    ctx.strokeStyle = `rgba(186, 230, 253, ${0.55 * (1 - Math.abs(phase - 0.5) * 1.5)})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, Math.max(10, zone.radius * phase), 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = coreFill;
  ctx.strokeStyle = tankSecondary;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = tankHighlight;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, 3.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

const HAZARD_VARIANT_RENDERERS: Record<ZoneVariant, HazardVariantRenderer> = {
  BOSS_VOID_PULSE(ctx, zone, progress, nowMs) {
    const urgentFlash =
      progress > 0.75 ? 0.5 + 0.5 * Math.sin(nowMs * 0.035) : 0;
    const { crimson, orangeRed, spikeHighlight, warningText, urgentFlash: flashColor } =
      ZONE_COLOR_PALETTE.danger;

    ctx.save();
    // Entire crater floor glows crimson so players near the boss immediately see danger
    const grad = ctx.createRadialGradient(
      zone.x,
      zone.y,
      zone.radius * 0.15,
      zone.x,
      zone.y,
      zone.radius
    );
    grad.addColorStop(0, 'rgba(220, 38, 38, 0.11)');
    grad.addColorStop(0.68, 'rgba(220, 38, 38, 0.22)');
    grad.addColorStop(1, `rgba(255, 30, 45, ${0.42 + 0.22 * urgentFlash})`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = crimson;
    ctx.lineWidth = 3.5;
    ctx.setLineDash([16, 8]);
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    const rot = nowMs * 0.0009;
    ctx.strokeStyle = spikeHighlight;
    ctx.lineWidth = 2.6;
    for (let i = 0; i < 16; i++) {
      const a = rot + (i * Math.PI) / 8;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      ctx.beginPath();
      ctx.moveTo(
        zone.x + cos * (zone.radius - 16),
        zone.y + sin * (zone.radius - 16)
      );
      ctx.lineTo(
        zone.x + cos * (zone.radius + 5),
        zone.y + sin * (zone.radius + 5)
      );
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(255, 87, 34, 0.28)';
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
    ctx.strokeStyle = 'rgba(255, 87, 34, 0.35)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, waveR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = urgentFlash > 0.5 ? flashColor : orangeRed;
    ctx.lineWidth = 3.8;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, waveR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.font = '900 12px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = urgentFlash > 0.5 ? flashColor : warningText;
    ctx.fillText('⚠ VOID PULSE ⚠', zone.x, zone.y - 84);
    ctx.restore();
  },

  BOSS_HEAVY_CRUSH(ctx, zone, progress, nowMs) {
    const urgent = progress > 0.72 ? 0.5 + 0.5 * Math.sin(nowMs * 0.04) : 0;
    const rot = nowMs * 0.0022;
    const { crimson, orangeRed, spikeHighlight, warningText, urgentFlash } =
      ZONE_COLOR_PALETTE.danger;

    ctx.save();
    ctx.fillStyle = `rgba(220, 38, 38, ${0.18 + 0.12 * urgent})`;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 30, 45, 0.72)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.strokeStyle = orangeRed;
    ctx.lineWidth = 4;
    for (let i = 0; i < 4; i++) {
      const a = rot + (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(zone.x, zone.y, zone.radius, a - 0.35, a + 0.35);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(252, 165, 165, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(zone.x - zone.radius, zone.y);
    ctx.lineTo(zone.x + zone.radius, zone.y);
    ctx.moveTo(zone.x, zone.y - zone.radius);
    ctx.lineTo(zone.x, zone.y + zone.radius);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = 'rgba(255, 30, 45, 0.34)';
    ctx.strokeStyle = urgent > 0.5 ? urgentFlash : crimson;
    ctx.lineWidth = 3.8;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius * progress, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const reticleR = Math.max(10, zone.radius * (1 - progress) * 0.55);
    ctx.strokeStyle = spikeHighlight;
    ctx.lineWidth = 2.2;
    drawDiamond(ctx, zone.x, zone.y, reticleR);
    ctx.stroke();

    ctx.font = '900 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = urgent > 0.5 ? urgentFlash : warningText;
    ctx.fillText('⚠ CRUSH', zone.x, zone.y - zone.radius - 8);
    ctx.restore();
  },

  BOSS_MICRO_AOE(ctx, zone, progress, nowMs) {
    const urgent = progress > 0.72 ? 0.5 + 0.5 * Math.sin(nowMs * 0.045) : 0;
    const { crimson, orangeRed, urgentFlash } = ZONE_COLOR_PALETTE.danger;

    ctx.save();
    ctx.fillStyle = `rgba(239, 68, 68, ${0.18 + 0.12 * urgent})`;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = urgent > 0.5 ? orangeRed : crimson;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 30, 45, 0.36)';
    ctx.strokeStyle = urgent > 0.5 ? urgentFlash : orangeRed;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, Math.max(4, zone.radius * progress), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  },

  BOSS_RING_OUTER(ctx, zone, progress, nowMs) {
    const inner = Math.max(0, zone.innerRadius ?? 200);
    const urgent = progress > 0.72 ? 0.5 + 0.5 * Math.sin(nowMs * 0.035) : 0;
    const { crimson, orangeRed, warningText, urgentFlash } =
      ZONE_COLOR_PALETTE.danger;

    ctx.save();
    ctx.fillStyle = `rgba(220, 38, 38, ${0.22 + 0.14 * urgent})`;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2, false);
    ctx.arc(zone.x, zone.y, inner, 0, Math.PI * 2, true);
    ctx.fill('evenodd');

    ctx.strokeStyle = crimson;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = urgent > 0.5 ? urgentFlash : orangeRed;
    ctx.lineWidth = 3.5;
    ctx.setLineDash([12, 8]);
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, inner, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    const sweepR = zone.radius - (zone.radius - inner) * progress;
    ctx.strokeStyle = urgent > 0.5 ? urgentFlash : orangeRed;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, Math.max(inner, sweepR), 0, Math.PI * 2);
    ctx.stroke();

    ctx.font = '900 12px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = urgent > 0.5 ? urgentFlash : warningText;
    ctx.fillText('⚠ INNER SAFE', zone.x, zone.y - inner - 14);
    ctx.restore();
  },

  BOSS_BEAM_LANE(ctx, zone, progress, nowMs) {
    const start = zone.innerRadius ?? 0;
    const length = Math.max(10, zone.radius - start);
    const hw = zone.halfWidth ?? 40;
    const angle = Math.atan2(zone.dirY ?? 0, zone.dirX ?? 1);
    const urgent = progress > 0.7 ? 0.5 + 0.5 * Math.sin(nowMs * 0.04) : 0;
    const { crimson, orangeRed, spikeHighlight, urgentFlash } =
      ZONE_COLOR_PALETTE.danger;

    ctx.save();
    ctx.translate(zone.x, zone.y);
    ctx.rotate(angle);

    ctx.fillStyle = `rgba(220, 38, 38, ${0.18 + 0.14 * urgent})`;
    ctx.fillRect(start, -hw, length, hw * 2);

    ctx.strokeStyle = crimson;
    ctx.lineWidth = 2.6;
    ctx.strokeRect(start, -hw, length, hw * 2);

    const fillHw = Math.max(3, hw * progress);
    ctx.fillStyle = `rgba(255, 87, 34, ${0.32 + 0.2 * urgent})`;
    ctx.fillRect(start, -fillHw, length, fillHw * 2);

    ctx.strokeStyle = urgent > 0.5 ? urgentFlash : orangeRed;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(start, 0);
    ctx.lineTo(zone.radius, 0);
    ctx.stroke();

    // Directional danger chevrons along lane
    ctx.strokeStyle = spikeHighlight;
    ctx.lineWidth = 2;
    const step = 110;
    for (let x = start + 60; x < zone.radius - 30; x += step) {
      ctx.beginPath();
      ctx.moveTo(x - 10, -10);
      ctx.lineTo(x + 6, 0);
      ctx.lineTo(x - 10, 10);
      ctx.stroke();
    }
    ctx.restore();
  },

  BOSS_SECTOR_SWEEP(ctx, zone, progress, nowMs) {
    const dirAngle = Math.atan2(zone.dirY ?? 0, zone.dirX ?? 1);
    const halfArc = (zone.angleRad ?? Math.PI / 4) * 0.5;
    const urgent = progress > 0.72 ? 0.5 + 0.5 * Math.sin(nowMs * 0.04) : 0;
    const { crimson, orangeRed, urgentFlash } = ZONE_COLOR_PALETTE.danger;

    ctx.save();
    ctx.fillStyle = `rgba(220, 38, 38, ${0.18 + 0.12 * urgent})`;
    ctx.beginPath();
    ctx.moveTo(zone.x, zone.y);
    ctx.arc(
      zone.x,
      zone.y,
      zone.radius,
      dirAngle - halfArc,
      dirAngle + halfArc
    );
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = crimson;
    ctx.lineWidth = 2.6;
    ctx.stroke();

    const sweepR = Math.max(12, zone.radius * progress);
    ctx.fillStyle = 'rgba(255, 30, 45, 0.3)';
    ctx.strokeStyle = urgent > 0.5 ? urgentFlash : orangeRed;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(zone.x, zone.y);
    ctx.arc(zone.x, zone.y, sweepR, dirAngle - halfArc, dirAngle + halfArc);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  },

  BOSS_SINGULARITY(ctx, zone, progress, nowMs) {
    const urgent = progress > 0.7 ? 0.5 + 0.5 * Math.sin(nowMs * 0.04) : 0;
    const rot = nowMs * 0.004;
    const { crimson, orangeRed, warningText, urgentFlash } =
      ZONE_COLOR_PALETTE.danger;

    ctx.save();
    const grad = ctx.createRadialGradient(
      zone.x,
      zone.y,
      8,
      zone.x,
      zone.y,
      zone.radius
    );
    grad.addColorStop(0, 'rgba(255, 30, 45, 0.44)');
    grad.addColorStop(0.65, 'rgba(220, 38, 38, 0.22)');
    grad.addColorStop(1, 'rgba(255, 87, 34, 0.08)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = crimson;
    ctx.lineWidth = 3;
    ctx.stroke();

    // Inward-spiraling gravity tendrils
    ctx.strokeStyle = orangeRed;
    ctx.lineWidth = 2;
    for (let arm = 0; arm < 4; arm++) {
      const base = rot + (arm * Math.PI) / 2;
      ctx.beginPath();
      for (let s = 0; s <= 10; s++) {
        const f = s / 10;
        const r = zone.radius * (0.95 * (1 - f) + 0.1);
        const theta = base + f * 1.8;
        const px = zone.x + Math.cos(theta) * r;
        const py = zone.y + Math.sin(theta) * r;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // Expanding blast fill inside pull zone
    const blastR = Math.max(10, zone.radius * progress);
    ctx.strokeStyle = urgent > 0.5 ? urgentFlash : crimson;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, blastR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.font = '900 12px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = urgent > 0.5 ? urgentFlash : warningText;
    ctx.fillText('⚠ ESCAPE', zone.x, zone.y - zone.radius - 10);
    ctx.restore();
  },

  BOSS_LABYRINTH_ARC(ctx, zone, _progress, nowMs) {
    const inner = Math.max(0, zone.innerRadius ?? zone.radius - 52);
    const gapAngle = Math.atan2(zone.dirY ?? 0, zone.dirX ?? 1);
    const halfGap = (zone.angleRad ?? 0.6) * 0.5;
    const startAngle = gapAngle + halfGap;
    const endAngle = gapAngle + Math.PI * 2 - halfGap;
    const isActive = zone.active === true;
    const pulse = isActive ? 0.5 + 0.5 * Math.sin(nowMs * 0.015) : 0;
    const { crimson, orangeRed, spikeHighlight } = ZONE_COLOR_PALETTE.danger;

    ctx.save();
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, startAngle, endAngle, false);
    ctx.arc(zone.x, zone.y, inner, endAngle, startAngle, true);
    ctx.closePath();

    if (isActive) {
      ctx.fillStyle = `rgba(220, 38, 38, ${0.42 + 0.16 * pulse})`;
      ctx.fill();
      ctx.strokeStyle = orangeRed;
      ctx.lineWidth = 3.2;
      ctx.stroke();

      // Bright doorway end-caps so safe passages read immediately
      ctx.strokeStyle = spikeHighlight;
      ctx.lineWidth = 4;
      for (const edge of [startAngle, endAngle]) {
        ctx.beginPath();
        ctx.moveTo(
          zone.x + Math.cos(edge) * inner,
          zone.y + Math.sin(edge) * inner
        );
        ctx.lineTo(
          zone.x + Math.cos(edge) * zone.radius,
          zone.y + Math.sin(edge) * zone.radius
        );
        ctx.stroke();
      }
    } else {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
      ctx.fill();
      ctx.strokeStyle = crimson;
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 8]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  },

  BOSS_LABYRINTH_WALL(ctx, zone, _progress, nowMs) {
    const start = zone.innerRadius ?? 0;
    const length = Math.max(8, zone.radius - start);
    const hw = zone.halfWidth ?? 24;
    const angle = Math.atan2(zone.dirY ?? 0, zone.dirX ?? 1);
    const isActive = zone.active === true;
    const pulse = isActive ? 0.5 + 0.5 * Math.sin(nowMs * 0.015) : 0;
    const { crimson, orangeRed } = ZONE_COLOR_PALETTE.danger;

    ctx.save();
    ctx.translate(zone.x, zone.y);
    ctx.rotate(angle);

    if (isActive) {
      ctx.fillStyle = `rgba(220, 38, 38, ${0.44 + 0.16 * pulse})`;
      ctx.fillRect(start, -hw, length, hw * 2);
      ctx.strokeStyle = orangeRed;
      ctx.lineWidth = 3;
      ctx.strokeRect(start, -hw, length, hw * 2);
    } else {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
      ctx.fillRect(start, -hw, length, hw * 2);
      ctx.strokeStyle = crimson;
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(start, -hw, length, hw * 2);
      ctx.setLineDash([]);
    }
    ctx.restore();
  },

  BOSS_LABYRINTH_PULSE(ctx, zone, progress, nowMs) {
    const urgent = progress > 0.78 ? 0.5 + 0.5 * Math.sin(nowMs * 0.03) : 0;
    const { crimson, orangeRed, warningText, urgentFlash } =
      ZONE_COLOR_PALETTE.danger;

    ctx.save();
    // Keep interior very light so maze walls & safe zone remain crystal clear
    ctx.fillStyle = `rgba(220, 38, 38, ${0.04 + 0.08 * urgent})`;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = crimson;
    ctx.lineWidth = 4;
    ctx.setLineDash([18, 10]);
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    const waveR = Math.max(24, zone.radius * progress);
    ctx.strokeStyle = urgent > 0.5 ? urgentFlash : orangeRed;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, waveR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.font = '900 12px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = urgent > 0.5 ? urgentFlash : warningText;
    ctx.fillText(
      '⚠ LABYRINTH PURGE — REACH SAFE ZONE',
      zone.x,
      zone.y - 88
    );
    ctx.restore();
  },

  ENEMY_CLEAVE(ctx, zone, progress, nowMs) {
    const rot = nowMs * 0.0015;
    const spikes = 16;
    const { crimson, orangeRed, urgentFlash } = ZONE_COLOR_PALETTE.danger;

    ctx.save();
    ctx.fillStyle = 'rgba(255, 87, 34, 0.18)';
    ctx.strokeStyle = orangeRed;
    ctx.lineWidth = 2.6;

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

    ctx.fillStyle = 'rgba(239, 68, 68, 0.34)';
    ctx.strokeStyle = progress > 0.75 ? urgentFlash : crimson;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius * progress, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  },

  ENEMY_HAZARD(ctx, zone, progress, nowMs) {
    const pulse = 0.8 + 0.2 * Math.sin(nowMs * 0.02);
    const { crimson, warningText } = ZONE_COLOR_PALETTE.danger;

    ctx.save();
    ctx.fillStyle = 'rgba(239, 68, 68, 0.19)';
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 30, 45, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.strokeStyle = crimson;
    ctx.lineWidth = 2.5;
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
        warningText
      );
    }

    ctx.fillStyle = 'rgba(239, 68, 68, 0.34)';
    ctx.strokeStyle = `rgba(254, 202, 202, ${pulse})`;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius * progress, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = warningText;
    ctx.font = '900 13px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('!', zone.x, zone.y + 4);
    ctx.restore();
  },
};

function renderBossSoakZone(
  ctx: CanvasRenderingContext2D,
  zone: ZoneNetState,
  nowMs: number
): void {
  const progress = zoneProgress(zone);
  const pulse = 0.75 + 0.25 * Math.sin(nowMs * 0.014);
  const { primary, secondary, highlight, bright } = ZONE_COLOR_PALETTE.mechanic;

  ctx.save();
  ctx.fillStyle = `rgba(251, 191, 36, ${0.14 + 0.1 * pulse})`;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = primary;
  ctx.lineWidth = 3.5;
  ctx.setLineDash([10, 6]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Filling progress ring
  ctx.strokeStyle = secondary;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(
    zone.x,
    zone.y,
    Math.max(12, zone.radius * progress),
    0,
    Math.PI * 2
  );
  ctx.stroke();

  const chevronR = zone.radius * (1 - progress * 0.65);
  for (let i = 0; i < 6; i++) {
    drawInwardRadialChevron(
      ctx,
      zone.x,
      zone.y,
      (i * Math.PI) / 3 + nowMs * 0.001,
      Math.max(24, chevronR),
      9,
      highlight
    );
  }

  ctx.font = '900 12px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = pulse > 0.85 ? bright : highlight;
  ctx.fillText('⬇ STACK ⬇', zone.x, zone.y + 4);
  ctx.restore();
}

function renderBossSafeZone(
  ctx: CanvasRenderingContext2D,
  zone: ZoneNetState,
  nowMs: number
): void {
  const rot = nowMs * 0.001;
  const pulse = 0.8 + 0.2 * Math.sin(nowMs * 0.01);
  const { primary, highlight, bright } = ZONE_COLOR_PALETTE.mechanic;

  ctx.save();
  ctx.fillStyle = `rgba(251, 191, 36, ${0.16 + 0.08 * pulse})`;
  ctx.beginPath();
  ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = primary;
  ctx.lineWidth = 3.6;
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

  ctx.strokeStyle = highlight;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = -rot * 0.7 + (i * Math.PI) / 4;
    const px = zone.x + Math.cos(a) * (zone.radius * 0.82);
    const py = zone.y + Math.sin(a) * (zone.radius * 0.82);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.stroke();

  ctx.font = '900 13px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = bright;
  ctx.fillText('✦ SAFE ✦', zone.x, zone.y + 4);
  ctx.restore();
}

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
  BOSS_SOAK_ZONE: (ctx, zone, nowMs) => renderBossSoakZone(ctx, zone, nowMs),
  BOSS_SAFE_ZONE: (ctx, zone, nowMs) => renderBossSafeZone(ctx, zone, nowMs),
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
