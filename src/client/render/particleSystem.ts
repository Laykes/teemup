import { clamp01, drawDiamond, drawPlusIcon } from './drawPrimitives.js';
import type {
  BeamFx,
  BurstWaveFx,
  FloatingNumber,
  FxBatch,
  SlashFx,
  SparkParticle,
} from './eventFx.js';
import {
  isCircleInViewport,
  isSegmentInViewport,
  swapRemoveAt,
  type ViewportBounds,
} from './viewport.js';

const MAX_SPARK_PARTICLES = 180;
const MAX_BURST_WAVES = 70;
const MAX_SLASH_FX = 90;
const MAX_FLOATING_NUMBERS = 120;
const MAX_BEAM_FX = 60;

export class FxParticleSystem {
  private floatingNumbers: FloatingNumber[] = [];
  private burstWaves: BurstWaveFx[] = [];
  private slashFx: SlashFx[] = [];
  private sparkParticles: SparkParticle[] = [];
  private beamFx: BeamFx[] = [];

  private burstWaveCursor = 0;
  private slashCursor = 0;
  private sparkCursor = 0;
  private floatingCursor = 0;
  private beamCursor = 0;

  public reset(): void {
    this.floatingNumbers.length = 0;
    this.burstWaves.length = 0;
    this.slashFx.length = 0;
    this.sparkParticles.length = 0;
    this.beamFx.length = 0;
    this.burstWaveCursor = 0;
    this.slashCursor = 0;
    this.sparkCursor = 0;
    this.floatingCursor = 0;
    this.beamCursor = 0;
  }

  public pushBatch(batch: FxBatch): void {
    for (let i = 0; i < batch.floatingNumbers.length; i++) {
      this.pushCapped(
        this.floatingNumbers,
        batch.floatingNumbers[i],
        MAX_FLOATING_NUMBERS,
        'floatingCursor'
      );
    }
    for (let i = 0; i < batch.burstWaves.length; i++) {
      this.pushCapped(
        this.burstWaves,
        batch.burstWaves[i],
        MAX_BURST_WAVES,
        'burstWaveCursor'
      );
    }
    for (let i = 0; i < batch.slashFx.length; i++) {
      this.pushCapped(this.slashFx, batch.slashFx[i], MAX_SLASH_FX, 'slashCursor');
    }
    for (let i = 0; i < batch.sparks.length; i++) {
      this.pushCapped(
        this.sparkParticles,
        batch.sparks[i],
        MAX_SPARK_PARTICLES,
        'sparkCursor'
      );
    }
    for (let i = 0; i < batch.beams.length; i++) {
      this.pushCapped(this.beamFx, batch.beams[i], MAX_BEAM_FX, 'beamCursor');
    }
  }

  private pushCapped<T>(
    arr: T[],
    item: T,
    max: number,
    cursorKey:
      | 'burstWaveCursor'
      | 'slashCursor'
      | 'sparkCursor'
      | 'floatingCursor'
      | 'beamCursor'
  ): void {
    if (arr.length < max) {
      arr.push(item);
      return;
    }
    const idx = this[cursorKey] % max;
    arr[idx] = item;
    this[cursorKey] = (idx + 1) % max;
  }

  public renderOverlayFx(
    ctx: CanvasRenderingContext2D,
    dt: number,
    viewport?: ViewportBounds
  ): void {
    this.renderBeams(ctx, dt, viewport);
    this.renderBurstWaves(ctx, dt, viewport);
    this.renderSlashFx(ctx, dt, viewport);
    this.renderSparkParticles(ctx, dt, viewport);
    this.renderFloatingNumbers(ctx, dt, viewport);
  }

