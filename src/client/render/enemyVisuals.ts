import type { EnemyArchetypeId } from '../../shared/config.js';
import type { EnemyNetState, EnemyTier } from '../../shared/types.js';
import type { HitFlashEntry } from './feedbackEffects.js';
import type { RenderFrameState } from './renderer.js';

export type EnemyVisualRenderer = (
  ctx: CanvasRenderingContext2D,
  enemy: EnemyNetState,
  state: RenderFrameState
) => void;

const TIER_DEFAULT_ARCHETYPE: Record<EnemyTier, EnemyArchetypeId> = {
  SMALL: 'SWARMER',
  MEDIUM: 'BRUISER',
  LARGE: 'GOLIATH',
  BOSS: 'OMEGA_CORE',
};

export function resolveEnemyArchetypeId(enemy: EnemyNetState): EnemyArchetypeId {
  if (enemy.archetypeId && enemy.archetypeId in ENEMY_VISUAL_RENDERERS) {
    return enemy.archetypeId as EnemyArchetypeId;
  }
  return TIER_DEFAULT_ARCHETYPE[enemy.tier];
}

function withOrientedEnemy(
  ctx: CanvasRenderingContext2D,
  enemy: EnemyNetState,
  drawBody: (r: number) => void
): void {
  const angle =
    Math.hypot(enemy.vx, enemy.vy) > 1 ? Math.atan2(enemy.vy, enemy.vx) : 0;
  ctx.save();
  ctx.translate(enemy.x, enemy.y);
  ctx.rotate(angle);
  drawBody(enemy.radius);
  ctx.restore();
}

function drawBossShieldHex(
  ctx: CanvasRenderingContext2D,
  r: number,
  rot: number
): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 - rot * 0.5;
    const sx = Math.cos(a) * (r + 14);
    const sy = Math.sin(a) * (r + 14);
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  }
  ctx.closePath();

  ctx.strokeStyle = 'rgba(2, 132, 199, 0.34)';
  ctx.lineWidth = 10;
  ctx.stroke();

  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 3;
  ctx.stroke();
}

export const ENEMY_VISUAL_RENDERERS: Record<
  EnemyArchetypeId,
  EnemyVisualRenderer
