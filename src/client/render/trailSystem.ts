import { getRoleColor } from '../../shared/config.js';
import type { PlayerTrailId } from '../../shared/cosmetics.js';
import type { PlayerNetState } from '../../shared/types.js';
import { clamp01, drawDiamond, drawPlusIcon } from './drawPrimitives.js';
import type {
  ActiveDashState,
  DashGhost,
  TrailParticle,
} from './eventFx.js';
import {
  isCircleInViewport,
  swapRemoveAt,
  type ViewportBounds,
} from './viewport.js';

const MAX_DASH_GHOSTS = 60;
const MAX_TRAIL_PARTICLES = 450;

export type TrailEmitter = (player: PlayerNetState) => TrailParticle | null;

export const PLAYER_TRAIL_EMITTERS: Record<PlayerTrailId, TrailEmitter> = {
  none: () => null,

  ember_sparks(player) {
    const ttl = 0.35;
    const radius = 3.2 + Math.random() * 1.8;
    const color = Math.random() < 0.5 ? '#f97316' : '#fbbf24';
    const driftAngle = Math.random() * Math.PI * 2;
    const driftSpeed = 8 + Math.random() * 14;
    return {
      shape: 'DIAMOND',
      x: player.x + (Math.random() - 0.5) * 6,
      y: player.y + (Math.random() - 0.5) * 6,
      vx: Math.cos(driftAngle) * driftSpeed,
      vy: Math.sin(driftAngle) * driftSpeed,
      radius,
      color,
      ttl,
      maxTtl: ttl,
    };
  },

  neon_ribbon(player) {
    const ttl = 0.3;
    return {
      shape: 'CIRCLE',
      x: player.x,
      y: player.y,
      vx: 0,
      vy: 0,
      radius: 4.5,
      color: getRoleColor(player.role),
      ttl,
      maxTtl: ttl,
    };
  },

  cosmic_dust(player) {
    const ttl = 0.45;
    const radius = 2.6 + Math.random() * 2.0;
    const rand = Math.random();
    const color = rand < 0.33 ? '#c084fc' : rand < 0.66 ? '#38bdf8' : '#fde047';
    const driftAngle = Math.random() * Math.PI * 2;
    const driftSpeed = 4 + Math.random() * 8;
    return {
      shape: 'STAR',
      x: player.x + (Math.random() - 0.5) * 8,
      y: player.y + (Math.random() - 0.5) * 8,
      vx: Math.cos(driftAngle) * driftSpeed,
      vy: Math.sin(driftAngle) * driftSpeed,
      radius,
      color,
      ttl,
      maxTtl: ttl,
    };
  },
};

export class TrailSystem {
  private trailParticles: TrailParticle[] = [];
  private dashGhosts: DashGhost[] = [];
  private activeDashes = new Map<string, ActiveDashState>();
  private dashGhostCursor = 0;

  public reset(): void {
    this.trailParticles.length = 0;
    this.dashGhosts.length = 0;
    this.activeDashes.clear();
    this.dashGhostCursor = 0;
  }

  public triggerDash(playerId: string, remaining: number, spawnAccum: number): void {
    this.activeDashes.set(playerId, { remaining, spawnAccum });
  }

  public updateAndRender(
    ctx: CanvasRenderingContext2D,
    playerMap: ReadonlyMap<string, PlayerNetState>,
    dt: number,
    viewport?: ViewportBounds
  ): void {
    // 1. DD Phase Dash afterimage emission
    for (const [playerId, dash] of this.activeDashes.entries()) {
      dash.remaining -= dt;
      dash.spawnAccum += dt;
      const player = playerMap.get(playerId);

      if (!player || player.dead || dash.remaining <= 0) {
        this.activeDashes.delete(playerId);
        continue;
      }

      if (dash.spawnAccum >= 0.04) {
        dash.spawnAccum = 0;
        const speed = Math.hypot(player.vx, player.vy);
        const angle =
          speed > 20
            ? Math.atan2(player.vy, player.vx)
            : Math.atan2(player.aimY, player.aimX);

        const ghost: DashGhost = {
          x: player.x,
          y: player.y,
          radius: player.radius,
          angle,
          color: '#ff2a55',
          ttl: 0.24,
          maxTtl: 0.24,
        };
        if (this.dashGhosts.length < MAX_DASH_GHOSTS) {
          this.dashGhosts.push(ghost);
        } else {
          const idx = this.dashGhostCursor % MAX_DASH_GHOSTS;
          this.dashGhosts[idx] = ghost;
          this.dashGhostCursor = (idx + 1) % MAX_DASH_GHOSTS;
        }
      }
    }

    // Render DD Dash Ghosts behind players
    for (let i = this.dashGhosts.length - 1; i >= 0; i--) {
      const g = this.dashGhosts[i];
      g.ttl -= dt;
      if (g.ttl <= 0) {
        swapRemoveAt(this.dashGhosts, i);
        continue;
      }

      if (!isCircleInViewport(g.x, g.y, g.radius + 8, viewport)) continue;

      const alpha = clamp01(g.ttl / g.maxTtl) * 0.55;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(g.x, g.y);
      ctx.rotate(g.angle);

      ctx.fillStyle = 'rgba(255, 42, 85, 0.35)';
      ctx.strokeStyle = '#e879f9';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, g.radius * 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = '#fda4af';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-g.radius * 0.3, -g.radius * 0.65);
      ctx.lineTo(g.radius * 0.55, 0);
      ctx.lineTo(-g.radius * 0.3, g.radius * 0.65);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Equipped Cosmetic Trails
    for (const player of playerMap.values()) {
      if (player.dead) continue;
      if (!isCircleInViewport(player.x, player.y, player.radius + 64, viewport)) {
        continue;
      }
      const speed = Math.hypot(player.vx, player.vy);
      if (speed <= 15) continue;

      const trailId = (player.equippedTrail ?? 'none') as PlayerTrailId;
      const emitter = PLAYER_TRAIL_EMITTERS[trailId];
      if (emitter && this.trailParticles.length < MAX_TRAIL_PARTICLES) {
        const particle = emitter(player);
        if (particle) {
          this.trailParticles.push(particle);
        }
      }
    }

    if (this.trailParticles.length === 0) return;

    ctx.save();
    for (let i = this.trailParticles.length - 1; i >= 0; i--) {
      const p = this.trailParticles[i];
      p.ttl -= dt;
      if (p.ttl <= 0) {
        swapRemoveAt(this.trailParticles, i);
        continue;
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;

      if (!isCircleInViewport(p.x, p.y, p.radius + 4, viewport)) continue;

      const alpha = clamp01(p.ttl / p.maxTtl);
      const r = p.radius * (0.6 + 0.4 * alpha);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;

      if (p.shape === 'DIAMOND') {
        drawDiamond(ctx, p.x, p.y, r);
        ctx.fill();
      } else if (p.shape === 'STAR') {
        ctx.strokeStyle = p.color;
        drawPlusIcon(ctx, p.x, p.y, r, 1.5);
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
}
