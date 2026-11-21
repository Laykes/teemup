import type {
  EnemyNetState,
  MicroEventNetState,
  PlayerNetState,
  WorldEvent,
  XpOrbNetState,
  ZoneNetState,
} from '../../shared/types.js';
import { drawDiamond } from './drawPrimitives.js';
import { eventToFxSpecs } from './eventFx.js';
import {
  renderMicroEventOffscreenPointer as drawMicroEventOffscreenPointer,
  renderMicroEventWorldFx as drawMicroEventWorldFx,
} from './microEventVisuals.js';
import { FxParticleSystem } from './particleSystem.js';
import {
  PLAYER_TRAIL_EMITTERS,
  type TrailEmitter,
  TrailSystem,
} from './trailSystem.js';
import {
  isCircleInViewport,
  isSegmentInViewport,
  type ViewportBounds,
} from './viewport.js';
import {
  renderFallbackZone,
  ZONE_VISUAL_RENDERERS,
} from './zoneVisuals.js';

export { PLAYER_TRAIL_EMITTERS, type TrailEmitter };

export class FxRenderer {
  private readonly particles = new FxParticleSystem();
  private readonly trails = new TrailSystem();
  private readonly fallbackPlayerMap = new Map<string, PlayerNetState>();

  public reset(): void {
    this.particles.reset();
    this.trails.reset();
  }

  private resolvePlayerMap(
    players: PlayerNetState[],
    self: PlayerNetState | null,
    sharedPlayerMap?: ReadonlyMap<string, PlayerNetState>
  ): ReadonlyMap<string, PlayerNetState> {
    if (sharedPlayerMap) return sharedPlayerMap;
    this.fallbackPlayerMap.clear();
    for (let i = 0; i < players.length; i++) {
      this.fallbackPlayerMap.set(players[i].id, players[i]);
    }
    if (self) {
      this.fallbackPlayerMap.set(self.id, self);
    }
    return this.fallbackPlayerMap;
  }

  public renderGroundZones(
    ctx: CanvasRenderingContext2D,
    zones: ZoneNetState[],
    nowMs: number,
    viewport?: ViewportBounds
  ): void {
    for (let i = 0; i < zones.length; i++) {
      const zone = zones[i];
      if (!isCircleInViewport(zone.x, zone.y, zone.radius + 32, viewport)) {
        continue;
      }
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
    nowMs: number,
    sharedPlayerMap?: ReadonlyMap<string, PlayerNetState>,
    viewport?: ViewportBounds
  ): void {
    const playerMap = this.resolvePlayerMap(players, self, sharedPlayerMap);
    const pulse = 0.75 + 0.25 * Math.sin(nowMs * 0.01);

    for (const player of playerMap.values()) {
      if (player.dead || !player.tetherTargetId) continue;
      const target = playerMap.get(player.tetherTargetId);
      if (!target || target.dead) continue;

      if (
        !isSegmentInViewport(
          player.x,
          player.y,
          target.x,
          target.y,
          viewport,
          target.radius + 18
        )
      ) {
        continue;
      }

      const dx = target.x - player.x;
      const dy = target.y - player.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1) continue;

      const nx = -dy / dist;
      const ny = dx / dist;

      ctx.save();

      ctx.strokeStyle = 'rgba(0, 255, 136, 0.28)';
      ctx.lineWidth = 6 * pulse;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(player.x, player.y);
      ctx.lineTo(target.x, target.y);
      ctx.stroke();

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

      ctx.strokeStyle = 'rgba(236, 253, 245, 0.85)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(player.x, player.y);
      ctx.lineTo(target.x, target.y);
      ctx.stroke();

      ctx.fillStyle = '#00ff88';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      for (let m = 0; m < 3; m++) {
        const t = (nowMs * 0.0014 + m / 3) % 1;
        const bx = player.x + dx * t;
        const by = player.y + dy * t;
        drawDiamond(ctx, bx, by, 4.5);
        ctx.fill();
        ctx.stroke();
      }

      ctx.strokeStyle = 'rgba(0, 255, 136, 0.7)';
      ctx.lineWidth = 1.6;
      drawDiamond(ctx, target.x, target.y, target.radius + 9);
      ctx.stroke();

      ctx.restore();
    }
  }

  public pushEvents(events: WorldEvent[]): void {
    for (let i = 0; i < events.length; i++) {
      const batch = eventToFxSpecs(events[i]);
      this.particles.pushBatch(batch);
      for (let j = 0; j < batch.dashTriggers.length; j++) {
        const d = batch.dashTriggers[j];
        this.trails.triggerDash(d.playerId, d.remaining, d.spawnAccum);
      }
    }
  }

  public renderOverlayFx(
    ctx: CanvasRenderingContext2D,
    dt: number,
    viewport?: ViewportBounds
  ): void {
    this.particles.renderOverlayFx(ctx, dt, viewport);
  }

  public renderXpOrbs(
    ctx: CanvasRenderingContext2D,
    xpOrbs: XpOrbNetState[],
    selfId: string | null,
    nowMs: number,
    viewport?: ViewportBounds
  ): void {
    const pulse = 0.88 + 0.12 * Math.sin(nowMs * 0.008);
    const spin = nowMs * 0.0022;

    for (let i = 0; i < xpOrbs.length; i++) {
      const orb = xpOrbs[i];
      if (!isCircleInViewport(orb.x, orb.y, orb.radius + 16, viewport)) {
        continue;
      }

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
    self: PlayerNetState | null,
    sharedPlayerMap?: ReadonlyMap<string, PlayerNetState>,
    viewport?: ViewportBounds
  ): void {
    const playerMap = this.resolvePlayerMap(players, self, sharedPlayerMap);

    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (!enemy.targetPlayerId) continue;
      const target = playerMap.get(enemy.targetPlayerId);
      if (!target || target.dead) continue;

      if (
        !isSegmentInViewport(
          enemy.x,
          enemy.y,
          target.x,
          target.y,
          viewport,
          8
        )
      ) {
        continue;
      }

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
    dt: number,
    sharedPlayerMap?: ReadonlyMap<string, PlayerNetState>,
    viewport?: ViewportBounds
  ): void {
    const playerMap = this.resolvePlayerMap(players, self, sharedPlayerMap);
    this.trails.updateAndRender(ctx, playerMap, dt, viewport);
  }

  public renderMicroEventWorldFx(
    ctx: CanvasRenderingContext2D,
    microEvent: MicroEventNetState | null | undefined,
    players: PlayerNetState[],
    self: PlayerNetState | null,
    nowMs: number,
    sharedPlayerMap?: ReadonlyMap<string, PlayerNetState>,
    viewport?: ViewportBounds
  ): void {
    const playerMap = this.resolvePlayerMap(players, self, sharedPlayerMap);
    drawMicroEventWorldFx(ctx, microEvent, playerMap, nowMs, viewport);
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
    drawMicroEventOffscreenPointer(
      ctx,
      viewW,
      viewH,
      cameraX,
      cameraY,
      microEvent,
      nowMs
    );
  }
}
