import {
  BOSS_CRATER_RADIUS,
  MAP_RADIUS,
  MICRO_EVENT_META,
  MIDDLE_RING_RADIUS,
  ROLE_CONFIGS,
} from '../../../shared/config.js';
import type { MinimapMessage } from '../../../shared/protocol.js';
import type {
  EnemyNetState,
  MicroEventNetState,
  PlayerNetState,
} from '../../../shared/types.js';

export interface MinimapDrawInput {
  self: PlayerNetState | null;
  players: PlayerNetState[];
  enemies: EnemyNetState[];
  minimap?: MinimapMessage | null;
  microEvent?: MicroEventNetState | null;
}

const MINIMAP_REDRAW_INTERVAL_MS = 100; // max ~10 Hz when minimap reference hasn't changed

export class MinimapWidget {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private lastMinimapRef: MinimapMessage | null | undefined = undefined;
  private lastDrawMs = -Infinity;

  constructor(parent: HTMLElement) {
    const minimapWrap = document.createElement('div');
    minimapWrap.id = 'minimap-wrap';
    Object.assign(minimapWrap.style, {
      width: '150px',
      height: '150px',
      borderRadius: '50%',
      overflow: 'hidden',
      border: '2px solid rgba(0, 168, 255, 0.4)',
      boxShadow: '0 0 12px rgba(0, 168, 255, 0.2)',
      background: 'rgba(7, 10, 18, 0.85)',
      backdropFilter: 'blur(4px)',
    });

    this.canvas = document.createElement('canvas');
    this.canvas.id = 'minimap-canvas';
    this.canvas.width = 150;
    this.canvas.height = 150;
    const mCtx = this.canvas.getContext('2d');
    if (!mCtx) {
      throw new Error('Failed to create minimap 2D context');
    }
    this.ctx = mCtx;
    minimapWrap.appendChild(this.canvas);
    parent.appendChild(minimapWrap);
  }

  public reset(): void {
    this.lastMinimapRef = undefined;
    this.lastDrawMs = -Infinity;
  }

  public update(state: MinimapDrawInput, nowMs?: number): void {
    const now =
      nowMs ??
      (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const minimapChanged = state.minimap !== this.lastMinimapRef;
    const elapsed = now - this.lastDrawMs;

    if (!minimapChanged && elapsed < MINIMAP_REDRAW_INTERVAL_MS) {
      return;
    }

    this.lastMinimapRef = state.minimap;
    this.lastDrawMs = now;
    this.draw(state, now);
  }

  private draw(state: MinimapDrawInput, nowMs: number): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const scale = (w * 0.46) / MAP_RADIUS;

    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = '#070a12';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(0, 168, 255, 0.4)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, MAP_RADIUS * scale, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(0, 168, 255, 0.2)';
    ctx.beginPath();
    ctx.arc(cx, cy, MIDDLE_RING_RADIUS * scale, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(167, 139, 250, 0.35)';
    ctx.fillStyle = 'rgba(139, 92, 246, 0.08)';
    ctx.beginPath();
    ctx.arc(cx, cy, BOSS_CRATER_RADIUS * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const activeEvent =
      state.microEvent && state.microEvent.phase === 'ACTIVE'
        ? state.microEvent
        : state.minimap?.microEvent && state.minimap.microEvent.phase === 'ACTIVE'
          ? state.minimap.microEvent
          : null;
    if (
      activeEvent &&
      (activeEvent.kind === 'OVERCHARGE_SHRINE' ||
        activeEvent.kind === 'SWARM_FRENZY')
    ) {
      const mx = cx + activeEvent.x * scale;
      const my = cy + activeEvent.y * scale;
      const meta = MICRO_EVENT_META[activeEvent.kind];
      const zoneR = Math.max(5, activeEvent.radius * scale);
      ctx.fillStyle =
        activeEvent.kind === 'OVERCHARGE_SHRINE'
          ? 'rgba(0, 255, 136, 0.18)'
          : 'rgba(245, 158, 11, 0.16)';
      ctx.strokeStyle = meta.color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(mx, my, zoneR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.fillStyle = '#ff2a55';
    for (const enemy of state.enemies) {
      if (enemy.archetypeId === 'RIFT_RUNNER') continue;
      const ex = cx + enemy.x * scale;
      const ey = cy + enemy.y * scale;
      ctx.beginPath();
      ctx.arc(ex, ey, enemy.tier === 'LARGE' ? 3.2 : 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    if (state.minimap) {
      ctx.fillStyle = '#f43f5e';
      for (const elite of state.minimap.largeEnemies) {
        const ex = cx + elite.x * scale;
        const ey = cy + elite.y * scale;
        ctx.beginPath();
        ctx.arc(ex, ey, 3.6, 0, Math.PI * 2);
        ctx.fill();
      }

      for (const mp of state.minimap.players) {
        if (state.self && mp.id === state.self.id) continue;
        const px = cx + mp.x * scale;
        const py = cy + mp.y * scale;
        const cfg = ROLE_CONFIGS[mp.role];
        ctx.fillStyle = cfg ? cfg.color : '#00a8ff';
        ctx.beginPath();
        ctx.arc(px, py, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      for (const player of state.players) {
        if (player.dead) continue;
        if (state.self && player.id === state.self.id) continue;
        const px = cx + player.x * scale;
        const py = cy + player.y * scale;
        const cfg = ROLE_CONFIGS[player.role];
        ctx.fillStyle = cfg ? cfg.color : '#00a8ff';
        ctx.beginPath();
        ctx.arc(px, py, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (activeEvent) {
      const mx = cx + activeEvent.x * scale;
      const my = cy + activeEvent.y * scale;
      const meta = MICRO_EVENT_META[activeEvent.kind];
      const pingPhase = (nowMs * 0.0018) % 1;
      const pingR = 5 + pingPhase * 15;

      ctx.strokeStyle = meta.accentColor;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(mx, my, pingR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = meta.color;
      ctx.shadowColor = meta.color;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(mx, my, 4.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(mx, my, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    if (state.self && !state.self.dead) {
      const sx = cx + state.self.x * scale;
      const sy = cy + state.self.y * scale;
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = '#00a8ff';
      ctx.shadowBlur = 4;
      ctx.beginPath();
      ctx.arc(sx, sy, 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  }
}
