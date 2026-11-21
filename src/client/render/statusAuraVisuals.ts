import type { ActiveStatusEffectNetState } from '../../shared/types.js';

export function renderStatusAuras(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  effects: readonly ActiveStatusEffectNetState[] | undefined,
  nowMs: number
): void {
  if (!effects || effects.length === 0) return;

  let hasOvercharge = false;
  let hasSlow = false;
  let hasMark = false;
  let hasTaunt = false;
  let hasStun = false;
  let hasChrono = false;

  for (let i = 0; i < effects.length; i++) {
    const type = effects[i].type;
    if (type === 'OVERCHARGE') hasOvercharge = true;
    else if (type === 'SLOW') hasSlow = true;
    else if (type === 'MARK') hasMark = true;
    else if (type === 'TAUNT') hasTaunt = true;
    else if (type === 'STUN') hasStun = true;
    else if (type === 'HASTE' || type === 'CDR') hasChrono = true;
  }

  if (hasOvercharge) drawOverchargeAura(ctx, x, y, radius, nowMs);
  if (hasChrono) drawChronoAura(ctx, x, y, radius, nowMs);
  if (hasSlow) drawSlowAura(ctx, x, y, radius, nowMs);
  if (hasMark) drawMarkReticle(ctx, x, y, radius, nowMs);
  if (hasTaunt) drawTauntBrackets(ctx, x, y, radius, nowMs);
  if (hasStun) drawStunStars(ctx, x, y, radius, nowMs);
}

export function drawOverdriveAura(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  isTrinity: boolean,
  nowMs: number
): void {
  const rot = nowMs * (isTrinity ? 0.0075 : 0.0055);
  const pulse = 1 + 0.08 * Math.sin(nowMs * 0.014);
  const auraR = (radius + 12) * pulse;
  const colors = isTrinity
    ? ['#ff2a55', '#00a8ff', '#00ff88']
    : ['#f59e0b', '#38bdf8', '#fde047'];
  const haloColors = isTrinity
    ? ['rgba(255, 42, 85, 0.28)', 'rgba(0, 168, 255, 0.28)', 'rgba(0, 255, 136, 0.28)']
    : ['rgba(245, 158, 11, 0.26)', 'rgba(56, 189, 248, 0.26)', 'rgba(253, 224, 71, 0.26)'];

  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    const a0 = rot + (i * Math.PI * 2) / 3;
    const a1 = a0 + Math.PI * 0.42;

    // Outer neon halo arc without shadowBlur
    ctx.strokeStyle = haloColors[i];
    ctx.lineWidth = isTrinity ? 8.5 : 6.8;
    ctx.beginPath();
    ctx.arc(x, y, auraR, a0, a1);
    ctx.stroke();

    ctx.strokeStyle = colors[i];
    ctx.lineWidth = isTrinity ? 3 : 2.4;
    ctx.stroke();

    const mx = x + Math.cos(a1) * auraR;
    const my = y + Math.sin(a1) * auraR;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(mx, my, isTrinity ? 3.2 : 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawOverchargeAura(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  nowMs: number
): void {
  ctx.save();
  const cycle = (nowMs * 0.0028) % 1;
  ctx.strokeStyle = '#00ff88';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = 0; i < 2; i++) {
    const phase = (cycle + i * 0.5) % 1;
    const offsetY = 8 - phase * 20;
    const alpha = Math.sin(phase * Math.PI);
    ctx.globalAlpha = Math.max(0.15, alpha);

    for (const side of [-1, 1]) {
      const cx = x + side * (radius + 9);
      const cy = y + offsetY;
      ctx.beginPath();
      ctx.moveTo(cx - 4, cy + 3);
      ctx.lineTo(cx, cy - 2);
      ctx.lineTo(cx + 4, cy + 3);
      ctx.stroke();
    }
  }

  ctx.globalAlpha = 0.75;
  ctx.beginPath();
  ctx.arc(x, y, radius + 4, -0.55, 0.55);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, radius + 4, Math.PI - 0.55, Math.PI + 0.55);
  ctx.stroke();
  ctx.restore();
}

