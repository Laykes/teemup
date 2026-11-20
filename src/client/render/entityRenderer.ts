import {
  type EnemyArchetypeId,
  getRoleColor,
  SHOW_BOT_TAG,
} from '../../shared/config.js';
import type { PlayerSkinId } from '../../shared/cosmetics.js';
import type {
  EnemyNetState,
  EnemyTier,
  PlayerNetState,
  ProjectileKind,
  ProjectileNetState,
} from '../../shared/types.js';
import type { RenderFrameState } from './renderer.js';

export type ProjectileVisualRenderer = (
  ctx: CanvasRenderingContext2D,
  proj: ProjectileNetState,
  nowMs: number
) => void;

export type EnemyVisualRenderer = (
  ctx: CanvasRenderingContext2D,
  enemy: EnemyNetState,
  state: RenderFrameState
) => void;

export type SkinVisualRenderer = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  nowMs: number
) => void;

const TIER_DEFAULT_ARCHETYPE: Record<EnemyTier, EnemyArchetypeId> = {
  SMALL: 'SWARMER',
  MEDIUM: 'BRUISER',
  LARGE: 'GOLIATH',
  BOSS: 'OMEGA_CORE',
};

function resolveEnemyArchetypeId(enemy: EnemyNetState): EnemyArchetypeId {
  if (enemy.archetypeId && enemy.archetypeId in ENEMY_VISUAL_RENDERERS) {
    return enemy.archetypeId as EnemyArchetypeId;
  }
  return TIER_DEFAULT_ARCHETYPE[enemy.tier];
}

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

export const ENEMY_VISUAL_RENDERERS: Record<
  EnemyArchetypeId,
  EnemyVisualRenderer
> = {
  SHIELD_PYLON(ctx, enemy, state) {
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 2.5;
    ctx.shadowColor = '#38bdf8';
    ctx.shadowBlur = 10;
    ctx.setLineDash([8, 6]);
    ctx.lineDashOffset = -(state.nowMs * 0.02) % 14;
    ctx.beginPath();
    ctx.moveTo(enemy.x, enemy.y);
    ctx.lineTo(0, 0);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.translate(enemy.x, enemy.y);
    const r = enemy.radius;
    ctx.fillStyle = '#0e2439';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3;
    ctx.shadowColor = '#0284c7';
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.25);
    ctx.lineTo(r, 0);
    ctx.lineTo(0, r * 1.25);
    ctx.lineTo(-r, 0);
    ctx.closePath();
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

    ctx.fillStyle = '#6d28d9';
    ctx.strokeStyle = '#c4b5fd';
    ctx.lineWidth = 3.5;
    ctx.shadowColor = '#8b5cf6';
    ctx.shadowBlur = 20;

    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 + rot;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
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
    ctx.fillStyle = '#e879f9';
    ctx.shadowColor = '#e879f9';
    ctx.shadowBlur = 15;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.28 * innerPulse, 0, Math.PI * 2);
    ctx.fill();

    if (state.worldBoss?.shieldActive) {
      ctx.strokeStyle = '#38bdf8';
      ctx.shadowColor = '#0284c7';
      ctx.shadowBlur = 18;
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 - rot * 0.5;
        const sx = Math.cos(a) * (r + 14);
        const sy = Math.sin(a) * (r + 14);
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  },

  SPITTER(ctx, enemy) {
    withOrientedEnemy(ctx, enemy, (r) => {
      ctx.fillStyle = '#86198f';
      ctx.strokeStyle = '#f0abfc';
      ctx.lineWidth = 2.6;
      ctx.shadowColor = '#d946ef';
      ctx.shadowBlur = 10;

      ctx.beginPath();
      ctx.moveTo(r * 1.15, 0);
      ctx.lineTo(-r * 0.55, r * 0.95);
      ctx.lineTo(-r * 0.95, r * 0.38);
      ctx.lineTo(-r * 0.45, 0);
      ctx.lineTo(-r * 0.95, -r * 0.38);
      ctx.lineTo(-r * 0.55, -r * 0.95);
      ctx.closePath();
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
      ctx.fillStyle = '#9333ea';
      ctx.strokeStyle = '#d8b4fe';
      ctx.lineWidth = 3;
      ctx.shadowColor = '#a855f7';
      ctx.shadowBlur = 10;

      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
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
      ctx.fillStyle = '#6d28d9';
      ctx.strokeStyle = '#c4b5fd';
      ctx.lineWidth = 3.5;
      ctx.shadowColor = '#8b5cf6';
      ctx.shadowBlur = 16;

      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4 + Math.PI / 8;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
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

    // Sparkling speed wake behind the fleeing loot crystal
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

    // Pulsing golden-cyan treasure beacon halo
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
    ctx.lineWidth = 2.2;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.arc(0, 0, (r + 12) * pulse, spin * 0.5, spin * 0.5 + Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // 4 orbiting crystal diamond shards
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

    // Main faceted crystal diamond body
    ctx.rotate(spin * 0.35);
    ctx.fillStyle = '#06b6d4';
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 3;
    ctx.shadowColor = '#22d3ee';
    ctx.shadowBlur = 18;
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
    ctx.fill();
    ctx.stroke();

    // Inner radiant prism core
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
      ctx.fillStyle = '#c026d3';
      ctx.strokeStyle = '#e879f9';
      ctx.lineWidth = 2.5;
      ctx.shadowColor = '#e879f9';
      ctx.shadowBlur = 8;

      ctx.beginPath();
      ctx.moveTo(r, 0);
      ctx.lineTo(-r * 0.75, r * 0.85);
      ctx.lineTo(-r * 0.35, 0);
      ctx.lineTo(-r * 0.75, -r * 0.85);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#1a0b2e';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.35, 0, Math.PI * 2);
      ctx.fill();
    });
  },
};

