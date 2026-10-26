import { TICK_DT, TICK_RATE } from '../shared/config.js';
import type { MinimapMessage } from '../shared/protocol.js';
import type { Role } from '../shared/types.js';
import { InputManager } from './input/inputManager.js';
import { EntityInterpolator } from './net/interpolation.js';
import { ClientPrediction } from './net/prediction.js';
import { SocketClient } from './net/socketClient.js';
import { GameRenderer } from './render/renderer.js';
import { BossHudUi } from './ui/bossHudUi.js';
import { HudUi } from './ui/hudUi.js';
import { LobbyUi } from './ui/lobbyUi.js';
import { PerkDraftUi } from './ui/perkDraftUi.js';

class GameClientApp {
  private readonly canvas: HTMLCanvasElement;
  private readonly uiRoot: HTMLElement;
  private readonly inputManager: InputManager;
  private readonly prediction = new ClientPrediction();
  private readonly interpolator = new EntityInterpolator();
  private readonly renderer: GameRenderer;
  private readonly lobbyUi: LobbyUi;
  private readonly hudUi: HudUi;
  private readonly bossHudUi: BossHudUi;
  private readonly perkDraftUi: PerkDraftUi;
  private readonly socket: SocketClient;

  private roomId = '';
  private inGame = false;
  private latestMinimap: MinimapMessage | null = null;
  private pendingJoin: { name: string; role: Role } | null = null;
  private lastFrameMs = performance.now();
  private inputSendTimer: number | null = null;

  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
    const uiRoot = document.getElementById('ui-root') as HTMLElement | null;
    if (!canvas || !uiRoot) {
      throw new Error('Missing #game-canvas or #ui-root elements');
    }

    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.inputManager = new InputManager(this.canvas);
    this.renderer = new GameRenderer(this.canvas);

    this.lobbyUi = new LobbyUi(this.uiRoot, ({ name, role }) => {
      this.joinGame(name, role);
    });
    this.hudUi = new HudUi(this.uiRoot);
    this.hudUi.hide();

    this.bossHudUi = new BossHudUi(this.uiRoot);
    this.bossHudUi.hide();

    this.perkDraftUi = new PerkDraftUi(this.uiRoot, (perkId) => {
      this.socket.sendChoosePerk(perkId);
    });
    this.perkDraftUi.hide();

    this.socket = new SocketClient({
      onWelcome: (msg) => {
        this.roomId = msg.roomId;
        this.inGame = true;
        this.lobbyUi.hide();
        this.hudUi.show();
        this.bossHudUi.show();
        this.perkDraftUi.show();
        this.startInputLoop();
      },
      onSnapshot: (snapshot) => {
        this.prediction.reconcile(snapshot);
        const events = this.interpolator.pushSnapshot(
          snapshot,
          performance.now()
        );
        this.renderer.pushWorldEvents(events);
      },
      onMinimap: (minimap) => {
        this.latestMinimap = minimap;
      },
      onDisconnect: () => {
        this.inGame = false;
        this.stopInputLoop();
        this.hudUi.hide();
        this.bossHudUi.hide();
        this.perkDraftUi.hide();
        this.lobbyUi.show();
      },
    });

    this.socket.connect();
    requestAnimationFrame((now) => this.frameLoop(now));
  }

  private joinGame(name: string, role: Role): void {
    this.pendingJoin = { name, role };
    if (!this.socket.isConnected()) {
      this.socket.connect();
      const checkInterval = window.setInterval(() => {
        if (this.socket.isConnected() && this.pendingJoin) {
          this.socket.sendJoin(this.pendingJoin.name, this.pendingJoin.role);
          this.pendingJoin = null;
          window.clearInterval(checkInterval);
        }
      }, 50);
      return;
    }
    this.socket.sendJoin(name, role);
  }

  private startInputLoop(): void {
    this.stopInputLoop();
    const intervalMs = Math.round(1000 / TICK_RATE);
    this.inputSendTimer = window.setInterval(() => {
      if (!this.inGame) return;
      const self = this.prediction.getRawState();
      if (!self) return;

      const cam = this.renderer.getCameraPosition();
      const input = this.inputManager.sampleInput(
        self.x,
        self.y,
        cam.x,
        cam.y
      );

      this.prediction.applyLocalInput(input, TICK_DT);
      this.socket.sendInput(input);
    }, intervalMs);
  }

  private stopInputLoop(): void {
    if (this.inputSendTimer !== null) {
      window.clearInterval(this.inputSendTimer);
      this.inputSendTimer = null;
    }
  }

  private frameLoop(nowMs: number): void {
    const dt = Math.min(0.1, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    this.interpolator.stepClientEntities(dt);
    const self = this.prediction.getRenderSelf(dt);
    const view = this.interpolator.getInterpolatedView(nowMs);

    this.renderer.render({
      self,
      players: view.players,
      enemies: view.enemies,
      projectiles: view.projectiles,
      zones: view.zones,
      xpOrbs: view.xpOrbs,
      worldBoss: view.worldBoss,
      dt,
      nowMs,
    });

    if (this.inGame) {
      this.hudUi.update({
        self,
        players: view.players,
        enemies: view.enemies,
        minimap: this.latestMinimap,
        rttMs: this.socket.getRttMs(),
        roomId: this.roomId,
      });
      this.bossHudUi.update(view.worldBoss, self);
      this.perkDraftUi.update(self);
    }

    requestAnimationFrame((nextNow) => this.frameLoop(nextNow));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new GameClientApp();
});
