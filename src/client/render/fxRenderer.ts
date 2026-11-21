import { getRoleColor, MICRO_EVENT_META } from '../../shared/config.js';
import type { PlayerTrailId } from '../../shared/cosmetics.js';
import type {
  EnemyNetState,
  MicroEventNetState,
  PlayerNetState,
  WorldEvent,
  XpOrbNetState,
  ZoneNetState,
} from '../../shared/types.js';
import {
  clamp01,
  drawDiamond,
  drawInwardRadialChevron,
  drawPlusIcon,
} from './drawPrimitives.js';
import {
  type ActiveDashState,
  type BeamFx,
  type BurstWaveFx,
  type DashGhost,
  eventToFxSpecs,
  type FloatingNumber,
  type SlashFx,
  type SparkParticle,
  type TrailParticle,
} from './eventFx.js';
import {
  renderFallbackZone,
  ZONE_VISUAL_RENDERERS,
} from './zoneVisuals.js';

const MAX_SPARK_PARTICLES = 180;
const MAX_BURST_WAVES = 70;
const MAX_SLASH_FX = 90;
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

export class FxRenderer {
  private floatingNumbers: FloatingNumber[] = [];
  private burstWaves: BurstWaveFx[] = [];
  private slashFx: SlashFx[] = [];
  private sparkParticles: SparkParticle[] = [];
  private beamFx: BeamFx[] = [];
  private trailParticles: TrailParticle[] = [];
  private dashGhosts: DashGhost[] = [];
  private activeDashes = new Map<string, ActiveDashState>();

  public reset(): void {
    this.floatingNumbers = [];
    this.burstWaves = [];
    this.slashFx = [];
    this.sparkParticles = [];
    this.beamFx = [];
    this.trailParticles = [];
    this.dashGhosts = [];
    this.activeDashes.clear();
  }

  public renderGroundZones(
    ctx: CanvasRenderingContext2D,
    zones: ZoneNetState[],
    nowMs: number
  ): void {
    for (const zone of zones) {
      const renderer = ZONE_VISUAL_RENDERERS[zone.kind];
      if (renderer) {
        renderer(ctx, zone, nowMs);
      } else {
        renderFallbackZone(ctx, zone);
      }
    }
  }

  public renderTetherLines(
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

    const pulse = 0.75 + 0.25 * Math.sin(nowMs * 0.01);

    for (const player of playerMap.values()) {
      if (player.dead || !player.tetherTargetId) continue;
      const target = playerMap.get(player.tetherTargetId);
      if (!target || target.dead) continue;

      const dx = target.x - player.x;
      const dy = target.y - player.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1) continue;

      const nx = -dy / dist;
      const ny = dx / dist;

      ctx.save();

      // Soft outer emerald glow ribbon
      ctx.strokeStyle = 'rgba(0, 255, 136, 0.28)';
      ctx.lineWidth = 6 * pulse;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(player.x, player.y);
      ctx.lineTo(target.x, target.y);
      ctx.stroke();

      // Undulating sine-wave biotic helix strand
      const steps = Math.max(10, Math.min(28, Math.floor(dist / 14)));
      ctx.strokeStyle = '#6ee7b7';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (let s = 0; s <= steps; s++) {
        const frac = s / steps;
        const envelope = Math.sin(frac * Math.PI);
        const wave = Math.sin(frac * dist * 0.07 - nowMs * 0.01) * 7 * envelope;
        const px = player.x + dx * frac + nx * wave;
        const py = player.y + dy * frac + ny * wave;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();

      // Crisp inner core strand
      ctx.strokeStyle = 'rgba(236, 253, 245, 0.85)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(player.x, player.y);
      ctx.lineTo(target.x, target.y);
      ctx.stroke();

      // 3 flowing diamond motes traveling from Healer -> Ally
      ctx.fillStyle = '#00ff88';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      for (let m = 0; m < 3; m++) {
        const t = ((nowMs * 0.0014 + m / 3) % 1);
        const bx = player.x + dx * t;
        const by = player.y + dy * t;
        drawDiamond(ctx, bx, by, 4.5);
        ctx.fill();
        ctx.stroke();
      }

      // Subtle anchor diamond ring on tethered ally
      ctx.strokeStyle = 'rgba(0, 255, 136, 0.7)';
      ctx.lineWidth = 1.6;
      drawDiamond(ctx, target.x, target.y, target.radius + 9);
      ctx.stroke();

      ctx.restore();
    }
  }

