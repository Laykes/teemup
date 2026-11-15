import type {
  EnemyNetState,
  PerkFxKind,
  PlayerNetState,
  ProjectileKind,
  WorldEvent,
  XpOrbNetState,
  ZoneKind,
  ZoneNetState,
  ZoneVariant,
} from '../../shared/types.js';

interface FloatingNumber {
  x: number;
  y: number;
  text: string;
  color: string;
  fontSize: number;
  vy: number;
  ttl: number;
  maxTtl: number;
}

type BurstKind =
  | 'SPIKED_THORNS'
  | 'EXPLOSIVE_STAR'
  | 'CRUSH_SLAM'
  | 'VOID_RIPPLE'
  | 'SHATTER_DEATH'
  | 'ENEMY_BURST';

interface BurstWaveFx {
  kind: BurstKind;
  x: number;
  y: number;
  startRadius: number;
  maxRadius: number;
  color: string;
  accentColor: string;
  seed: number;
  ttl: number;
  maxTtl: number;
}

type SlashKind =
  | 'MUZZLE_CHEVRON'
  | 'HEAL_SPARKLE'
  | 'DASH_RIFT'
  | 'EXECUTE_X'
  | 'HIT_TICK';

interface SlashFx {
  kind: SlashKind;
  x: number;
  y: number;
  angle: number;
  size: number;
  color: string;
  ttl: number;
  maxTtl: number;
}

type SparkShape = 'SHARD' | 'PLUS' | 'DIAMOND';

interface SparkParticle {
  shape: SparkShape;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  ttl: number;
  maxTtl: number;
}

interface BeamFx {
  kind: PerkFxKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  ttl: number;
  maxTtl: number;
  radius?: number;
  dirX?: number;
  dirY?: number;
  angleRad?: number;
  seed: number;
}

interface TrailParticle {
  shape: 'CIRCLE' | 'DIAMOND' | 'STAR';
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  ttl: number;
  maxTtl: number;
}

interface DashGhost {
  x: number;
  y: number;
  radius: number;
  angle: number;
  color: string;
  ttl: number;
  maxTtl: number;
}

interface ActiveDashState {
  remaining: number;
  spawnAccum: number;
}

const MAX_SPARK_PARTICLES = 180;
const MAX_BURST_WAVES = 70;
const MAX_SLASH_FX = 90;
const MAX_DASH_GHOSTS = 60;
const MAX_TRAIL_PARTICLES = 250;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function zoneProgress(zone: ZoneNetState): number {
  return clamp01(1 - zone.remaining / Math.max(0.001, zone.duration));
}

function drawPlusIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  lineWidth = 2
): void {
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(x - size, y);
  ctx.lineTo(x + size, y);
  ctx.moveTo(x, y - size);
  ctx.lineTo(x, y + size);
  ctx.stroke();
}

function drawUpChevron(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  lineWidth = 2
): void {
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(x - size, y + size * 0.45);
  ctx.lineTo(x, y - size * 0.55);
  ctx.lineTo(x + size, y + size * 0.45);
  ctx.stroke();
}

function drawDiamond(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number
): void {
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.lineTo(x + radius, y);
  ctx.lineTo(x, y + radius);
  ctx.lineTo(x - radius, y);
  ctx.closePath();
}

export class FxRenderer {
  private floatingNumbers: FloatingNumber[] = [];
  private burstWaves: BurstWaveFx[] = [];
  private slashFx: SlashFx[] = [];
  private sparkParticles: SparkParticle[] = [];
  private beamFx: BeamFx[] = [];
  private trailParticles: TrailParticle[] = [];
  private dashGhosts: DashGhost[] = [];
  private activeDashes = new Map<string, ActiveDashState>();