function drawChronoAura(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  nowMs: number
): void {
  const rot = nowMs * 0.0055;
  const r = radius + 9;
  ctx.save();
  ctx.strokeStyle = '#4ade80';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  for (let i = 0; i < 2; i++) {
    const a = rot + i * Math.PI;
    ctx.beginPath();
    ctx.arc(x, y, r, a, a + 0.85);
    ctx.stroke();

    const tx = x + Math.cos(a + 0.85) * r;
    const ty = y + Math.sin(a + 0.85) * r;
    ctx.fillStyle = '#bef264';
    ctx.beginPath();
    ctx.arc(tx, ty, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawSlowAura(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  nowMs: number
): void {
  const rot = nowMs * 0.0012;
  const r = radius + 5;
  ctx.save();
  ctx.strokeStyle = '#22d3ee';
  ctx.fillStyle = 'rgba(34, 211, 238, 0.45)';
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 4; i++) {
    const a = rot + (i * Math.PI) / 2;
    ctx.save();
    ctx.translate(x + Math.cos(a) * r, y + Math.sin(a) * r);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(-4, 0);
    ctx.lineTo(1, -3);
    ctx.lineTo(5, 0);
    ctx.lineTo(1, 3);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function drawMarkReticle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  nowMs: number
): void {
  const rot = -nowMs * 0.0022;
  const r = radius + 7;
  ctx.save();
  ctx.strokeStyle = '#c084fc';
  ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    const a = rot + (i * Math.PI) / 2;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(x + cos * (r - 2), y + sin * (r - 2));
    ctx.lineTo(x + cos * (r + 5), y + sin * (r + 5));
    ctx.stroke();
  }

  const iconY = y - radius - 22;
  ctx.fillStyle = 'rgba(192, 132, 252, 0.35)';
  ctx.beginPath();
  ctx.moveTo(x, iconY - 6);
  ctx.lineTo(x + 6, iconY);
  ctx.lineTo(x, iconY + 6);
  ctx.lineTo(x - 6, iconY);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawTauntBrackets(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  nowMs: number
): void {
  const pulse = 1 + 0.12 * Math.sin(nowMs * 0.012);
  const r = (radius + 6) * pulse;
  ctx.save();
  ctx.strokeStyle = '#00a8ff';
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    ctx.beginPath();
    ctx.arc(x, y, r, a - 0.25, a + 0.25);
    ctx.stroke();
  }

  const iconY = y - radius - 22;
  ctx.fillStyle = '#00a8ff';
  ctx.font = 'bold 11px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('⚔', x, iconY + 4);
  ctx.restore();
}

function drawStunStars(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  nowMs: number
): void {
  const orbitCy = y - radius - 17;
  const rx = Math.max(12, radius * 0.65);
  const ry = 4.5;
  const baseAngle = nowMs * 0.007;

  ctx.save();
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.5)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.ellipse(x, orbitCy, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#fde047';
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 1;
  for (let i = 0; i < 3; i++) {
    const a = baseAngle + (i * Math.PI * 2) / 3;
    const sx = x + Math.cos(a) * rx;
    const sy = orbitCy + Math.sin(a) * ry;
    const s = 4.5;
    ctx.beginPath();
    ctx.moveTo(sx, sy - s);
    ctx.lineTo(sx + s * 0.35, sy - s * 0.35);
    ctx.lineTo(sx + s, sy);
    ctx.lineTo(sx + s * 0.35, sy + s * 0.35);
    ctx.lineTo(sx, sy + s);
    ctx.lineTo(sx - s * 0.35, sy + s * 0.35);
    ctx.lineTo(sx - s, sy);
    ctx.lineTo(sx - s * 0.35, sy - s * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}