export const PLAYER_SKIN_RENDERERS: Record<PlayerSkinId, SkinVisualRenderer> = {
  default: () => {},

  plasma_vortex(ctx, x, y, radius, nowMs) {
    const rot = nowMs * 0.004;
    const arcR = radius * 0.7;
    ctx.save();
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const angle = rot + (i * 2 * Math.PI) / 3;
      const color = i % 2 === 0 ? '#38bdf8' : '#e879f9';
      ctx.strokeStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(x, y, arcR, angle, angle + (Math.PI * 2) / 4.5);
      ctx.stroke();
    }
    ctx.restore();
  },

  cyber_hex(ctx, x, y, radius, nowMs) {
    const rot = nowMs * 0.002;
    const hexR = radius * 0.62;
    ctx.save();
    ctx.strokeStyle = '#22d3ee';
    ctx.shadowColor = '#22d3ee';
    ctx.shadowBlur = 8;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = rot + (i * Math.PI) / 3;
      const hx = x + Math.cos(a) * hexR;
      const hy = y + Math.sin(a) * hexR;
      if (i === 0) ctx.moveTo(hx, hy);
      else ctx.lineTo(hx, hy);
    }
    ctx.closePath();
    ctx.stroke();

    ctx.fillStyle = '#facc15';
    ctx.shadowColor = '#facc15';
    ctx.shadowBlur = 6;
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

    ctx.strokeStyle = '#a855f7';
    ctx.shadowColor = '#c084fc';
    ctx.shadowBlur = 10;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(x, y, pulseR, 0, Math.PI * 2);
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
    ctx.fillStyle = '#fde047';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.8;
    ctx.shadowColor = '#fde047';
    ctx.shadowBlur = 12;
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

export function formatPlayerDisplayName(
  player: Pick<PlayerNetState, 'name' | 'isBot'>,
  showBotTag = SHOW_BOT_TAG
): string {
  if (showBotTag && player.isBot) {
    return `⚙ ${player.name}`;
  }
  return player.name;
}

export class EntityRenderer {
  public render(ctx: CanvasRenderingContext2D, state: RenderFrameState): void {
    if (
      !state.worldBoss ||
      state.worldBoss.runPhase === 'FARMING' ||
      state.worldBoss.runPhase === 'BOSS_INCOMING'
    ) {
      this.renderDormantBossCore(
        ctx,
        state.worldBoss?.runPhase === 'BOSS_INCOMING',
        state.nowMs
      );
    }
    this.renderProjectiles(ctx, state.projectiles, state.nowMs);
    this.renderEnemies(ctx, state.enemies, state);
    this.renderPlayers(ctx, state.players, state.self, state.nowMs);
  }

