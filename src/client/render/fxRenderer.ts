import type {
  EnemyNetState,
  PerkFxKind,
  PlayerNetState,
  WorldEvent,
  XpOrbNetState,
  ZoneNetState,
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

interface ImpactRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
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
}

interface TrailParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  ttl: number;
  maxTtl: number;
}

export class FxRenderer {
  private floatingNumbers: FloatingNumber[] = [];
  private impactRings: ImpactRing[] = [];
  private beamFx: BeamFx[] = [];
  private trailParticles: TrailParticle[] = [];

  public renderGroundZones(
    ctx: CanvasRenderingContext2D,
    zones: ZoneNetState[],
    nowMs: number
  ): void {
    for (const zone of zones) {
      if (zone.kind === 'DD_SHADOW_MINE') {
        const progress = Math.max(
          0,
          Math.min(1, 1 - zone.remaining / Math.max(0.001, zone.duration))
        );

        ctx.save();
        ctx.fillStyle = 'rgba(255, 42, 85, 0.12)';
        ctx.beginPath();
        ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(255, 42, 85, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 6]);
        ctx.stroke();

        ctx.strokeStyle = '#ff2a55';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(zone.x, zone.y, zone.radius * progress, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (zone.kind === 'TANK_SHOCKWAVE') {
        const baseAngle = Math.atan2(zone.dirY ?? 0, zone.dirX ?? 1);
        const halfAngle = (zone.angleRad ?? (Math.PI * 2) / 3) / 2;

        ctx.save();
        ctx.fillStyle = 'rgba(0, 168, 255, 0.22)';
        ctx.strokeStyle = '#00a8ff';
        ctx.lineWidth = 2;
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
        ctx.stroke();
        ctx.restore();
      } else if (zone.kind === 'TANK_TAUNT_NOVA') {
        ctx.save();
        ctx.fillStyle = 'rgba(0, 168, 255, 0.14)';
        ctx.strokeStyle = '#00a8ff';
        ctx.lineWidth = 2.5;
        ctx.shadowColor = '#00a8ff';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      } else if (zone.kind === 'HEAL_OVERCHARGE_NOVA') {
        ctx.save();
        ctx.fillStyle = 'rgba(0, 255, 136, 0.14)';
        ctx.strokeStyle = '#00ff88';
        ctx.lineWidth = 2.5;
        ctx.shadowColor = '#00ff88';
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      } else if (zone.kind === 'HOT_ZONE') {
        const pulse = 0.85 + 0.15 * Math.sin(nowMs * 0.006);
        ctx.save();
        ctx.fillStyle = 'rgba(0, 255, 136, 0.16)';
        ctx.strokeStyle = '#00ff88';
        ctx.lineWidth = 2;
        ctx.shadowColor = '#00ff88';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = 'rgba(0, 255, 136, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(zone.x, zone.y, zone.radius * 0.6 * pulse, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = '#00ff88';
        ctx.lineWidth = 2;
        const crossSize = 8;
        ctx.beginPath();
        ctx.moveTo(zone.x - crossSize, zone.y);
        ctx.lineTo(zone.x + crossSize, zone.y);
        ctx.moveTo(zone.x, zone.y - crossSize);
        ctx.lineTo(zone.x, zone.y + crossSize);
        ctx.stroke();
        ctx.restore();
      } else if (zone.kind === 'GRAVITY_ZONE') {
        const rot = (nowMs * 0.003) % (Math.PI * 2);
        ctx.save();
        ctx.fillStyle = 'rgba(59, 130, 246, 0.18)';
        ctx.strokeStyle = '#00a8ff';
        ctx.lineWidth = 2.5;
        ctx.shadowColor = '#8b5cf6';
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.setLineDash([8, 8]);
        ctx.lineDashOffset = -rot * 20;
        ctx.strokeStyle = '#8b5cf6';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(zone.x, zone.y, zone.radius * 0.7, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(0, 168, 255, 0.6)';
        ctx.beginPath();
        ctx.arc(zone.x, zone.y, zone.radius * 0.38, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (zone.kind === 'HAZARD_ZONE') {
        const progress = Math.max(
          0,
          Math.min(1, 1 - zone.remaining / Math.max(0.001, zone.duration))
        );

        ctx.save();
        ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
        ctx.beginPath();
        ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.arc(zone.x, zone.y, zone.radius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(255, 100, 100, 0.9)';
        ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(zone.x, zone.y, zone.radius * progress, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      } else {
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

    const pulse = 0.7 + 0.3 * Math.sin(nowMs * 0.012);

    for (const player of playerMap.values()) {
      if (player.dead || !player.tetherTargetId) continue;
      const target = playerMap.get(player.tetherTargetId);
      if (!target || target.dead) continue;

      ctx.save();
      ctx.strokeStyle = 'rgba(0, 255, 136, 0.35)';
      ctx.lineWidth = 5 * pulse;
      ctx.shadowColor = '#00ff88';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.moveTo(player.x, player.y);
      ctx.lineTo(target.x, target.y);
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(player.x, player.y);
      ctx.lineTo(target.x, target.y);
      ctx.stroke();

      const t = (nowMs * 0.0015) % 1;
      const beadX = player.x + (target.x - player.x) * t;
      const beadY = player.y + (target.y - player.y) * t;
      ctx.fillStyle = '#00ff88';
      ctx.shadowColor = '#00ff88';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(beadX, beadY, 4, 0, Math.PI * 2);
      ctx.fill();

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

        this.impactRings.push({
          x: ev.x,
          y: ev.y,
          radius: 4,
          maxRadius: 22,
          color,
          ttl: 0.25,
          maxTtl: 0.25,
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

          this.impactRings.push({
            x: ev.x,
            y: ev.y,
            radius: 6,
            maxRadius: 26,
            color: '#00ff88',
            ttl: 0.3,
            maxTtl: 0.3,
          });
        }
      } else if (ev.type === 'death') {
        this.impactRings.push({
          x: ev.x,
          y: ev.y,
          radius: 10,
          maxRadius: 55,
          color: '#ff2a55',
          ttl: 0.45,
          maxTtl: 0.45,
        });
      } else if (ev.type === 'ability_cast') {
        this.impactRings.push({
          x: ev.x,
          y: ev.y,
          radius: 8,
          maxRadius: 34,
          color: 'rgba(255, 255, 255, 0.7)',
          ttl: 0.22,
          maxTtl: 0.22,
        });
      } else if (ev.type === 'projectile_destroy') {
        this.impactRings.push({
          x: ev.x,
          y: ev.y,
          radius: 3,
          maxRadius: 14,
          color: 'rgba(255, 255, 255, 0.5)',
          ttl: 0.15,
          maxTtl: 0.15,
        });
      } else if (ev.type === 'perk_fx') {
        if (ev.fxKind === 'AOE_SPLASH') {
          this.impactRings.push({
            x: ev.x,
            y: ev.y,
            radius: 10,
            maxRadius: ev.radius ?? 95,
            color: '#ff2a55',
            ttl: 0.28,
            maxTtl: 0.28,
          });
        } else if (ev.fxKind === 'THORNS_NOVA') {
          this.impactRings.push({
            x: ev.x,
            y: ev.y,
            radius: 14,
            maxRadius: ev.radius ?? 190,
            color: '#00a8ff',
            ttl: 0.35,
            maxTtl: 0.35,
          });
        } else if (ev.fxKind === 'EXECUTE_CRIT') {
          this.impactRings.push({
            x: ev.x,
            y: ev.y,
            radius: 8,
            maxRadius: 42,
            color: '#ff2a55',
            ttl: 0.3,
            maxTtl: 0.3,
          });
          this.floatingNumbers.push({
            x: ev.x + (Math.random() * 16 - 8),
            y: ev.y - 18,
            text: 'KRIT!',
            color: '#ff2a55',
            fontSize: 16,
            vy: -45,
            ttl: 0.8,
            maxTtl: 0.8,
          });
          this.beamFx.push({
            kind: 'EXECUTE_CRIT',
            x1: ev.x - 14,
            y1: ev.y - 14,
            x2: ev.x + 14,
            y2: ev.y + 14,
            color: '#ff2a55',
            ttl: 0.25,
            maxTtl: 0.25,
          });
        } else if (ev.fxKind === 'CHAIN_LIGHTNING') {
          this.beamFx.push({
            kind: 'CHAIN_LIGHTNING',
            x1: ev.x,
            y1: ev.y,
            x2: ev.targetX ?? ev.x,
            y2: ev.targetY ?? ev.y,
            color: '#38bdf8',
            ttl: 0.22,
            maxTtl: 0.22,
          });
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
            ttl: 0.28,
            maxTtl: 0.28,
          });
          this.impactRings.push({
            x: tx,
            y: ty,
            radius: 6,
            maxRadius: 30,
            color: '#00ff88',
            ttl: 0.28,
            maxTtl: 0.28,
          });
        } else if (ev.fxKind === 'SEISMIC_CLEAVE') {
          this.beamFx.push({
            kind: 'SEISMIC_CLEAVE',
            x1: ev.x,
            y1: ev.y,
            x2: ev.x,
            y2: ev.y,
            color: '#f59e0b',
            ttl: 0.32,
            maxTtl: 0.32,
            radius: ev.radius ?? 290,
            dirX: ev.dirX ?? 1,
            dirY: ev.dirY ?? 0,
            angleRad: ev.angleRad ?? (Math.PI * 2 / 5),
          });
        }
      }
    }
  }

  public renderOverlayFx(ctx: CanvasRenderingContext2D, dt: number): void {
    // 1. Beams / Cones
    for (let i = this.beamFx.length - 1; i >= 0; i--) {
      const fx = this.beamFx[i];
      fx.ttl -= dt;
      if (fx.ttl <= 0) {
        this.beamFx.splice(i, 1);
        continue;
      }

      const alpha = Math.max(0, fx.ttl / fx.maxTtl);
      ctx.save();
      ctx.globalAlpha = alpha;

      if (fx.kind === 'CHAIN_LIGHTNING') {
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 2.5;
        ctx.shadowColor = fx.color;
        ctx.shadowBlur = 10;

        const dx = fx.x2 - fx.x1;
        const dy = fx.y2 - fx.y1;
        const dist = Math.hypot(dx, dy);
        const nx = dist > 1e-4 ? -dy / dist : 0;
        const ny = dist > 1e-4 ? dx / dist : 0;

        ctx.beginPath();
        ctx.moveTo(fx.x1, fx.y1);
        const j1 = (Math.random() - 0.5) * 18;
        const j2 = (Math.random() - 0.5) * 18;
        const j3 = (Math.random() - 0.5) * 18;
        ctx.lineTo(fx.x1 + dx * 0.25 + nx * j1, fx.y1 + dy * 0.25 + ny * j1);
        ctx.lineTo(fx.x1 + dx * 0.5 + nx * j2, fx.y1 + dy * 0.5 + ny * j2);
        ctx.lineTo(fx.x1 + dx * 0.75 + nx * j3, fx.y1 + dy * 0.75 + ny * j3);
        ctx.lineTo(fx.x2, fx.y2);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else if (fx.kind === 'OVERHEAL_BEAM') {
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 6 * alpha;
        ctx.shadowColor = fx.color;
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.moveTo(fx.x1, fx.y1);
        ctx.lineTo(fx.x2, fx.y2);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(fx.x1, fx.y1);
        ctx.lineTo(fx.x2, fx.y2);
        ctx.stroke();
      } else if (fx.kind === 'EXECUTE_CRIT') {
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 3;
        ctx.shadowColor = fx.color;
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.moveTo(fx.x1, fx.y1);
        ctx.lineTo(fx.x2, fx.y2);
        ctx.moveTo(fx.x1, fx.y2);
        ctx.lineTo(fx.x2, fx.y1);
        ctx.stroke();
      } else if (fx.kind === 'SEISMIC_CLEAVE') {
        const radius = fx.radius ?? 290;
        const baseAngle = Math.atan2(fx.dirY ?? 0, fx.dirX ?? 1);
        const halfAngle = (fx.angleRad ?? (Math.PI * 2) / 5) / 2;

        ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 2.5;
        ctx.shadowColor = '#f59e0b';
        ctx.shadowBlur = 10;

        ctx.beginPath();
        ctx.moveTo(fx.x1, fx.y1);
        ctx.arc(
          fx.x1,
          fx.y1,
          radius * (1 - (fx.ttl / fx.maxTtl) * 0.3),
          baseAngle - halfAngle,
          baseAngle + halfAngle
        );
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      ctx.restore();
    }

    // 2. Impact Rings
    for (let i = this.impactRings.length - 1; i >= 0; i--) {
      const ring = this.impactRings[i];
      ring.ttl -= dt;
      if (ring.ttl <= 0) {
        this.impactRings.splice(i, 1);
        continue;
      }

      const progress = 1 - ring.ttl / ring.maxTtl;
      const currentRadius =
        ring.radius + (ring.maxRadius - ring.radius) * progress;
      const alpha = Math.max(0, ring.ttl / ring.maxTtl);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, currentRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Floating Numbers
    for (let i = this.floatingNumbers.length - 1; i >= 0; i--) {
      const num = this.floatingNumbers[i];
      num.ttl -= dt;
      if (num.ttl <= 0) {
        this.floatingNumbers.splice(i, 1);
        continue;
      }

      num.y += num.vy * dt;
      const alpha = Math.max(0, num.ttl / num.maxTtl);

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
    const pulse = 0.85 + 0.15 * Math.sin(nowMs * 0.008);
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
      ctx.globalAlpha = isForeignLocked ? 0.45 : 0.95;
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = isOwnCorpseOrb ? 18 : 10;

      const r = (isOwnCorpseOrb ? orb.radius * 1.3 : orb.radius) * pulse;
      ctx.beginPath();
      ctx.arc(orb.x, orb.y, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(orb.x, orb.y, r * 0.45, 0, Math.PI * 2);
      ctx.fill();

      if (isOwnCorpseOrb) {
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(orb.x, orb.y, r + 6, 0, Math.PI * 2);
        ctx.stroke();
      }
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
      const isElite = enemy.tier === 'MEDIUM' || enemy.tier === 'LARGE' || enemy.tier === 'BOSS';

      ctx.save();
      ctx.strokeStyle = isTaunted
        ? 'rgba(0, 168, 255, 0.7)'
        : isElite
          ? 'rgba(244, 63, 94, 0.5)'
          : 'rgba(255, 90, 54, 0.25)';
      ctx.lineWidth = isTaunted ? 2.5 : isElite ? 2 : 1.2;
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

    const MAX_TRAIL_PARTICLES = 250;

    for (const player of playerMap.values()) {
      if (player.dead) continue;
      const trail = player.equippedTrail;
      if (!trail || trail === 'none') continue;

      const speed = Math.hypot(player.vx, player.vy);
      if (speed <= 15) continue;

      if (this.trailParticles.length < MAX_TRAIL_PARTICLES) {
        if (trail === 'ember_sparks') {
          const ttl = 0.35;
          const radius = 2.5 + Math.random() * 1.5;
          const color = Math.random() < 0.5 ? '#f97316' : '#fbbf24';
          const driftAngle = Math.random() * Math.PI * 2;
          const driftSpeed = 8 + Math.random() * 14;
          this.trailParticles.push({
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
          const radius = 2.0 + Math.random() * 1.8;
          const rand = Math.random();
          const color = rand < 0.33 ? '#c084fc' : rand < 0.66 ? '#38bdf8' : '#fde047';
          const driftAngle = Math.random() * Math.PI * 2;
          const driftSpeed = 4 + Math.random() * 8;
          this.trailParticles.push({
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

    // Advance and render all trail particles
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

      const alpha = Math.max(0, Math.min(1, p.ttl / p.maxTtl));
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius * (0.6 + 0.4 * alpha), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