  private renderBeams(
    ctx: CanvasRenderingContext2D,
    dt: number,
    viewport?: ViewportBounds
  ): void {
    for (let i = this.beamFx.length - 1; i >= 0; i--) {
      const fx = this.beamFx[i];
      fx.ttl -= dt;
      if (fx.ttl <= 0) {
        swapRemoveAt(this.beamFx, i);
        continue;
      }

      const visible =
        fx.kind === 'SEISMIC_CLEAVE'
          ? isCircleInViewport(fx.x1, fx.y1, (fx.radius ?? 290) + 24, viewport)
          : isSegmentInViewport(fx.x1, fx.y1, fx.x2, fx.y2, viewport, 28);
      if (!visible) continue;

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

        const p1x = fx.x1 + dx * 0.28 + nx * (Math.random() - 0.5) * 20;
        const p1y = fx.y1 + dy * 0.28 + ny * (Math.random() - 0.5) * 20;
        const p2x = fx.x1 + dx * 0.54 + nx * (Math.random() - 0.5) * 22;
        const p2y = fx.y1 + dy * 0.54 + ny * (Math.random() - 0.5) * 22;
        const p3x = fx.x1 + dx * 0.78 + nx * (Math.random() - 0.5) * 18;
        const p3y = fx.y1 + dy * 0.78 + ny * (Math.random() - 0.5) * 18;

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

        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.6;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(p2x, p2y);
        ctx.lineTo(p2x + nx * 16 + dx * 0.08, p2y + ny * 16 + dy * 0.08);
        ctx.stroke();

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

        ctx.strokeStyle = 'rgba(0, 255, 136, 0.38)';
        ctx.lineWidth = 8 * alpha;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(fx.x1, fx.y1);
        ctx.lineTo(fx.x2, fx.y2);
        ctx.stroke();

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

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(fx.x1, fx.y1);
        ctx.lineTo(fx.x2, fx.y2);
        ctx.stroke();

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

        ctx.fillStyle = 'rgba(0, 168, 255, 0.16)';
        ctx.beginPath();
        ctx.moveTo(fx.x1, fx.y1);
        ctx.arc(fx.x1, fx.y1, reach, baseAngle - halfAngle, baseAngle + halfAngle);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(fx.x1, fx.y1, reach, baseAngle - halfAngle, baseAngle + halfAngle);
        ctx.stroke();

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

  private renderBurstWaves(
    ctx: CanvasRenderingContext2D,
    dt: number,
    viewport?: ViewportBounds
  ): void {
    for (let i = this.burstWaves.length - 1; i >= 0; i--) {
      const fx = this.burstWaves[i];
      fx.ttl -= dt;
      if (fx.ttl <= 0) {
        swapRemoveAt(this.burstWaves, i);
        continue;
      }

      const alpha = clamp01(fx.ttl / fx.maxTtl);
      const progress = 1 - alpha;
      const r = fx.startRadius + (fx.maxRadius - fx.startRadius) * progress;

      if (!isCircleInViewport(fx.x, fx.y, r + 16, viewport)) continue;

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

        if (progress < 0.5) {
          ctx.fillStyle = fx.accentColor;
          ctx.globalAlpha = alpha * (1 - progress * 2);
          drawDiamond(ctx, fx.x, fx.y, r * 0.45);
          ctx.fill();
        }
      } else if (fx.kind === 'CRUSH_SLAM') {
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

  private renderSlashFx(
    ctx: CanvasRenderingContext2D,
    dt: number,
    viewport?: ViewportBounds
  ): void {
    for (let i = this.slashFx.length - 1; i >= 0; i--) {
      const fx = this.slashFx[i];
      fx.ttl -= dt;
      if (fx.ttl <= 0) {
        swapRemoveAt(this.slashFx, i);
        continue;
      }

      if (!isCircleInViewport(fx.x, fx.y, fx.size * 1.5 + 8, viewport)) continue;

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

  private renderSparkParticles(
    ctx: CanvasRenderingContext2D,
    dt: number,
    viewport?: ViewportBounds
  ): void {
    const damping = Math.max(0, 1 - 4.5 * dt);
    for (let i = this.sparkParticles.length - 1; i >= 0; i--) {
      const p = this.sparkParticles[i];
      p.ttl -= dt;
      if (p.ttl <= 0) {
        swapRemoveAt(this.sparkParticles, i);
        continue;
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= damping;
      p.vy *= damping;

      if (!isCircleInViewport(p.x, p.y, p.size * 2 + 4, viewport)) continue;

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

  private renderFloatingNumbers(
    ctx: CanvasRenderingContext2D,
    dt: number,
    viewport?: ViewportBounds
  ): void {
    for (let i = this.floatingNumbers.length - 1; i >= 0; i--) {
      const num = this.floatingNumbers[i];
      num.ttl -= dt;
      if (num.ttl <= 0) {
        swapRemoveAt(this.floatingNumbers, i);
        continue;
      }

      num.y += num.vy * dt;
      if (!isCircleInViewport(num.x, num.y, 80, viewport)) continue;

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
}
