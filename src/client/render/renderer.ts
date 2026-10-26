import type {
  EnemyNetState,
  PlayerNetState,
  ProjectileNetState,
  WorldBossState,
  WorldEvent,
  XpOrbNetState,
  ZoneNetState,
} from '../../shared/types.js';
import { EntityRenderer } from './entityRenderer.js';
import { FxRenderer } from './fxRenderer.js';
import { MapRenderer } from './mapRenderer.js';

export interface RenderFrameState {
  self: PlayerNetState | null;
  players: PlayerNetState[];
  enemies: EnemyNetState[];
  projectiles: ProjectileNetState[];
  zones: ZoneNetState[];
  xpOrbs: XpOrbNetState[];
  worldBoss?: WorldBossState | null;
  dt: number;
  nowMs: number;
}

export class GameRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly mapRenderer: MapRenderer;
  private readonly entityRenderer: EntityRenderer;
  private readonly fxRenderer: FxRenderer;

  private cameraX = 0;
  private cameraY = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to acquire 2D rendering context from canvas');
    }
    this.ctx = ctx;

    this.mapRenderer = new MapRenderer();
    this.entityRenderer = new EntityRenderer();
    this.fxRenderer = new FxRenderer();

    const handleResize = () => {
      this.canvas.width = window.innerWidth;
      this.canvas.height = window.innerHeight;
    };
    handleResize();
    window.addEventListener('resize', handleResize);
  }

  public getCameraPosition(): { x: number; y: number } {
    return { x: this.cameraX, y: this.cameraY };
  }

  public pushWorldEvents(events: WorldEvent[]): void {
    this.fxRenderer.pushEvents(events);
  }

  public render(state: RenderFrameState): void {
    const targetX = state.self ? state.self.x : 0;
    const targetY = state.self ? state.self.y : 0;
    const followFactor = Math.min(1, 14 * state.dt);
    this.cameraX += (targetX - this.cameraX) * followFactor;
    this.cameraY += (targetY - this.cameraY) * followFactor;

    this.ctx.fillStyle = '#070a12';
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    this.ctx.save();
    this.ctx.translate(
      this.canvas.width / 2 - this.cameraX,
      this.canvas.height / 2 - this.cameraY
    );

    this.mapRenderer.render(
      this.ctx,
      this.cameraX,
      this.cameraY,
      this.canvas.width,
      this.canvas.height
    );
    this.fxRenderer.renderGroundZones(this.ctx, state.zones, state.nowMs);
    this.fxRenderer.renderXpOrbs(
      this.ctx,
      state.xpOrbs,
      state.self?.id ?? null,
      state.nowMs
    );
    this.fxRenderer.renderAggroLines(
      this.ctx,
      state.enemies,
      state.players,
      state.self
    );
    this.fxRenderer.renderTetherLines(
      this.ctx,
      state.players,
      state.self,
      state.nowMs
    );
    this.fxRenderer.updateAndRenderPlayerTrails(
      this.ctx,
      state.players,
      state.self,
      state.dt
    );
    this.entityRenderer.render(this.ctx, state);
    this.fxRenderer.renderOverlayFx(this.ctx, state.dt);

    this.ctx.restore();
  }
}