> = {
  SHIELD_PYLON(ctx, enemy, state) {
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.2)';
    ctx.lineWidth = 6.5;
    ctx.setLineDash([8, 6]);
    ctx.lineDashOffset = -(state.nowMs * 0.02) % 14;
    ctx.beginPath();
    ctx.moveTo(enemy.x, enemy.y);
    ctx.lineTo(0, 0);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.translate(enemy.x, enemy.y);
    const r = enemy.radius;
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.25);
    ctx.lineTo(r, 0);
    ctx.lineTo(0, r * 1.25);
    ctx.lineTo(-r, 0);
    ctx.closePath();

    ctx.strokeStyle = 'rgba(2, 132, 199, 0.34)';
    ctx.lineWidth = 8;
    ctx.stroke();

    ctx.fillStyle = '#0e2439';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3;
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#c084fc';
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.6);
    ctx.lineTo(r * 0.45, 0);
    ctx.lineTo(0, r * 0.6);
    ctx.lineTo(-r * 0.45, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  },

  OMEGA_CORE(ctx, enemy, state) {
    ctx.save();
    ctx.translate(enemy.x, enemy.y);
    const r = enemy.radius;
    const rot = state.nowMs * 0.0008;

    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 + rot;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();

    // Layered outer boss aura without shadowBlur GPU stall
    ctx.strokeStyle = 'rgba(139, 92, 246, 0.24)';
    ctx.lineWidth = 14;
    ctx.stroke();

    ctx.fillStyle = '#6d28d9';
    ctx.strokeStyle = '#c4b5fd';
    ctx.lineWidth = 3.5;
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#150a2b';
    ctx.strokeStyle = '#a78bfa';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.58, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const innerPulse = 1 + 0.1 * Math.sin(state.nowMs * 0.006);
    ctx.fillStyle = 'rgba(232, 121, 249, 0.28)';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.42 * innerPulse, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#e879f9';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.28 * innerPulse, 0, Math.PI * 2);
    ctx.fill();

    if (state.worldBoss?.shieldActive) {
      drawBossShieldHex(ctx, r, rot);
    }
    ctx.restore();
  },

  PYROCLAST_TITAN(ctx, enemy, state) {
    ctx.save();
    ctx.translate(enemy.x, enemy.y);
    const r = enemy.radius;
    const rot = state.nowMs * 0.00055;
    const pulse = 1 + 0.09 * Math.sin(state.nowMs * 0.007);

    // Outer volcanic aura
    ctx.beginPath();
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6 + rot;
      const rad = i % 2 === 0 ? r * 1.1 : r * 0.78;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();

    ctx.strokeStyle = 'rgba(251, 146, 60, 0.28)';
    ctx.lineWidth = 14;
    ctx.stroke();

    ctx.fillStyle = '#431407';
    ctx.strokeStyle = '#fb923c';
    ctx.lineWidth = 3.5;
    ctx.fill();
    ctx.stroke();

    // Molten fissure lines
    ctx.strokeStyle = '#f97316';
    ctx.lineWidth = 2.4;
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 + rot;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r * 0.28, Math.sin(a) * r * 0.28);
      ctx.lineTo(Math.cos(a) * r * 0.85, Math.sin(a) * r * 0.85);
      ctx.stroke();
    }

    // Lava core
    ctx.fillStyle = '#ea580c';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.44 * pulse, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.22 * pulse, 0, Math.PI * 2);
    ctx.fill();

    // Orbiting ember diamonds
    ctx.fillStyle = '#fb923c';
    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 3; i++) {
      const a = -rot * 2.2 + (i * Math.PI * 2) / 3;
      const ox = Math.cos(a) * (r + 12);
      const oy = Math.sin(a) * (r + 12);
      ctx.beginPath();
      ctx.moveTo(ox, oy - 7);
      ctx.lineTo(ox + 6, oy);
      ctx.lineTo(ox, oy + 7);
      ctx.lineTo(ox - 6, oy);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    if (state.worldBoss?.shieldActive) {
      drawBossShieldHex(ctx, r, rot);
    }
    ctx.restore();
  },

  LABYRINTH_WEAVER(ctx, enemy, state) {
    ctx.save();
    ctx.translate(enemy.x, enemy.y);
    const r = enemy.radius;
    const rot = state.nowMs * 0.0008;
    const pulse = 1 + 0.08 * Math.sin(state.nowMs * 0.0065);

    // Outer maze ring arcs
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.24)';
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 5;
    ctx.strokeStyle = '#fbbf24';
    for (let i = 0; i < 3; i++) {
      const start = rot + (i * Math.PI * 2) / 3;
      ctx.beginPath();
      ctx.arc(0, 0, r, start, start + 1.45);
      ctx.stroke();
    }

    // Counter-rotating inner crimson maze ring
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ef4444';
    for (let i = 0; i < 4; i++) {
      const start = -rot * 1.3 + (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.68, start, start + 1.0);
      ctx.stroke();
    }

    // Angular spider diamond core
    ctx.fillStyle = '#1f1608';
    ctx.strokeStyle = '#fde68a';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.48 * pulse);
    ctx.lineTo(r * 0.48 * pulse, 0);
    ctx.lineTo(0, r * 0.48 * pulse);
    ctx.lineTo(-r * 0.48 * pulse, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.18 * pulse, 0, Math.PI * 2);
    ctx.fill();

    if (state.worldBoss?.shieldActive) {
      drawBossShieldHex(ctx, r, rot);
    }
    ctx.restore();
  },

  TEMPEST_SERAPH(ctx, enemy, state) {
    ctx.save();
    ctx.translate(enemy.x, enemy.y);
    const r = enemy.radius;
    const rot = state.nowMs * 0.0014;
    const pulse = 1 + 0.1 * Math.sin(state.nowMs * 0.009);

    // Fast rotating outer storm halo
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.3)';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.05, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#7dd3fc';
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 6]);
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.08, rot, rot + Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // 4 sleek storm wings
    ctx.save();
    ctx.rotate(rot * 0.35);
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(r * 0.24, 0);
      ctx.lineTo(r * 1.22, -r * 0.34);
      ctx.lineTo(r * 0.88, 0);
      ctx.lineTo(r * 1.22, r * 0.34);
      ctx.closePath();
      ctx.fillStyle = i % 2 === 0 ? '#0369a1' : '#9f1239';
      ctx.strokeStyle = i % 2 === 0 ? '#e0f2fe' : '#fda4af';
      ctx.lineWidth = 2.2;
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    // Inner prism core
    ctx.fillStyle = '#0c4a6e';
    ctx.strokeStyle = '#e0f2fe';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.44 * pulse);
    ctx.lineTo(r * 0.38 * pulse, 0);
    ctx.lineTo(0, r * 0.44 * pulse);
    ctx.lineTo(-r * 0.38 * pulse, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.16 * pulse, 0, Math.PI * 2);
    ctx.fill();

    if (state.worldBoss?.shieldActive) {
      drawBossShieldHex(ctx, r, rot);
    }
    ctx.restore();
  },

  DREAD_MONOLITH(ctx, enemy, state) {
    ctx.save();
    ctx.translate(enemy.x, enemy.y);
    const r = enemy.radius;
    const rot = state.nowMs * 0.00038;
    const pulse = 1 + 0.08 * Math.sin(state.nowMs * 0.0055);

    // Outer heavy monolith silhouette
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 + Math.PI / 8;
      const rad = i % 2 === 0 ? r * 1.06 : r * 0.88;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();

    ctx.strokeStyle = 'rgba(244, 63, 94, 0.28)';
    ctx.lineWidth = 15;
    ctx.stroke();

    ctx.fillStyle = '#18060d';
    ctx.strokeStyle = '#f43f5e';
    ctx.lineWidth = 3.8;
    ctx.fill();
    ctx.stroke();

    // 4 rotating monolith shield pillars
    ctx.fillStyle = '#3f0d1e';
    ctx.strokeStyle = '#fb7185';
    ctx.lineWidth = 2.4;
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.rotate(rot + (i * Math.PI) / 2);
      ctx.fillRect(r * 0.66, -12, 16, 24);
      ctx.strokeRect(r * 0.66, -12, 16, 24);
      ctx.restore();
    }

    // Pulsing scarlet rune sigil core
    ctx.strokeStyle = '#fda4af';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.44, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#e11d48';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.26 * pulse, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffe4e6';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.1 * pulse, 0, Math.PI * 2);
    ctx.fill();

    if (state.worldBoss?.shieldActive) {
      drawBossShieldHex(ctx, r, rot);
    }
    ctx.restore();
  },

  SPITTER(ctx, enemy) {
    withOrientedEnemy(ctx, enemy, (r) => {
      ctx.beginPath();
      ctx.moveTo(r * 1.15, 0);
      ctx.lineTo(-r * 0.55, r * 0.95);
      ctx.lineTo(-r * 0.95, r * 0.38);
      ctx.lineTo(-r * 0.45, 0);
      ctx.lineTo(-r * 0.95, -r * 0.38);
      ctx.lineTo(-r * 0.55, -r * 0.95);
      ctx.closePath();

      ctx.strokeStyle = 'rgba(217, 70, 239, 0.24)';
      ctx.lineWidth = 7;
      ctx.stroke();

      ctx.fillStyle = '#86198f';
      ctx.strokeStyle = '#f0abfc';
      ctx.lineWidth = 2.6;
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#a3e635';
      ctx.beginPath();
      ctx.arc(-r * 0.05, 0, r * 0.32, 0, Math.PI * 2);
      ctx.fill();
    });
  },

  BRUISER(ctx, enemy) {
    withOrientedEnemy(ctx, enemy, (r) => {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();

      ctx.strokeStyle = 'rgba(168, 85, 247, 0.24)';
      ctx.lineWidth = 7.5;
      ctx.stroke();

      ctx.fillStyle = '#9333ea';
      ctx.strokeStyle = '#d8b4fe';
      ctx.lineWidth = 3;
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f0abfc';
      ctx.beginPath();
      ctx.moveTo(r * 0.72, -r * 0.45);
      ctx.lineTo(r * 1.25, -r * 0.28);
      ctx.lineTo(r * 0.85, -r * 0.12);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(r * 0.72, r * 0.45);
      ctx.lineTo(r * 1.25, r * 0.28);
      ctx.lineTo(r * 0.85, r * 0.12);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#1a0b2e';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2);
      ctx.fill();
    });
  },

  GOLIATH(ctx, enemy) {
    withOrientedEnemy(ctx, enemy, (r) => {
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4 + Math.PI / 8;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();

      ctx.strokeStyle = 'rgba(139, 92, 246, 0.26)';
      ctx.lineWidth = 10;
      ctx.stroke();

      ctx.fillStyle = '#6d28d9';
      ctx.strokeStyle = '#c4b5fd';
      ctx.lineWidth = 3.5;
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#150a2b';
      ctx.strokeStyle = '#a78bfa';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
  },

  RIFT_RUNNER(ctx, enemy, state) {
    const r = enemy.radius;
    const speed = Math.hypot(enemy.vx, enemy.vy);
    const spin = state.nowMs * 0.0045;
    const pulse = 1 + 0.08 * Math.sin(state.nowMs * 0.012);

    ctx.save();
    ctx.translate(enemy.x, enemy.y);

    if (speed > 20) {
      const dirX = enemy.vx / speed;
      const dirY = enemy.vy / speed;
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.45)';
      ctx.lineWidth = r * 0.65;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-dirX * r * 2.4, -dirY * r * 2.4);
      ctx.lineTo(0, 0);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(251, 191, 36, 0.72)';
      ctx.lineWidth = r * 0.28;
      ctx.beginPath();
      ctx.moveTo(-dirX * r * 1.8, -dirY * r * 1.8);
      ctx.lineTo(0, 0);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
    ctx.lineWidth = 2.2;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.arc(0, 0, (r + 12) * pulse, spin * 0.5, spin * 0.5 + Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#fde047';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    for (let i = 0; i < 4; i++) {
      const a = -spin * 1.2 + (i * Math.PI) / 2;
      const ox = Math.cos(a) * (r + 9);
      const oy = Math.sin(a) * (r + 9);
      ctx.beginPath();
      ctx.moveTo(ox, oy - 4.5);
      ctx.lineTo(ox + 3.5, oy);
      ctx.lineTo(ox, oy + 4.5);
      ctx.lineTo(ox - 3.5, oy);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    ctx.rotate(spin * 0.35);
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const rad = i % 2 === 0 ? r * 1.18 : r * 0.74;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();

    ctx.strokeStyle = 'rgba(34, 211, 238, 0.3)';
    ctx.lineWidth = 9.5;
    ctx.stroke();

    ctx.fillStyle = '#06b6d4';
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 3;
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fef08a';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.58);
    ctx.lineTo(r * 0.44, 0);
    ctx.lineTo(0, r * 0.58);
    ctx.lineTo(-r * 0.44, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  },

  SWARMER(ctx, enemy) {
    withOrientedEnemy(ctx, enemy, (r) => {
      ctx.beginPath();
      ctx.moveTo(r, 0);
      ctx.lineTo(-r * 0.75, r * 0.85);
      ctx.lineTo(-r * 0.35, 0);
      ctx.lineTo(-r * 0.75, -r * 0.85);
      ctx.closePath();

      // Lightweight neon halo for massed swarmers (zero shadowBlur)
      ctx.strokeStyle = 'rgba(232, 121, 249, 0.22)';
      ctx.lineWidth = 6;
      ctx.stroke();

      ctx.fillStyle = '#c026d3';
      ctx.strokeStyle = '#e879f9';
      ctx.lineWidth = 2.5;
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#1a0b2e';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.35, 0, Math.PI * 2);
      ctx.fill();
    });
  },
};

export function renderDormantBossCore(
  ctx: CanvasRenderingContext2D,
  isIncoming: boolean,
  nowMs: number
): void {
  ctx.save();
  ctx.translate(0, 0);
  const pulse = 1 + 0.05 * Math.sin(nowMs * 0.003);
  const r = 64 * pulse;
  const glowAlpha = isIncoming ? 0.45 + 0.25 * Math.sin(nowMs * 0.008) : 0.15;

  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 + nowMs * 0.0002;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();

  ctx.strokeStyle = isIncoming
    ? `rgba(255, 42, 85, ${(glowAlpha * 0.42).toFixed(3)})`
    : 'rgba(112, 48, 64, 0.22)';
  ctx.lineWidth = isIncoming ? 14 : 7;
  ctx.stroke();

  ctx.fillStyle = isIncoming ? 'rgba(190, 18, 60, 0.4)' : 'rgba(30, 20, 35, 0.5)';
  ctx.strokeStyle = isIncoming
    ? `rgba(244, 63, 94, ${glowAlpha})`
    : 'rgba(80, 50, 70, 0.3)';
  ctx.lineWidth = 3;
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, r * 0.45, 0, Math.PI * 2);
  ctx.strokeStyle = isIncoming ? '#fb7185' : 'rgba(120, 80, 100, 0.4)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

export function renderEnemyHitFlash(
  ctx: CanvasRenderingContext2D,
  enemy: EnemyNetState,
  hitFlash: HitFlashEntry
): void {
  const frac = Math.max(0, Math.min(1, hitFlash.ttl / hitFlash.maxTtl));
  const flashAlpha = frac * hitFlash.intensity;
  const flashR = enemy.radius * (1.02 + 0.14 * frac);

  ctx.save();
  // Outer soft halo instead of shadowBlur
  ctx.globalAlpha = Math.min(0.35, flashAlpha * 0.35);
  ctx.fillStyle = hitFlash.color;
  ctx.beginPath();
  ctx.arc(enemy.x, enemy.y, flashR * 1.15, 0, Math.PI * 2);
  ctx.fill();

  ctx.globalAlpha = Math.min(0.85, flashAlpha * 0.78);
  ctx.beginPath();
  ctx.arc(enemy.x, enemy.y, flashR * 0.88, 0, Math.PI * 2);
  ctx.fill();

  ctx.globalAlpha = Math.min(0.95, flashAlpha);
  ctx.strokeStyle = hitFlash.color;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(enemy.x, enemy.y, flashR + 2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

export function renderEnemyCastProgress(
  ctx: CanvasRenderingContext2D,
  enemy: EnemyNetState
): void {
  const clampedCast = Math.min(1, enemy.castProgress);
  const castColor = clampedCast > 0.72 ? '#ff1e2d' : '#ff5722';
  const haloColor =
    clampedCast > 0.72 ? 'rgba(255, 30, 45, 0.28)' : 'rgba(255, 87, 34, 0.28)';
  const startA = -Math.PI / 2;
  const endA = startA + Math.PI * 2 * clampedCast;

  ctx.save();
  ctx.strokeStyle = haloColor;
  ctx.lineWidth = 8.5;
  ctx.beginPath();
  ctx.arc(enemy.x, enemy.y, enemy.radius + 9, startA, endA);
  ctx.stroke();

  ctx.strokeStyle = castColor;
  ctx.lineWidth = 3.5;
  ctx.stroke();

  ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const r1 = enemy.radius + 5;
    const r2 = enemy.radius + 13;
    ctx.beginPath();
    ctx.moveTo(enemy.x + Math.cos(a) * r1, enemy.y + Math.sin(a) * r1);
    ctx.lineTo(enemy.x + Math.cos(a) * r2, enemy.y + Math.sin(a) * r2);
    ctx.stroke();
  }
  ctx.restore();
}

export function renderEnemyHealthBar(
  ctx: CanvasRenderingContext2D,
  enemy: EnemyNetState
): void {
  const isRiftRunner = enemy.archetypeId === 'RIFT_RUNNER';
  const isElite = enemy.tier === 'LARGE' || enemy.tier === 'BOSS';
  if (enemy.hp >= enemy.maxHp && !isElite) return;

  const barW = isRiftRunner
    ? 64
    : isElite
      ? 58
      : enemy.tier === 'MEDIUM'
        ? 42
        : 32;
  const barH = isElite ? 6 : 4;
  const barX = enemy.x - barW / 2;
  const barY = enemy.y - enemy.radius - 12;

  ctx.save();
  if (isElite) {
    ctx.font = 'bold 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = isRiftRunner ? '#fde047' : '#d8b4fe';
    ctx.fillText(
      isRiftRunner ? `◆ ${enemy.name.toUpperCase()}` : enemy.name,
      enemy.x,
      barY - 4
    );
  }

  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  ctx.fillRect(barX, barY, barW, barH);

  const hpRatio = Math.max(0, Math.min(1, enemy.hp / enemy.maxHp));
  ctx.fillStyle = isRiftRunner
    ? '#22d3ee'
    : enemy.tier === 'MEDIUM'
      ? '#a855f7'
      : isElite
        ? '#8b5cf6'
        : '#e879f9';
  ctx.fillRect(barX, barY, barW * hpRatio, barH);
  ctx.restore();
}