  public pushEvents(events: WorldEvent[]): void {
    for (const ev of events) {
      const batch = eventToFxSpecs(ev);
      for (const num of batch.floatingNumbers) {
        this.floatingNumbers.push(num);
      }
      for (const bw of batch.burstWaves) {
        this.pushBurstWave(bw);
      }
      for (const sf of batch.slashFx) {
        this.pushSlashFx(sf);
      }
      for (const sp of batch.sparks) {
        this.pushSpark(sp);
      }
      for (const b of batch.beams) {
        this.beamFx.push(b);
      }
      for (const d of batch.dashTriggers) {
        this.activeDashes.set(d.playerId, {
          remaining: d.remaining,
          spawnAccum: d.spawnAccum,
        });
      }
    }
  }

  private pushBurstWave(fx: BurstWaveFx): void {
    if (this.burstWaves.length >= MAX_BURST_WAVES) {
      this.burstWaves.shift();
    }
    this.burstWaves.push(fx);
  }

  private pushSlashFx(fx: SlashFx): void {
    if (this.slashFx.length >= MAX_SLASH_FX) {
      this.slashFx.shift();
    }
    this.slashFx.push(fx);
  }

  private pushSpark(p: SparkParticle): void {
    if (this.sparkParticles.length >= MAX_SPARK_PARTICLES) {
      this.sparkParticles.shift();
    }
    this.sparkParticles.push(p);
  }

  public renderOverlayFx(ctx: CanvasRenderingContext2D, dt: number): void {
    // 1. Beams / Cones / Fissures
    this.renderBeams(ctx, dt);

    // 2. Shaped Burst Waves
    this.renderBurstWaves(ctx, dt);

    // 3. Directional Slashes / Cross-Cleaves / Muzzle Flares
    this.renderSlashFx(ctx, dt);

    // 4. Spark & Mote Particles
    this.renderSparkParticles(ctx, dt);

    // 5. Floating Numbers
    this.renderFloatingNumbers(ctx, dt);
  }