  public renderGroundZones(
    ctx: CanvasRenderingContext2D,
    zones: ZoneNetState[],
    nowMs: number
  ): void {
    for (const zone of zones) {
      switch (zone.kind) {
        case 'DD_SHADOW_MINE':
          this.renderShadowMineZone(ctx, zone, nowMs);
          break;
        case 'TANK_SHOCKWAVE':
          this.renderTankShockwaveZone(ctx, zone);
          break;
        case 'TANK_TAUNT_NOVA':
          this.renderTankTauntNovaZone(ctx, zone);
          break;
        case 'HEAL_OVERCHARGE_NOVA':
          this.renderHealOverchargeNovaZone(ctx, zone);
          break;
        case 'HOT_ZONE':
          this.renderHotZone(ctx, zone, nowMs);
          break;
        case 'GRAVITY_ZONE':
          this.renderGravityZone(ctx, zone, nowMs);
          break;
        case 'HAZARD_ZONE':
          this.renderHazardZone(ctx, zone, nowMs);
          break;
        default: {
          ctx.save();
          ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
          break;
        }
      }
    }
  }

  private renderShadowMineZone(
    ctx: CanvasRenderingContext2D,
    zone: ZoneNetState,
    nowMs: number
  ): void {
    const progress = zoneProgress(zone);
    const armFlash = progress > 0.7 ? 0.5 + 0.5 * Math.sin(nowMs * 0.035) : 0;

    ctx.save();
    // Subtle outer blast footprint with inward corner brackets (clearly a friendly mine, not an enemy red floor)
    ctx.fillStyle = `rgba(255, 42, 85, ${0.05 + 0.04 * armFlash})`;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 42, 85, 0.34)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 8]);
    ctx.stroke();
    ctx.setLineDash([]);

    // 4 inward blast ticks on boundary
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

    // Converging trigger indicator
    if (progress > 0.45) {
      const shrinkR = zone.radius * (1 - (progress - 0.45) / 0.55);
      ctx.strokeStyle = `rgba(232, 121, 249, ${0.25 + 0.4 * armFlash})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(zone.x, zone.y, Math.max(18, shrinkR), 0, Math.PI * 2);
      ctx.stroke();
    }

    // Spinning 4-blade cybernetic mine core at center
    ctx.translate(zone.x, zone.y);

    // Fuse countdown arc around center core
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

    // Glowing reactor eye
    ctx.fillStyle = armFlash > 0.5 ? '#ffffff' : '#e879f9';
    ctx.beginPath();
    ctx.arc(0, 0, 4.5 + armFlash * 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private renderTankShockwaveZone(
    ctx: CanvasRenderingContext2D,
    zone: ZoneNetState
  ): void {
    const progress = zoneProgress(zone);
    const fade = 1 - progress * 0.75;
    const baseAngle = Math.atan2(zone.dirY ?? 0, zone.dirX ?? 1);
    const halfAngle = (zone.angleRad ?? (Math.PI * 2) / 3) / 2;

    ctx.save();
    ctx.globalAlpha = fade;

    // Subtle cone area guide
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

    // Cone edge rails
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

    // 3 sweeping crescent shockwave arcs surging outward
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

    // Radial kinetic force streaks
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

  private renderTankTauntNovaZone(
    ctx: CanvasRenderingContext2D,
    zone: ZoneNetState
  ): void {
    const progress = zoneProgress(zone);
    const fade = 1 - progress * 0.65;

    ctx.save();
    ctx.globalAlpha = fade;

    // Outer magnetic pull boundary
    ctx.fillStyle = 'rgba(0, 168, 255, 0.08)';
    ctx.strokeStyle = 'rgba(0, 168, 255, 0.5)';
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 8]);
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);

    // Inward-rushing magnetic pull chevrons (showing pull direction -> Tank)
    const pullRadius = zone.radius * (1 - progress * 0.82);
    const secondRingR = zone.radius * Math.max(0.15, 0.65 - progress * 0.55);

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const cos = Math.cos(a);
      const sin = Math.sin(a);

      // Subtle magnetic pull line
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.38)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(zone.x + cos * zone.radius * 0.92, zone.y + sin * zone.radius * 0.92);
      ctx.lineTo(zone.x + cos * 38, zone.y + sin * 38);
      ctx.stroke();

      // Inward-pointing chevron rushing toward tank center
      this.drawInwardRadialChevron(ctx, zone.x, zone.y, a, pullRadius, 9, '#bae6fd');
      if (secondRingR > 35) {
        this.drawInwardRadialChevron(ctx, zone.x, zone.y, a + Math.PI / 8, secondRingR, 7, '#00a8ff');
      }
    }

    // Hexagonal Taunt Shield pulse around tank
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

  private drawInwardRadialChevron(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    angle: number,
    radius: number,
    size: number,
    color: string
  ): void {
    const px = cx + Math.cos(angle) * radius;
    const py = cy + Math.sin(angle) * radius;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angle + Math.PI); // point inward toward center
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-size * 0.7, -size * 0.8);
    ctx.lineTo(size * 0.5, 0);
    ctx.lineTo(-size * 0.7, size * 0.8);
    ctx.stroke();
    ctx.restore();
  }

  private renderHealOverchargeNovaZone(
    ctx: CanvasRenderingContext2D,
    zone: ZoneNetState
  ): void {
    const progress = zoneProgress(zone);
    const fade = 1 - progress * 0.7;

    ctx.save();
    ctx.globalAlpha = fade;

    // Harmonic expanding emerald biotic wave rings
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

    // Alternating '+' healing crosses and '^' haste chevrons drifting upward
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

  private renderHotZone(
    ctx: CanvasRenderingContext2D,
    zone: ZoneNetState,
    nowMs: number
  ): void {
    const pulse = 0.9 + 0.1 * Math.sin(nowMs * 0.005);
    const rot = nowMs * 0.0008;
    const expireFade = zone.remaining < 0.6 ? clamp01(zone.remaining / 0.6) : 1;

    ctx.save();
    ctx.globalAlpha = expireFade;

    // Soft radial gradient (translucent center so hazards stay readable)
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

    // Rotating octagonal sanctuary rune border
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

    // 4 glowing '+' corner nodes orbiting perimeter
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

    // Inner dashed sanctuary ring
    ctx.strokeStyle = 'rgba(110, 231, 183, 0.45)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([8, 10]);
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius * 0.58 * pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Stylized medical cross emblem in center
    ctx.strokeStyle = '#00ff88';
    ctx.lineCap = 'round';
    drawPlusIcon(ctx, zone.x, zone.y, 10 * pulse, 3);

    // 3 gently rising healing '+' motes inside zone
    for (let i = 0; i < 3; i++) {
      const phase = ((nowMs * 0.0009 + i / 3) % 1);
      const a = i * ((Math.PI * 2) / 3) + nowMs * 0.0005;
      const mx = zone.x + Math.cos(a) * zone.radius * 0.42;
      const my = zone.y + Math.sin(a) * zone.radius * 0.42 - phase * 18;
      ctx.globalAlpha = expireFade * Math.sin(phase * Math.PI) * 0.85;
      ctx.strokeStyle = '#6ee7b7';
      drawPlusIcon(ctx, mx, my, 4.5, 1.8);
    }

    ctx.restore();
  }

  private renderGravityZone(
    ctx: CanvasRenderingContext2D,
    zone: ZoneNetState,
    nowMs: number
  ): void {
    const rot = nowMs * 0.0032;
    const expireFade = zone.remaining < 0.6 ? clamp01(zone.remaining / 0.6) : 1;

    ctx.save();
    ctx.globalAlpha = expireFade;

    // Gravitational dark-violet core gradient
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

    // Orbiting electric-cyan & violet boundary arcs
    for (let i = 0; i < 4; i++) {
      const a = rot * 0.6 + (i * Math.PI) / 2;
      ctx.strokeStyle = i % 2 === 0 ? '#00a8ff' : '#a855f7';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(zone.x, zone.y, zone.radius, a, a + 0.95);
      ctx.stroke();
    }

    // 4 curved logarithmic spiral vortex arms spiraling inward
    const armSteps = 10;
    for (let arm = 0; arm < 4; arm++) {
      const baseA = rot + (arm * Math.PI) / 2;
      ctx.strokeStyle = arm % 2 === 0 ? 'rgba(56, 189, 248, 0.65)' : 'rgba(168, 85, 247, 0.65)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let s = 0; s <= armSteps; s++) {
        const frac = s / armSteps; // 0 = outer, 1 = core
        const r = zone.radius * (0.92 * (1 - frac) + 0.08);
        const theta = baseA + frac * 1.9;
        const px = zone.x + Math.cos(theta) * r;
        const py = zone.y + Math.sin(theta) * r;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // 2 inward-contracting gravitational pull rings
    for (let k = 0; k < 2; k++) {
      const phase = 1 - ((nowMs * 0.0011 + k * 0.5) % 1);
      ctx.strokeStyle = `rgba(192, 132, 252, ${0.55 * (1 - Math.abs(phase - 0.5) * 1.5)})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(zone.x, zone.y, Math.max(10, zone.radius * phase), 0, Math.PI * 2);
      ctx.stroke();
    }

    // Singularity core
    ctx.fillStyle = '#09051a';
    ctx.strokeStyle = '#c084fc';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  private renderHazardZone(
    ctx: CanvasRenderingContext2D,
    zone: ZoneNetState,
    nowMs: number
  ): void {
    const progress = zoneProgress(zone);
    const variant: ZoneVariant = zone.variant ?? 'ENEMY_HAZARD';

    if (variant === 'BOSS_VOID_PULSE') {
      this.renderBossVoidPulseTelegraph(ctx, zone, progress, nowMs);
    } else if (variant === 'BOSS_HEAVY_CRUSH') {
      this.renderBossHeavyCrushTelegraph(ctx, zone, progress, nowMs);
    } else if (variant === 'ENEMY_CLEAVE') {
      this.renderEnemyCleaveTelegraph(ctx, zone, progress, nowMs);
    } else {
      this.renderGenericEnemyHazardTelegraph(ctx, zone, progress, nowMs);
    }
  }

  private renderBossVoidPulseTelegraph(
    ctx: CanvasRenderingContext2D,
    zone: ZoneNetState,
    progress: number,
    nowMs: number
  ): void {
    const urgentFlash = progress > 0.75 ? 0.5 + 0.5 * Math.sin(nowMs * 0.035) : 0;

    ctx.save();
    // Subtle translucent perimeter warning band (does not obscure combat inside crater)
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

    // Outer hazard ring with rotating caution ticks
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
      ctx.moveTo(zone.x + cos * (zone.radius - 14), zone.y + sin * (zone.radius - 14));
      ctx.lineTo(zone.x + cos * (zone.radius + 4), zone.y + sin * (zone.radius + 4));
      ctx.stroke();
    }

    // 8 radial void spokes indicating arena-wide pulse
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.25)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(zone.x + Math.cos(a) * 80, zone.y + Math.sin(a) * 80);
      ctx.lineTo(zone.x + Math.cos(a) * zone.radius, zone.y + Math.sin(a) * zone.radius);
      ctx.stroke();
    }

    // Expanding timing wave front approaching crater rim
    const waveR = Math.max(20, zone.radius * progress);
    ctx.strokeStyle = urgentFlash > 0.5 ? '#fde047' : '#ff2a55';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, waveR, 0, Math.PI * 2);
    ctx.stroke();

    // Center warning callout
    ctx.font = '900 12px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fda4af';
    ctx.fillText('⚠ VOID PULSE ⚠', zone.x, zone.y - 84);
    ctx.restore();
  }

  private renderBossHeavyCrushTelegraph(
    ctx: CanvasRenderingContext2D,
    zone: ZoneNetState,
    progress: number,
    nowMs: number
  ): void {
    const urgent = progress > 0.72 ? 0.5 + 0.5 * Math.sin(nowMs * 0.04) : 0;
    const rot = nowMs * 0.0022;

    ctx.save();
    ctx.fillStyle = `rgba(239, 68, 68, ${0.14 + 0.1 * urgent})`;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.fill();

    // 4 heavy rotating lock-on corner brackets
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 3.5;
    for (let i = 0; i < 4; i++) {
      const a = rot + (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(zone.x, zone.y, zone.radius, a - 0.35, a + 0.35);
      ctx.stroke();
    }

    // Inner crosshairs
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

    // Timing fill ring expanding to edge
    ctx.fillStyle = 'rgba(239, 68, 68, 0.24)';
    ctx.strokeStyle = urgent > 0.5 ? '#fde047' : '#ef4444';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius * progress, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Shrinking target reticle diamond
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
  }

  private renderEnemyCleaveTelegraph(
    ctx: CanvasRenderingContext2D,
    zone: ZoneNetState,
    progress: number,
    nowMs: number
  ): void {
    const rot = nowMs * 0.0015;
    const spikes = 16;

    ctx.save();
    ctx.fillStyle = 'rgba(249, 115, 22, 0.14)';
    ctx.strokeStyle = '#fb923c';
    ctx.lineWidth = 2.2;

    // Jagged sawtooth cleave perimeter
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

    // Expanding timing wave
    ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius * progress, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  private renderGenericEnemyHazardTelegraph(
    ctx: CanvasRenderingContext2D,
    zone: ZoneNetState,
    progress: number,
    nowMs: number
  ): void {
    const pulse = 0.8 + 0.2 * Math.sin(nowMs * 0.02);

    ctx.save();
    ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
    ctx.fill();

    // Octagonal dashed warning boundary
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

    // 4 inward warning chevrons on perimeter
    for (let i = 0; i < 4; i++) {
      this.drawInwardRadialChevron(
        ctx,
        zone.x,
        zone.y,
        (i * Math.PI) / 2,
        zone.radius - 4,
        6,
        '#fca5a5'
      );
    }

    // Timing progress fill
    ctx.fillStyle = 'rgba(239, 68, 68, 0.24)';
    ctx.strokeStyle = `rgba(252, 165, 165, ${pulse})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, zone.radius * progress, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Center warning '!'
    ctx.fillStyle = '#fca5a5';
    ctx.font = '900 13px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('!', zone.x, zone.y + 4);
    ctx.restore();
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
      if (ev.type === 'damage') {
        const text = `-${Math.round(ev.amount)}`;
        const color = ev.absorbed > 0 ? '#00a8ff' : '#ff2a55';
        this.floatingNumbers.push({
          x: ev.x + (Math.random() * 20 - 10),
          y: ev.y - 10,
          text,
          color,
          fontSize: ev.isProc ? 12 : 14,
          vy: -35,
          ttl: 0.75,
          maxTtl: 0.75,
        });

        this.pushSlashFx({
          kind: 'HIT_TICK',
          x: ev.x + (Math.random() * 10 - 5),
          y: ev.y + (Math.random() * 10 - 5),
          angle: Math.random() * Math.PI,
          size: ev.isProc ? 8 : 11,
          color,
          ttl: 0.2,
          maxTtl: 0.2,
        });
      } else if (ev.type === 'heal') {
        if (ev.effectiveHeal > 0) {
          this.floatingNumbers.push({
            x: ev.x + (Math.random() * 20 - 10),
            y: ev.y - 10,
            text: `+${Math.round(ev.effectiveHeal)}`,
            color: '#00ff88',
            fontSize: 14,
            vy: -35,
            ttl: 0.8,
            maxTtl: 0.8,
          });

          this.pushSpark({
            shape: 'PLUS',
            x: ev.x + (Math.random() * 18 - 9),
            y: ev.y - 6,
            vx: (Math.random() - 0.5) * 18,
            vy: -34 - Math.random() * 18,
            size: 5,
            color: '#00ff88',
            ttl: 0.45,
            maxTtl: 0.45,
          });
        }
      } else if (ev.type === 'death') {
        this.pushBurstWave({
          kind: 'SHATTER_DEATH',
          x: ev.x,
          y: ev.y,
          startRadius: 8,
          maxRadius: 52,
          color: '#ff2a55',
          accentColor: '#fda4af',
          seed: Math.random() * Math.PI * 2,
          ttl: 0.42,
          maxTtl: 0.42,
        });
        this.spawnRadialSparks(ev.x, ev.y, 7, 130, '#ff2a55', 'DIAMOND', 5);
      } else if (ev.type === 'ability_cast') {
        const angle = Math.atan2(ev.aimY, ev.aimX);
        if (ev.role === 'DD' && ev.slot === 1) {
          this.pushSlashFx({
            kind: 'MUZZLE_CHEVRON',
            x: ev.x + ev.aimX * 22,
            y: ev.y + ev.aimY * 22,
            angle,
            size: 13,
            color: '#ff2a55',
            ttl: 0.14,
            maxTtl: 0.14,
          });
        } else if (ev.role === 'DD' && ev.slot === 2) {
          this.pushSlashFx({
            kind: 'DASH_RIFT',
            x: ev.x,
            y: ev.y,
            angle,
            size: 28,
            color: '#e879f9',
            ttl: 0.28,
            maxTtl: 0.28,
          });
          this.activeDashes.set(ev.playerId, { remaining: 0.24, spawnAccum: 0 });
        } else if (ev.role === 'HEAL' && ev.slot === 1) {
          this.pushSlashFx({
            kind: 'HEAL_SPARKLE',
            x: ev.x + ev.aimX * 22,
            y: ev.y + ev.aimY * 22,
            angle,
            size: 11,
            color: '#00ff88',
            ttl: 0.18,
            maxTtl: 0.18,
          });
        }
      } else if (ev.type === 'projectile_destroy') {
        this.spawnProjectileImpactSparks(ev.x, ev.y, ev.kind);
      } else if (ev.type === 'zone_detonate') {
        this.handleZoneDetonateEvent(ev.kind, ev.variant, ev.x, ev.y, ev.radius);
      } else if (ev.type === 'perk_fx') {
        this.handlePerkFxEvent(ev);
      }
    }
  }

  private spawnProjectileImpactSparks(
    x: number,
    y: number,
    kind?: ProjectileKind
  ): void {
    if (kind === 'HEAL_BOLT') {
      this.spawnRadialSparks(x, y, 4, 75, '#00ff88', 'PLUS', 4.2);
    } else {
      this.spawnRadialSparks(x, y, 4, 110, '#fb7185', 'SHARD', 5);
    }
  }

  private handleZoneDetonateEvent(
    kind: ZoneKind,
    variant: ZoneVariant | undefined,
    x: number,
    y: number,
    radius: number
  ): void {
    if (kind === 'DD_SHADOW_MINE') {
      this.pushBurstWave({
        kind: 'EXPLOSIVE_STAR',
        x,
        y,
        startRadius: 12,
        maxRadius: radius,
        color: '#ff2a55',
        accentColor: '#e879f9',
        seed: Math.random() * Math.PI * 2,
        ttl: 0.36,
        maxTtl: 0.36,
      });
      this.spawnRadialSparks(x, y, 10, 240, '#e879f9', 'SHARD', 7);
    } else if (variant === 'BOSS_HEAVY_CRUSH') {
      this.pushBurstWave({
        kind: 'CRUSH_SLAM',
        x,
        y,
        startRadius: 18,
        maxRadius: radius,
        color: '#ef4444',
        accentColor: '#f59e0b',
        seed: Math.random() * Math.PI * 2,
        ttl: 0.45,
        maxTtl: 0.45,
      });
      this.spawnRadialSparks(x, y, 12, 260, '#fbbf24', 'SHARD', 8);
    } else if (variant === 'BOSS_VOID_PULSE') {
      this.pushBurstWave({
        kind: 'VOID_RIPPLE',
        x,
        y,
        startRadius: radius * 0.25,
        maxRadius: radius,
        color: '#f43f5e',
        accentColor: '#a855f7',
        seed: Math.random() * Math.PI * 2,
        ttl: 0.52,
        maxTtl: 0.52,
      });
    } else {
      this.pushBurstWave({
        kind: 'ENEMY_BURST',
        x,
        y,
        startRadius: 10,
        maxRadius: radius,
        color: '#fb923c',
        accentColor: '#ef4444',
        seed: Math.random() * Math.PI * 2,
        ttl: 0.32,
        maxTtl: 0.32,
      });
      this.spawnRadialSparks(x, y, 6, 170, '#fb923c', 'SHARD', 6);
    }
  }

  private handlePerkFxEvent(
    ev: Extract<WorldEvent, { type: 'perk_fx' }>
  ): void {
    if (ev.fxKind === 'AOE_SPLASH') {
      this.pushBurstWave({
        kind: 'EXPLOSIVE_STAR',
        x: ev.x,
        y: ev.y,
        startRadius: 10,
        maxRadius: ev.radius ?? 95,
        color: '#ff2a55',
        accentColor: '#fb923c',
        seed: Math.random() * Math.PI * 2,
        ttl: 0.28,
        maxTtl: 0.28,
      });
      this.spawnRadialSparks(ev.x, ev.y, 7, 190, '#fb923c', 'SHARD', 6);
    } else if (ev.fxKind === 'THORNS_NOVA') {
      this.pushBurstWave({
        kind: 'SPIKED_THORNS',
        x: ev.x,
        y: ev.y,
        startRadius: 16,
        maxRadius: ev.radius ?? 190,
        color: '#00a8ff',
        accentColor: '#e0f2fe',
        seed: Math.random() * Math.PI * 2,
        ttl: 0.38,
        maxTtl: 0.38,
      });
      this.spawnRadialSparks(ev.x, ev.y, 8, 220, '#bae6fd', 'DIAMOND', 5);
    } else if (ev.fxKind === 'EXECUTE_CRIT') {
      this.pushSlashFx({
        kind: 'EXECUTE_X',
        x: ev.x,
        y: ev.y,
        angle: Math.random() * 0.4 - 0.2,
        size: 26,
        color: '#ff2a55',
        ttl: 0.3,
        maxTtl: 0.3,
      });
      this.floatingNumbers.push({
        x: ev.x + (Math.random() * 16 - 8),
        y: ev.y - 22,
        text: 'CRIT!',
        color: '#fde047',
        fontSize: 16,
        vy: -48,
        ttl: 0.85,
        maxTtl: 0.85,
      });
      this.spawnRadialSparks(ev.x, ev.y, 5, 160, '#fde047', 'SHARD', 5);
    } else if (ev.fxKind === 'CHAIN_LIGHTNING') {
      const tx = ev.targetX ?? ev.x;
      const ty = ev.targetY ?? ev.y;
      this.beamFx.push({
        kind: 'CHAIN_LIGHTNING',
        x1: ev.x,
        y1: ev.y,
        x2: tx,
        y2: ty,
        color: '#38bdf8',
        ttl: 0.24,
        maxTtl: 0.24,
        seed: Math.random() * 100,
      });
      this.spawnRadialSparks(tx, ty, 3, 120, '#bae6fd', 'SHARD', 4);
    } else if (ev.fxKind === 'OVERHEAL_BEAM') {
      const tx = ev.targetX ?? ev.x;
      const ty = ev.targetY ?? ev.y;
      this.beamFx.push({
        kind: 'OVERHEAL_BEAM',
        x1: ev.x,
        y1: ev.y,
        x2: tx,
        y2: ty,
        color: '#00ff88',
        ttl: 0.3,
        maxTtl: 0.3,
        seed: Math.random() * 100,
      });
      this.pushSlashFx({
        kind: 'HEAL_SPARKLE',
        x: tx,
        y: ty,
        angle: 0,
        size: 18,
        color: '#fde047',
        ttl: 0.26,
        maxTtl: 0.26,
      });
    } else if (ev.fxKind === 'SEISMIC_CLEAVE') {
      this.beamFx.push({
        kind: 'SEISMIC_CLEAVE',
        x1: ev.x,
        y1: ev.y,
        x2: ev.x,
        y2: ev.y,
        color: '#f59e0b',
        ttl: 0.36,
        maxTtl: 0.36,
        radius: ev.radius ?? 290,
        dirX: ev.dirX ?? 1,
        dirY: ev.dirY ?? 0,
        angleRad: ev.angleRad ?? (Math.PI * 2) / 5,
        seed: Math.random() * 100,
      });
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

  private spawnRadialSparks(
    x: number,
    y: number,
    count: number,
    speed: number,
    color: string,
    shape: SparkShape,
    size: number
  ): void {
    const base = Math.random() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const a = base + (i * Math.PI * 2) / count + (Math.random() - 0.5) * 0.35;
      const spd = speed * (0.65 + Math.random() * 0.55);
      this.pushSpark({
        shape,
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size,
        color,
        ttl: 0.24 + Math.random() * 0.12,
        maxTtl: 0.36,
      });
    }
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

        // Warm amber cone wash
        ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
        ctx.beginPath();
        ctx.moveTo(fx.x1, fx.y1);
        ctx.arc(fx.x1, fx.y1, reach, baseAngle - halfAngle, baseAngle + halfAngle);
        ctx.closePath();
        ctx.fill();

        // Outer amber shockwave crescent
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(fx.x1, fx.y1, reach, baseAngle - halfAngle, baseAngle + halfAngle);
        ctx.stroke();

        // 3 jagged tectonic earth-fissure cracks radiating through the cone
        for (let f = -1; f <= 1; f++) {
          const crackAngle = baseAngle + f * halfAngle * 0.58;
          ctx.strokeStyle = f === 0 ? '#fef08a' : '#f59e0b';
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
            ? 'rgba(255, 42, 85, 0.18)'
            : 'rgba(249, 115, 22, 0.18)';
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
        ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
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
      const trail = player.equippedTrail;
      if (!trail || trail === 'none') continue;

      const speed = Math.hypot(player.vx, player.vy);
      if (speed <= 15) continue;

      if (this.trailParticles.length < MAX_TRAIL_PARTICLES) {
        if (trail === 'ember_sparks') {
          const ttl = 0.35;
          const radius = 3.2 + Math.random() * 1.8;
          const color = Math.random() < 0.5 ? '#f97316' : '#fbbf24';
          const driftAngle = Math.random() * Math.PI * 2;
          const driftSpeed = 8 + Math.random() * 14;
          this.trailParticles.push({
            shape: 'DIAMOND',
            x: player.x + (Math.random() - 0.5) * 6,
            y: player.y + (Math.random() - 0.5) * 6,
            vx: Math.cos(driftAngle) * driftSpeed,
            vy: Math.sin(driftAngle) * driftSpeed,
            radius,
            color,
            ttl,
            maxTtl: ttl,
          });
        } else if (trail === 'neon_ribbon') {
          const ttl = 0.3;
          const radius = 4.5;
          const roleColor =
            player.role === 'DD'
              ? '#ff2a55'
              : player.role === 'HEAL'
                ? '#00ff88'
                : '#00a8ff';
          this.trailParticles.push({
            shape: 'CIRCLE',
            x: player.x,
            y: player.y,
            vx: 0,
            vy: 0,
            radius,
            color: roleColor,
            ttl,
            maxTtl: ttl,
          });
        } else if (trail === 'cosmic_dust') {
          const ttl = 0.45;
          const radius = 2.6 + Math.random() * 2.0;
          const rand = Math.random();
          const color = rand < 0.33 ? '#c084fc' : rand < 0.66 ? '#38bdf8' : '#fde047';
          const driftAngle = Math.random() * Math.PI * 2;
          const driftSpeed = 4 + Math.random() * 8;
          this.trailParticles.push({
            shape: 'STAR',
            x: player.x + (Math.random() - 0.5) * 8,
            y: player.y + (Math.random() - 0.5) * 8,
            vx: Math.cos(driftAngle) * driftSpeed,
            vy: Math.sin(driftAngle) * driftSpeed,
            radius,
            color,
            ttl,
            maxTtl: ttl,
          });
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
}
