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
import type { ViewportBounds } from './viewport.js';

const MAX_DEVICE_PIXEL_RATIO = 2;
const VIEWPORT_CULL_PADDING = 48;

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
  playerMap?: ReadonlyMap<string, PlayerNetState>;
  viewport?: ViewportBounds;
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
  private readonly boundHandleResize: () => void;

  private readonly framePlayerMap = new Map<string, PlayerNetState>();
  private readonly viewportBounds: ViewportBounds = {
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
  };
  private readonly entityRenderState: RenderFrameState = {
    self: null,
    players: [],
    enemies: [],
    projectiles: [],
    zones: [],
    xpOrbs: [],
    worldBoss: null,
    microEvent: null,
    enemyHitFlashes: undefined,
    playerMap: this.framePlayerMap,
    viewport: this.viewportBounds,
    dt: 0,
    nowMs: 0,
  };

  private cssWidth = 1280;
  private cssHeight = 720;
  private dpr = 1;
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

    this.boundHandleResize = () => {
      this.resize();
    };
    this.resize();
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', this.boundHandleResize);
    }
  }

  public resize(): void {
    const rawW =
      typeof window !== 'undefined' && window.innerWidth > 0
        ? window.innerWidth
        : this.canvas.width || 1280;
    const rawH =
      typeof window !== 'undefined' && window.innerHeight > 0
        ? window.innerHeight
        : this.canvas.height || 720;
    const rawDpr =
      typeof window !== 'undefined' &&
      Number.isFinite(window.devicePixelRatio) &&
      window.devicePixelRatio > 0
        ? window.devicePixelRatio
        : 1;

    this.cssWidth = Math.max(1, rawW);
    this.cssHeight = Math.max(1, rawH);
    this.dpr = Math.min(MAX_DEVICE_PIXEL_RATIO, Math.max(1, rawDpr));

    this.canvas.width = Math.round(this.cssWidth * this.dpr);
    this.canvas.height = Math.round(this.cssHeight * this.dpr);
    if (this.canvas.style) {
      this.canvas.style.width = `${this.cssWidth}px`;
      this.canvas.style.height = `${this.cssHeight}px`;
    }
  }

  public destroy(): void {
    if (
      typeof window !== 'undefined' &&
      typeof window.removeEventListener === 'function'
    ) {
      window.removeEventListener('resize', this.boundHandleResize);
    }
    this.resetFeedback();
    this.framePlayerMap.clear();
  }

  public getCssViewport(): { width: number; height: number } {
    return { width: this.cssWidth, height: this.cssHeight };
  }

  public getDevicePixelRatio(): number {
    return this.dpr;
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
    const viewW = this.cssWidth;
    const viewH = this.cssHeight;

    // Build shared playerMap exactly once per frame
    this.framePlayerMap.clear();
    for (let i = 0; i < state.players.length; i++) {
      const p = state.players[i];
      this.framePlayerMap.set(p.id, p);
    }
    if (state.self) {
      this.framePlayerMap.set(state.self.id, state.self);
    }

    // Compute world-space frustum bounds for viewport culling
    const halfW = viewW / 2;
    const halfH = viewH / 2;
    this.viewportBounds.minX =
      this.cameraX - halfW - shake.offsetX - VIEWPORT_CULL_PADDING;
    this.viewportBounds.maxX =
      this.cameraX + halfW - shake.offsetX + VIEWPORT_CULL_PADDING;
    this.viewportBounds.minY =
      this.cameraY - halfH - shake.offsetY - VIEWPORT_CULL_PADDING;
    this.viewportBounds.maxY =
      this.cameraY + halfH - shake.offsetY + VIEWPORT_CULL_PADDING;

    this.ctx.save();
    if (typeof this.ctx.setTransform === 'function') {
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    } else if (typeof this.ctx.scale === 'function' && this.dpr !== 1) {
      this.ctx.scale(this.dpr, this.dpr);
    }

    this.ctx.fillStyle = '#070a12';
    this.ctx.fillRect(0, 0, viewW, viewH);

    this.ctx.save();
    this.ctx.translate(
      halfW - this.cameraX + shake.offsetX,
      halfH - this.cameraY + shake.offsetY
    );

    this.mapRenderer.render(this.ctx, this.cameraX, this.cameraY, viewW, viewH);
    this.fxRenderer.renderGroundZones(
      this.ctx,
      state.zones,
      state.nowMs,
      this.viewportBounds
    );
    this.fxRenderer.renderMicroEventWorldFx(
      this.ctx,
      state.microEvent,
      state.players,
      state.self,
      state.nowMs,
      this.framePlayerMap,
      this.viewportBounds
    );
    this.fxRenderer.renderXpOrbs(
      this.ctx,
      state.xpOrbs,
      state.self?.id ?? null,
      state.nowMs,
      this.viewportBounds
    );
    this.fxRenderer.renderAggroLines(
      this.ctx,
      state.enemies,
      state.players,
      state.self,
      this.framePlayerMap,
      this.viewportBounds
    );
    this.fxRenderer.renderTetherLines(
      this.ctx,
      state.players,
      state.self,
      state.nowMs,
      this.framePlayerMap,
      this.viewportBounds
    );
    this.fxRenderer.updateAndRenderPlayerTrails(
      this.ctx,
      state.players,
      state.self,
      state.dt,
      this.framePlayerMap,
      this.viewportBounds
    );

    this.entityRenderState.self = state.self;
    this.entityRenderState.players = state.players;
    this.entityRenderState.enemies = state.enemies;
    this.entityRenderState.projectiles = state.projectiles;
    this.entityRenderState.zones = state.zones;
    this.entityRenderState.xpOrbs = state.xpOrbs;
    this.entityRenderState.worldBoss = state.worldBoss;
    this.entityRenderState.microEvent = state.microEvent;
    this.entityRenderState.enemyHitFlashes =
      state.enemyHitFlashes ?? this.feedback.getEnemyHitFlashes();
    this.entityRenderState.playerMap = this.framePlayerMap;
    this.entityRenderState.viewport = this.viewportBounds;
    this.entityRenderState.dt = state.dt;
    this.entityRenderState.nowMs = state.nowMs;

    this.entityRenderer.render(this.ctx, this.entityRenderState);
    this.fxRenderer.renderOverlayFx(this.ctx, state.dt, this.viewportBounds);

    this.ctx.restore();

    this.fxRenderer.renderMicroEventOffscreenPointer(
      this.ctx,
      viewW,
      viewH,
      this.cameraX,
      this.cameraY,
      state.microEvent,
      state.nowMs
    );

    this.feedback.renderScreenVignette(
      this.ctx,
      viewW,
      viewH,
      state.self,
      state.nowMs
    );

    this.ctx.restore();
  }
}