  private renderDormantBossCore(
    ctx: CanvasRenderingContext2D,
    isIncoming: boolean,
    nowMs: number
  ): void {
    ctx.save();
    ctx.translate(0, 0);
    const pulse = 1 + 0.05 * Math.sin(nowMs * 0.003);
    const r = 64 * pulse;
    const glowAlpha = isIncoming ? 0.45 + 0.25 * Math.sin(nowMs * 0.008) : 0.15;
    ctx.fillStyle = isIncoming ? 'rgba(190, 18, 60, 0.4)' : 'rgba(30, 20, 35, 0.5)';
    ctx.strokeStyle = isIncoming ? `rgba(244, 63, 94, ${glowAlpha})` : 'rgba(80, 50, 70, 0.3)';
    ctx.lineWidth = 3;
    ctx.shadowColor = isIncoming ? '#ff2a55' : '#703040';
    ctx.shadowBlur = isIncoming ? 25 : 8;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 + nowMs * 0.0002;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, r * 0.45, 0, Math.PI * 2);
    ctx.strokeStyle = isIncoming ? '#fb7185' : 'rgba(120, 80, 100, 0.4)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  private renderProjectiles(
    ctx: CanvasRenderingContext2D,
    projectiles: ProjectileNetState[],
    nowMs: number
  ): void {
    for (const p of projectiles) {
      const renderer =
        PROJECTILE_VISUAL_RENDERERS[p.kind] ??
        PROJECTILE_VISUAL_RENDERERS.DD_PLASMA;
      renderer(ctx, p, nowMs);
    }
  }

  private renderEnemies(
    ctx: CanvasRenderingContext2D,
    enemies: EnemyNetState[],
    state: RenderFrameState
  ): void {
    for (const enemy of enemies) {
      const archetypeId = resolveEnemyArchetypeId(enemy);
      ENEMY_VISUAL_RENDERERS[archetypeId](ctx, enemy, state);

      const hitFlash = state.enemyHitFlashes?.get(enemy.id);
      if (hitFlash && hitFlash.ttl > 0 && hitFlash.maxTtl > 0) {
        const frac = Math.max(0, Math.min(1, hitFlash.ttl / hitFlash.maxTtl));
        const flashAlpha = frac * hitFlash.intensity;
        const flashR = enemy.radius * (1.02 + 0.14 * frac);
        ctx.save();
        ctx.globalAlpha = Math.min(0.85, flashAlpha * 0.78);
        ctx.fillStyle = hitFlash.color;
        ctx.shadowColor = hitFlash.color;
        ctx.shadowBlur = 14;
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

      if (enemy.castProgress > 0) {
        const clampedCast = Math.min(1, enemy.castProgress);
        const castColor = clampedCast > 0.72 ? '#ff1e2d' : '#ff5722';
        ctx.save();
        ctx.strokeStyle = castColor;
        ctx.shadowColor = castColor;
        ctx.shadowBlur = 12;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(
          enemy.x,
          enemy.y,
          enemy.radius + 9,
          -Math.PI / 2,
          -Math.PI / 2 + Math.PI * 2 * clampedCast
        );
        ctx.stroke();

        // Warning ticks around casting enemy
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

      this.renderStatusAuras(
        ctx,
        enemy.x,
        enemy.y,
        enemy.radius,
        enemy.effects,
        state.nowMs
      );

      const isRiftRunner = enemy.archetypeId === 'RIFT_RUNNER';
      const isElite = enemy.tier === 'LARGE' || enemy.tier === 'BOSS';
      if (enemy.hp < enemy.maxHp || isElite) {
        const barW = isRiftRunner ? 64 : isElite ? 58 : enemy.tier === 'MEDIUM' ? 42 : 32;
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
    }
  }

  private renderPlayers(
    ctx: CanvasRenderingContext2D,
    players: PlayerNetState[],
    self: PlayerNetState | null,
    nowMs: number
  ): void {
    const playerMap = new Map<string, PlayerNetState>();
    for (const p of players) {
      playerMap.set(p.id, p);
    }
    if (self) {
      playerMap.set(self.id, self);
    }

    for (const player of playerMap.values()) {
      if (player.dead) continue;

      const isSelf = self !== null && player.id === self.id;
      const roleColor = getRoleColor(player.role);

      const aimDist = Math.hypot(player.aimX, player.aimY);
      const dirX = aimDist > 1e-4 ? player.aimX / aimDist : 1;
      const dirY = aimDist > 1e-4 ? player.aimY / aimDist : 0;
      const aimAngle = Math.atan2(dirY, dirX);

      // Tactical aim chevron pointer
      ctx.save();
      ctx.translate(player.x, player.y);
      ctx.rotate(aimAngle);
      ctx.fillStyle = roleColor;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(player.radius + 14, 0);
      ctx.lineTo(player.radius + 4, -5.5);
      ctx.lineTo(player.radius + 6.5, 0);
      ctx.lineTo(player.radius + 4, 5.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.fillStyle = '#0d1322';
      ctx.beginPath();
      ctx.arc(player.x, player.y, player.radius, 0, Math.PI * 2);
      ctx.fill();

      // Render equipped core skin inside blob
      const skin = player.equippedSkin ?? 'default';
      this.renderPlayerSkinCore(ctx, player.x, player.y, player.radius, skin, nowMs);

      // Distinct outer role border with role color
      ctx.strokeStyle = roleColor;
      ctx.lineWidth = 3.5;
      ctx.shadowColor = roleColor;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(player.x, player.y, player.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      if (player.shield > 0) {
        const shieldR = player.radius + 7;
        const rot = nowMs * 0.0014;
        ctx.save();
        ctx.strokeStyle = 'rgba(0, 168, 255, 0.9)';
        ctx.shadowColor = '#00a8ff';
        ctx.shadowBlur = 10;
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        // 6 segmented hexagonal energy barrier facets
        for (let i = 0; i < 6; i++) {
          const a0 = rot + (i * Math.PI) / 3 + 0.09;
          const a1 = rot + ((i + 1) * Math.PI) / 3 - 0.09;
          ctx.beginPath();
          ctx.moveTo(player.x + Math.cos(a0) * shieldR, player.y + Math.sin(a0) * shieldR);
          ctx.lineTo(player.x + Math.cos(a1) * shieldR, player.y + Math.sin(a1) * shieldR);
          ctx.stroke();
        }
        ctx.fillStyle = '#bae6fd';
        for (let i = 0; i < 6; i++) {
          const a = rot + (i * Math.PI) / 3;
          ctx.beginPath();
          ctx.arc(
            player.x + Math.cos(a) * shieldR,
            player.y + Math.sin(a) * shieldR,
            1.8,
            0,
            Math.PI * 2
          );
          ctx.fill();
        }
        ctx.restore();
      }

      if (
        player.activePerks &&
        (player.activePerks['tank_bloodlust'] ?? 0) > 0
      ) {
        const missingHpRatio = Math.max(
          0,
          Math.min(1, 1 - player.hp / Math.max(1, player.maxHp))
        );
        const auraAlpha = 0.2 + 0.6 * missingHpRatio;
        const auraPulse = 1 + 0.08 * Math.sin(nowMs * 0.008);
        const auraRadius = (player.radius + 8 + 10 * missingHpRatio) * auraPulse;

        ctx.save();
        ctx.strokeStyle = `rgba(255, 42, 85, ${auraAlpha})`;
        ctx.lineWidth = 2.5;
        ctx.shadowColor = '#ff2a55';
        ctx.shadowBlur = 12 + 10 * missingHpRatio;
        ctx.beginPath();
        ctx.arc(player.x, player.y, auraRadius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = `rgba(255, 42, 85, ${auraAlpha * 0.25})`;
        ctx.fill();
        ctx.restore();
      }

      if (player.flow && player.flow.overdriveRemaining > 0) {
        this.drawOverdriveAura(
          ctx,
          player.x,
          player.y,
          player.radius,
          player.flow.trinityActive,
          nowMs
        );
      }

      this.renderStatusAuras(
        ctx,
        player.x,
        player.y,
        player.radius,
        player.effects,
        nowMs
      );

      const barW = 44;
      const barH = 5;
      const barX = player.x - barW / 2;
      const barY = player.y - player.radius - 8;

      ctx.save();
      if (player.crowns > 0) {
        const crownY = player.y - player.radius - 28;
        ctx.save();
        ctx.fillStyle = '#fbbf24';
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.5;
        ctx.shadowColor = '#f59e0b';
        ctx.shadowBlur = 8;

        ctx.beginPath();
        ctx.moveTo(player.x - 9, crownY + 4);
        ctx.lineTo(player.x - 9, crownY - 3);
        ctx.lineTo(player.x - 4, crownY);
        ctx.lineTo(player.x, crownY - 6);
        ctx.lineTo(player.x + 4, crownY);
        ctx.lineTo(player.x + 9, crownY - 3);
        ctx.lineTo(player.x + 9, crownY + 4);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        if (player.crowns > 1) {
          ctx.font = 'bold 9px Inter, sans-serif';
          ctx.textAlign = 'left';
          ctx.fillStyle = '#fbbf24';
          ctx.shadowBlur = 4;
          ctx.fillText(`×${player.crowns}`, player.x + 12, crownY + 2);
        }
        ctx.restore();
      }

      ctx.font = 'bold 11px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = isSelf
        ? '#a0e0ff'
        : player.isBot && SHOW_BOT_TAG
          ? '#cbd5e1'
          : '#e2e8f0';
      const label = formatPlayerDisplayName(player, SHOW_BOT_TAG);
      ctx.fillText(label, player.x, player.y - player.radius - 13);

      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.fillRect(barX, barY, barW, barH);

      const hpRatio = Math.max(0, Math.min(1, player.hp / player.maxHp));
      ctx.fillStyle = roleColor;
      ctx.fillRect(barX, barY, barW * hpRatio, barH);

      if (player.shield > 0) {
        const shieldRatio = Math.min(1, player.shield / player.maxHp);
        ctx.fillStyle = 'rgba(0, 168, 255, 0.7)';
        ctx.fillRect(barX, barY, barW * shieldRatio, barH);
      }
      ctx.restore();
    }
  }

  private renderStatusAuras(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    effects: EnemyNetState['effects'],
    nowMs: number
  ): void {
    if (!effects || effects.length === 0) return;

    let hasOvercharge = false;
    let hasSlow = false;
    let hasMark = false;
    let hasTaunt = false;
    let hasStun = false;
    let hasChrono = false;

    for (const eff of effects) {
      if (eff.type === 'OVERCHARGE') hasOvercharge = true;
      else if (eff.type === 'SLOW') hasSlow = true;
      else if (eff.type === 'MARK') hasMark = true;
      else if (eff.type === 'TAUNT') hasTaunt = true;
      else if (eff.type === 'STUN') hasStun = true;
      else if (eff.type === 'HASTE' || eff.type === 'CDR') hasChrono = true;
    }

    if (hasOvercharge) {
      this.drawOverchargeAura(ctx, x, y, radius, nowMs);
    }
    if (hasChrono) {
      this.drawChronoAura(ctx, x, y, radius, nowMs);
    }
    if (hasSlow) {
      this.drawSlowAura(ctx, x, y, radius, nowMs);
    }
    if (hasMark) {
      this.drawMarkReticle(ctx, x, y, radius, nowMs);
    }
    if (hasTaunt) {
      this.drawTauntBrackets(ctx, x, y, radius, nowMs);
    }
    if (hasStun) {
      this.drawStunStars(ctx, x, y, radius, nowMs);
    }
  }

  private drawOverchargeAura(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    nowMs: number
  ): void {
    ctx.save();
    // Rising neon-green power chevrons on left & right flanks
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

    // Side energy arcs
    ctx.globalAlpha = 0.75;
    ctx.beginPath();
    ctx.arc(x, y, radius + 4, -0.55, 0.55);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, radius + 4, Math.PI - 0.55, Math.PI + 0.55);
    ctx.stroke();
    ctx.restore();
  }

  private drawChronoAura(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    nowMs: number
  ): void {
    const rot = nowMs * 0.0055;
    const r = radius + 9;
    ctx.save();
    // Positive Chrono buff uses green-lime spectrum to clearly separate from icy cyan SLOW
    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    for (let i = 0; i < 2; i++) {
      const a = rot + i * Math.PI;
      ctx.beginPath();
      ctx.arc(x, y, r, a, a + 0.85);
      ctx.stroke();

      // Bright lime-gold speed tick at leading tip
      const tx = x + Math.cos(a + 0.85) * r;
      const ty = y + Math.sin(a + 0.85) * r;
      ctx.fillStyle = '#bef264';
      ctx.beginPath();
      ctx.arc(tx, ty, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawSlowAura(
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
    // 4 icy crystal shards pointing inward around perimeter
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

  private drawMarkReticle(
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
    // 4 sharp targeting ticks around marked target
    for (let i = 0; i < 4; i++) {
      const a = rot + (i * Math.PI) / 2;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      ctx.beginPath();
      ctx.moveTo(x + cos * (r - 2), y + sin * (r - 2));
      ctx.lineTo(x + cos * (r + 5), y + sin * (r + 5));
      ctx.stroke();
    }

    // Overhead purple diamond mark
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

  private drawTauntBrackets(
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
    // 4 angled aggro lock brackets
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      ctx.beginPath();
      ctx.arc(x, y, r, a - 0.25, a + 0.25);
      ctx.stroke();
    }

    // Overhead taunt exclamation crest
    const iconY = y - radius - 22;
    ctx.fillStyle = '#00a8ff';
    ctx.font = 'bold 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('⚔', x, iconY + 4);
    ctx.restore();
  }

  private drawStunStars(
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

  private drawOverdriveAura(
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

    ctx.save();
    ctx.lineWidth = isTrinity ? 3 : 2.4;
    ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const a0 = rot + (i * Math.PI * 2) / 3;
      const a1 = a0 + Math.PI * 0.42;
      ctx.strokeStyle = colors[i];
      ctx.shadowColor = colors[i];
      ctx.shadowBlur = isTrinity ? 16 : 12;
      ctx.beginPath();
      ctx.arc(x, y, auraR, a0, a1);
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

  private renderPlayerSkinCore(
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
}