  private renderBeams(ctx: CanvasRenderingContext2D, dt: number): void {
    for (let i = this.beamFx.length - 1; i >= 0; i--) {
      const fx = this.beamFx[i];
      fx.ttl -= dt;
      if (fx.ttl <= 0) {
        this.beamFx.splice(i, 1);
        continue;
      }

      const alpha = clamp01(fx.ttl / fx.maxTtl);
      const progress = 1 - alpha;
      ctx.save();
      ctx.globalAlpha = alpha;

      if (fx.kind === 'CHAIN_LIGHTNING') {
        const dx = fx.x2 - fx.x1;
        const dy = fx.y2 - fx.y1;
        const dist = Math.hypot(dx, dy);
        const nx = dist > 1e-4 ? -dy / dist : 0;
        const ny = dist > 1e-4 ? dx / dist : 0;

        // Deterministic jitter seeded per frame slice for electric crackle
        const p1x = fx.x1 + dx * 0.28 + nx * (Math.random() - 0.5) * 20;
        const p1y = fx.y1 + dy * 0.28 + ny * (Math.random() - 0.5) * 20;
        const p2x = fx.x1 + dx * 0.54 + nx * (Math.random() - 0.5) * 22;
        const p2y = fx.y1 + dy * 0.54 + ny * (Math.random() - 0.5) * 22;
        const p3x = fx.x1 + dx * 0.78 + nx * (Math.random() - 0.5) * 18;
        const p3y = fx.y1 + dy * 0.78 + ny * (Math.random() - 0.5) * 18;

        // Outer electric glow stroke
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(fx.x1, fx.y1);
        ctx.lineTo(p1x, p1y);
        ctx.lineTo(p2x, p2y);
        ctx.lineTo(p3x, p3y);
        ctx.lineTo(fx.x2, fx.y2);
        ctx.stroke();

        // Crisp sky-blue bolt + forked side branch
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.6;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(p2x, p2y);
        ctx.lineTo(p2x + nx * 16 + dx * 0.08, p2y + ny * 16 + dy * 0.08);
        ctx.stroke();

        // Bright white core
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(fx.x1, fx.y1);
        ctx.lineTo(p1x, p1y);
        ctx.lineTo(p2x, p2y);
        ctx.lineTo(p3x, p3y);
        ctx.lineTo(fx.x2, fx.y2);
        ctx.stroke();
      } else if (fx.kind === 'OVERHEAL_BEAM') {
        const dx = fx.x2 - fx.x1;
        const dy = fx.y2 - fx.y1;
        const dist = Math.hypot(dx, dy) || 1;
        const angle = Math.atan2(dy, dx);
        const nx = -dy / dist;
        const ny = dx / dist;

        // Outer emerald laser aura
        ctx.strokeStyle = 'rgba(0, 255, 136, 0.38)';
        ctx.lineWidth = 8 * alpha;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(fx.x1, fx.y1);
        ctx.lineTo(fx.x2, fx.y2);
        ctx.stroke();

        // Helical golden retribution wave
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 2;
        ctx.beginPath();
        const segs = 14;
        for (let s = 0; s <= segs; s++) {
          const t = s / segs;
          const wave = Math.sin(t * Math.PI * 4 - progress * 14) * 5 * alpha;
          const px = fx.x1 + dx * t + nx * wave;
          const py = fx.y1 + dy * t + ny * wave;
          if (s === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();

        // Crisp white-emerald core
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(fx.x1, fx.y1);
        ctx.lineTo(fx.x2, fx.y2);
        ctx.stroke();

        // 2 directional chevrons racing from ally to target enemy
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 2.2;
        for (let c = 0; c < 2; c++) {
          const t = (progress * 1.4 + c * 0.45) % 1;
          const cx = fx.x1 + dx * t;
          const cy = fx.y1 + dy * t;
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(angle);
          ctx.beginPath();
          ctx.moveTo(-6, -5);
          ctx.lineTo(3, 0);
          ctx.lineTo(-6, 5);
          ctx.stroke();
          ctx.restore();
        }
      } else if (fx.kind === 'SEISMIC_CLEAVE') {
        const radius = fx.radius ?? 290;
        const baseAngle = Math.atan2(fx.dirY ?? 0, fx.dirX ?? 1);
        const halfAngle = (fx.angleRad ?? (Math.PI * 2) / 5) / 2;
        const reach = radius * (0.45 + 0.55 * progress);

        // Tank electric cyan-blue cone wash (clearly allied, never amber/orange danger)
        ctx.fillStyle = 'rgba(0, 168, 255, 0.16)';
        ctx.beginPath();
        ctx.moveTo(fx.x1, fx.y1);
        ctx.arc(fx.x1, fx.y1, reach, baseAngle - halfAngle, baseAngle + halfAngle);
        ctx.closePath();
        ctx.fill();

        // Outer electric-blue shockwave crescent
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(fx.x1, fx.y1, reach, baseAngle - halfAngle, baseAngle + halfAngle);
        ctx.stroke();

        // 3 jagged kinetic shock-fissure cracks radiating through the cone
        for (let f = -1; f <= 1; f++) {
          const crackAngle = baseAngle + f * halfAngle * 0.58;
          ctx.strokeStyle = f === 0 ? '#e0f2fe' : '#00a8ff';
          ctx.lineWidth = f === 0 ? 3 : 2.2;
          ctx.beginPath();
          ctx.moveTo(fx.x1, fx.y1);
          const steps = 5;
          for (let s = 1; s <= steps; s++) {
            const frac = s / steps;
            const r = reach * frac;
            const jag = Math.sin(fx.seed + f * 7 + s * 2.9) * 14 * (1 - frac * 0.4);
            const perpA = crackAngle + Math.PI / 2;
            const px = fx.x1 + Math.cos(crackAngle) * r + Math.cos(perpA) * jag;
            const py = fx.y1 + Math.sin(crackAngle) * r + Math.sin(perpA) * jag;
            ctx.lineTo(px, py);
          }
          ctx.stroke();
        }
      }

      ctx.restore();
    }
  }

  private renderBurstWaves(ctx: CanvasRenderingContext2D, dt: number): void {
    for (let i = this.burstWaves.length - 1; i >= 0; i--) {
      const fx = this.burstWaves[i];
      fx.ttl -= dt;
      if (fx.ttl <= 0) {
        this.burstWaves.splice(i, 1);
        continue;
      }

      const alpha = clamp01(fx.ttl / fx.maxTtl);
      const progress = 1 - alpha;
      const r = fx.startRadius + (fx.maxRadius - fx.startRadius) * progress;

      ctx.save();
      ctx.globalAlpha = alpha;

      if (fx.kind === 'SPIKED_THORNS') {
        const spikes = 12;
        ctx.strokeStyle = fx.color;
        ctx.fillStyle = 'rgba(0, 168, 255, 0.14)';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        for (let s = 0; s < spikes * 2; s++) {
          const a = fx.seed + (s * Math.PI) / spikes;
          const sr = s % 2 === 0 ? r * 1.08 : r * 0.72;
          const px = fx.x + Math.cos(a) * sr;
          const py = fx.y + Math.sin(a) * sr;
          if (s === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Sharp inner thorn rays
        ctx.strokeStyle = fx.accentColor;
        ctx.lineWidth = 1.6;
        for (let s = 0; s < spikes; s++) {
          const a = fx.seed + (s * Math.PI * 2) / spikes;
          ctx.beginPath();
          ctx.moveTo(fx.x + Math.cos(a) * r * 0.45, fx.y + Math.sin(a) * r * 0.45);
          ctx.lineTo(fx.x + Math.cos(a) * r * 1.08, fx.y + Math.sin(a) * r * 1.08);
          ctx.stroke();
        }
      } else if (fx.kind === 'EXPLOSIVE_STAR' || fx.kind === 'ENEMY_BURST') {
        const points = 10;
        ctx.fillStyle =
          fx.kind === 'EXPLOSIVE_STAR'
            ? 'rgba(56, 189, 248, 0.16)'
            : 'rgba(255, 87, 34, 0.22)';
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        for (let p = 0; p < points * 2; p++) {
          const a = fx.seed + (p * Math.PI) / points;
          const pr = p % 2 === 0 ? r : r * 0.68;
          const px = fx.x + Math.cos(a) * pr;
          const py = fx.y + Math.sin(a) * pr;
          if (p === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Bright blast core flash
        if (progress < 0.5) {
          ctx.fillStyle = fx.accentColor;
          ctx.globalAlpha = alpha * (1 - progress * 2);
          drawDiamond(ctx, fx.x, fx.y, r * 0.45);
          ctx.fill();
        }
      } else if (fx.kind === 'CRUSH_SLAM') {
        // Heavy crush shockwave octagon + radiating ground cracks
        ctx.fillStyle = 'rgba(255, 30, 45, 0.22)';
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        for (let p = 0; p < 8; p++) {
          const a = fx.seed + (p * Math.PI) / 4;
          const px = fx.x + Math.cos(a) * r;
          const py = fx.y + Math.sin(a) * r;
          if (p === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // 6 jagged crush fissure cracks
        ctx.strokeStyle = fx.accentColor;
        ctx.lineWidth = 2.2;
        for (let c = 0; c < 6; c++) {
          const baseA = fx.seed + (c * Math.PI) / 3;
          const perpA = baseA + Math.PI / 2;
          const midJag = Math.sin(fx.seed + c * 5) * 10;
          ctx.beginPath();
          ctx.moveTo(fx.x, fx.y);
          ctx.lineTo(
            fx.x + Math.cos(baseA) * r * 0.5 + Math.cos(perpA) * midJag,
            fx.y + Math.sin(baseA) * r * 0.5 + Math.sin(perpA) * midJag
          );
          ctx.lineTo(fx.x + Math.cos(baseA) * r * 0.92, fx.y + Math.sin(baseA) * r * 0.92);
          ctx.stroke();
        }
      } else if (fx.kind === 'VOID_RIPPLE') {
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.arc(fx.x, fx.y, r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = fx.accentColor;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(fx.x, fx.y, r * 0.78, 0, Math.PI * 2);
        ctx.stroke();
      } else if (fx.kind === 'SHATTER_DEATH') {
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 2.4;
        for (let p = 0; p < 6; p++) {
          const a = fx.seed + (p * Math.PI) / 3;
          const dist = r * 0.85;
          const sx = fx.x + Math.cos(a) * dist;
          const sy = fx.y + Math.sin(a) * dist;
          ctx.beginPath();
          ctx.moveTo(sx - Math.cos(a) * 6, sy - Math.sin(a) * 6);
          ctx.lineTo(sx + Math.cos(a) * 6, sy + Math.sin(a) * 6);
          ctx.stroke();
        }
      }

      ctx.restore();
    }
  }

  private renderSlashFx(ctx: CanvasRenderingContext2D, dt: number): void {
    for (let i = this.slashFx.length - 1; i >= 0; i--) {
      const fx = this.slashFx[i];
      fx.ttl -= dt;
      if (fx.ttl <= 0) {
        this.slashFx.splice(i, 1);
        continue;
      }

      const alpha = clamp01(fx.ttl / fx.maxTtl);
      const progress = 1 - alpha;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(fx.x, fx.y);
      ctx.rotate(fx.angle);

      if (fx.kind === 'MUZZLE_CHEVRON') {
        const s = fx.size * (0.8 + 0.4 * progress);
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 2.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-s * 0.4, -s * 0.55);
        ctx.lineTo(s * 0.55, 0);
        ctx.lineTo(-s * 0.4, s * 0.55);
        ctx.stroke();

        ctx.strokeStyle = '#fff1f2';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(s * 0.8, 0);
        ctx.stroke();
      } else if (fx.kind === 'HEAL_SPARKLE') {
        const s = fx.size * (0.75 + 0.45 * progress);
        ctx.strokeStyle = fx.color;
        drawPlusIcon(ctx, 0, 0, s * 0.7, 2.4);
        ctx.strokeStyle = '#ffffff';
        drawPlusIcon(ctx, 0, 0, s * 0.4, 1.4);
      } else if (fx.kind === 'DASH_RIFT') {
        const s = fx.size * (0.7 + 0.6 * progress);
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 2.4;
        drawDiamond(ctx, 0, 0, s);
        ctx.stroke();
        ctx.strokeStyle = '#ff2a55';
        ctx.lineWidth = 1.8;
        drawDiamond(ctx, 0, 0, s * 0.55);
        ctx.stroke();
      } else if (fx.kind === 'EXECUTE_X') {
        const s = fx.size * (0.85 + 0.3 * progress);
        // Twin tapered crimson-gold X slash blades
        for (const diag of [Math.PI / 4, -Math.PI / 4]) {
          ctx.save();
          ctx.rotate(diag);
          ctx.fillStyle = fx.color;
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(-s, 0);
          ctx.quadraticCurveTo(0, -4.5, s, 0);
          ctx.quadraticCurveTo(0, 4.5, -s, 0);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
        ctx.fillStyle = '#ffffff';
        drawDiamond(ctx, 0, 0, 6 * alpha);
        ctx.fill();
      } else if (fx.kind === 'HIT_TICK') {
        const s = fx.size * (0.6 + 0.5 * progress);
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-s, -s * 0.35);
        ctx.lineTo(s, s * 0.35);
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  private renderSparkParticles(ctx: CanvasRenderingContext2D, dt: number): void {
    for (let i = this.sparkParticles.length - 1; i >= 0; i--) {
      const p = this.sparkParticles[i];
      p.ttl -= dt;
      if (p.ttl <= 0) {
        this.sparkParticles.splice(i, 1);
        continue;
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.max(0, 1 - 4.5 * dt);
      p.vy *= Math.max(0, 1 - 4.5 * dt);

      const alpha = clamp01(p.ttl / p.maxTtl);
      ctx.save();
      ctx.globalAlpha = alpha;

      if (p.shape === 'PLUS') {
        ctx.strokeStyle = p.color;
        ctx.lineCap = 'round';
        drawPlusIcon(ctx, p.x, p.y, p.size, 1.8);
      } else if (p.shape === 'DIAMOND') {
        ctx.fillStyle = p.color;
        drawDiamond(ctx, p.x, p.y, p.size * (0.5 + 0.5 * alpha));
        ctx.fill();
      } else {
        const angle = Math.atan2(p.vy, p.vx);
        const len = p.size * (0.7 + 0.8 * alpha);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x - Math.cos(angle) * len, p.y - Math.sin(angle) * len);
        ctx.lineTo(p.x + Math.cos(angle) * len, p.y + Math.sin(angle) * len);
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  private renderFloatingNumbers(ctx: CanvasRenderingContext2D, dt: number): void {
    for (let i = this.floatingNumbers.length - 1; i >= 0; i--) {
      const num = this.floatingNumbers[i];
      num.ttl -= dt;
      if (num.ttl <= 0) {
        this.floatingNumbers.splice(i, 1);
        continue;
      }

      num.y += num.vy * dt;
      const alpha = clamp01(num.ttl / num.maxTtl);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `bold ${num.fontSize}px Inter, sans-serif`;
      ctx.textAlign = 'center';

      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 3;
      ctx.strokeText(num.text, num.x, num.y);

      ctx.fillStyle = num.color;
      ctx.fillText(num.text, num.x, num.y);
      ctx.restore();
    }
  }

  public renderXpOrbs(
    ctx: CanvasRenderingContext2D,
    xpOrbs: XpOrbNetState[],
    selfId: string | null,
    nowMs: number
  ): void {
    const pulse = 0.88 + 0.12 * Math.sin(nowMs * 0.008);
    const spin = nowMs * 0.0022;

    for (const orb of xpOrbs) {
      const isOwnCorpseOrb =
        Boolean(orb.droppedByPlayerId) && orb.droppedByPlayerId === selfId;
      const isForeignLocked =
        Boolean(orb.droppedByPlayerId) && orb.droppedByPlayerId !== selfId;

      const color = isOwnCorpseOrb
        ? '#fbbf24'
        : isForeignLocked
          ? '#94a3b8'
          : '#38bdf8';

      ctx.save();
      ctx.globalAlpha = isForeignLocked ? 0.42 : 0.95;
      ctx.translate(orb.x, orb.y);

      const r = (isOwnCorpseOrb ? orb.radius * 1.35 : orb.radius * 1.1) * pulse;

      if (isOwnCorpseOrb) {
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, r + 6, spin, spin + Math.PI * 1.5);
        ctx.stroke();
      }

      ctx.rotate(spin);
      ctx.fillStyle = color;
      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = 1.2;
      drawDiamond(ctx, 0, 0, r);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      drawDiamond(ctx, 0, 0, r * 0.42);
      ctx.fill();
      ctx.restore();
    }
  }

  public renderAggroLines(
    ctx: CanvasRenderingContext2D,
    enemies: EnemyNetState[],
    players: PlayerNetState[],
    self: PlayerNetState | null
  ): void {
    const playerMap = new Map<string, PlayerNetState>();
    for (const p of players) {
      playerMap.set(p.id, p);
    }
    if (self) {
      playerMap.set(self.id, self);
    }

    for (const enemy of enemies) {
      if (!enemy.targetPlayerId) continue;
      const target = playerMap.get(enemy.targetPlayerId);
      if (!target || target.dead) continue;

      const isTaunted =
        enemy.tauntedUntil > 0 ||
        enemy.effects.some((eff) => eff.type === 'TAUNT');
      const isElite =
        enemy.tier === 'MEDIUM' || enemy.tier === 'LARGE' || enemy.tier === 'BOSS';

      ctx.save();
      ctx.strokeStyle = isTaunted
        ? 'rgba(0, 168, 255, 0.72)'
        : isElite
          ? 'rgba(244, 63, 94, 0.45)'
          : 'rgba(255, 90, 54, 0.22)';
      ctx.lineWidth = isTaunted ? 2.5 : isElite ? 1.8 : 1.1;
      ctx.setLineDash(isTaunted ? [6, 4] : [4, 6]);
      ctx.beginPath();
      ctx.moveTo(enemy.x, enemy.y);
      ctx.lineTo(target.x, target.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  public updateAndRenderPlayerTrails(
    ctx: CanvasRenderingContext2D,
    players: PlayerNetState[],
    self: PlayerNetState | null,
    dt: number
  ): void {
    const playerMap = new Map<string, PlayerNetState>();
    for (const p of players) {
      playerMap.set(p.id, p);
    }
    if (self) {
      playerMap.set(self.id, self);
    }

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

        if (this.dashGhosts.length >= MAX_DASH_GHOSTS) {
          this.dashGhosts.shift();
        }
        this.dashGhosts.push({
          x: player.x,
          y: player.y,
          radius: player.radius,
          angle,
          color: '#ff2a55',
          ttl: 0.24,
          maxTtl: 0.24,
        });
      }
    }

    // Render DD Dash Ghosts behind players
    for (let i = this.dashGhosts.length - 1; i >= 0; i--) {
      const g = this.dashGhosts[i];
      g.ttl -= dt;
      if (g.ttl <= 0) {
        this.dashGhosts.splice(i, 1);
        continue;
      }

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

      // Forward phase chevron on ghost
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

    ctx.save();
    for (let i = this.trailParticles.length - 1; i >= 0; i--) {
      const p = this.trailParticles[i];
      p.ttl -= dt;
      if (p.ttl <= 0) {
        this.trailParticles.splice(i, 1);
        continue;
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;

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

  public renderMicroEventWorldFx(
    ctx: CanvasRenderingContext2D,
    microEvent: MicroEventNetState | null | undefined,
    players: PlayerNetState[],
    self: PlayerNetState | null,
    nowMs: number
  ): void {
    if (!microEvent || microEvent.phase !== 'ACTIVE') return;

    const pulse = 0.85 + 0.15 * Math.sin(nowMs * 0.008);
    const rot = nowMs * 0.0014;

    if (microEvent.kind === 'OVERCHARGE_SHRINE') {
      const r = Math.max(24, microEvent.radius);
      const maxR = Math.max(r, microEvent.maxRadius ?? r);
      const isHolding = (microEvent.playersInside ?? 0) > 0;
      const progress = clamp01(microEvent.progress);

      ctx.save();

      // Faint outer reference ring showing original size as the neon circle shrinks
      if (maxR > r + 4) {
        ctx.strokeStyle = 'rgba(0, 255, 136, 0.22)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([10, 10]);
        ctx.beginPath();
        ctx.arc(microEvent.x, microEvent.y, maxR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Beneficial neon emerald-cyan floor aura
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

      // Shrinking neon perimeter ring
      ctx.strokeStyle = isHolding ? '#00ff88' : '#4ade80';
      ctx.shadowColor = '#00ff88';
      ctx.shadowBlur = isHolding ? 18 : 10;
      ctx.lineWidth = isHolding ? 4 : 3;
      ctx.beginPath();
      ctx.arc(microEvent.x, microEvent.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Rotating segmented outer charge arcs
      ctx.strokeStyle = '#67e8f9';
      ctx.lineWidth = 2.4;
      for (let i = 0; i < 4; i++) {
        const a = rot + (i * Math.PI) / 2;
        ctx.beginPath();
        ctx.arc(microEvent.x, microEvent.y, r + 8, a, a + 0.52);
        ctx.stroke();
      }

      // 4 inward chevrons signaling "STAND INSIDE"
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

      // Charge progress ring around central shrine crystal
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

      // Central floating neon shrine obelisk crystal
      ctx.fillStyle = '#064e3b';
      ctx.strokeStyle = '#00ff88';
      ctx.lineWidth = 2.5;
      drawDiamond(ctx, microEvent.x, microEvent.y, 19 * pulse);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isHolding ? '#fef08a' : '#a7f3d0';
      drawDiamond(ctx, microEvent.x, microEvent.y, 9 * pulse);
      ctx.fill();

      // Energy tether beams to every alive player holding inside the shrinking ring
      const allPlayers = self ? [...players, self] : players;
      const seen = new Set<string>();
      for (const p of allPlayers) {
        if (p.dead || seen.has(p.id)) continue;
        seen.add(p.id);
        const dist = Math.hypot(p.x - microEvent.x, p.y - microEvent.y);
        if (dist <= r) {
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

      // World-space shrine status label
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

      // Spinning frenzy rim ticks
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

    // RIFT_RUNNER: pulsing golden-cyan radar ring around the fleeing crystal goblin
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

  public renderMicroEventOffscreenPointer(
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

    // Only draw offscreen compass when the event center is outside the visible viewport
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
    // Pulsing directional chevron
    ctx.translate(px, py);
    ctx.rotate(angle);
    ctx.fillStyle = meta.color;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.shadowColor = meta.color;
    ctx.shadowBlur = 14 * pulse;
    ctx.beginPath();
    ctx.moveTo(16, 0);
    ctx.lineTo(-10, -11);
    ctx.lineTo(-5, 0);
    ctx.lineTo(-10, 11);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Crisp floating distance + event title tag inset slightly toward screen center
    const labelX = Math.max(
      90,
      Math.min(viewW - 90, px - cos * 38)
    );
    const labelY = Math.max(
      76,
      Math.min(viewH - 34, py - sin * 34)
    );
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
}
