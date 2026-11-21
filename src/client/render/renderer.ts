import type {
  EnemyNetState,
  MicroEventNetState,
  PlayerNetState,
  ProjectileNetState,
  WorldBossState,
  WorldEvent,
  XpOrbNetState,
  ZoneNetState,
} from '../../shared/types.js';
import { EntityRenderer } from './entityRenderer.js';
import {
  type HitFlashEntry,
  ScreenFeedbackController,
} from './feedbackEffects.js';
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
  microEvent?: MicroEventNetState | null;
  enemyHitFlashes?: ReadonlyMap<string, HitFlashEntry>;
  dt: number;
  nowMs: number;
}

export class GameRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly mapRenderer: MapRenderer;
  private readonly entityRenderer: EntityRenderer;
  private readonly fxRenderer: FxRenderer;
  private readonly feedback: ScreenFeedbackController;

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
    this.feedback = new ScreenFeedbackController();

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

  public snapCamera(x: number, y: number): void {
    this.cameraX = x;
    this.cameraY = y;
  }

  public resetFeedback(): void {
    this.feedback.reset();
    this.fxRenderer.reset();
  }

  public pushWorldEvents(
    events: WorldEvent[],
    selfId: string | null = null
  ): void {
    this.fxRenderer.pushEvents(events);
    this.feedback.pushEvents(events, this.cameraX, this.cameraY, selfId);
  }

  public render(state: RenderFrameState): void {
    if (state.self) {
      // Lock camera directly to the smoothly interpolated local player (Slither-style),
      // keeping the orb and player-anchored buff text steady without camera-lag jitter.
      this.cameraX = state.self.x;
      this.cameraY = state.self.y;
    } else {
      const followFactor = 1 - Math.exp(-8 * Math.max(0, state.dt));
      this.cameraX += (0 - this.cameraX) * followFactor;
      this.cameraY += (0 - this.cameraY) * followFactor;
    }

    const shake = this.feedback.step(state.dt);

    this.ctx.fillStyle = '#070a12';
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    this.ctx.save();
    this.ctx.translate(
      this.canvas.width / 2 - this.cameraX + shake.offsetX,
      this.canvas.height / 2 - this.cameraY + shake.offsetY
    );

    this.mapRenderer.render(
      this.ctx,
      this.cameraX,
      this.cameraY,
      this.canvas.width,
      this.canvas.height
    );
    this.fxRenderer.renderGroundZones(this.ctx, state.zones, state.nowMs);
    this.fxRenderer.renderMicroEventWorldFx(
      this.ctx,
      state.microEvent,
      state.players,
      state.self,
      state.nowMs
    );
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
    this.entityRenderer.render(this.ctx, {
      ...state,
      enemyHitFlashes:
        state.enemyHitFlashes ?? this.feedback.getEnemyHitFlashes(),
    });
    this.fxRenderer.renderOverlayFx(this.ctx, state.dt);

    this.ctx.restore();

    this.fxRenderer.renderMicroEventOffscreenPointer(
      this.ctx,
      this.canvas.width,
      this.canvas.height,
      this.cameraX,
      this.cameraY,
      state.microEvent,
      state.nowMs
    );

    this.feedback.renderScreenVignette(
      this.ctx,
      this.canvas.width,
      this.canvas.height,
      state.self,
      state.nowMs
    );
  }
}
