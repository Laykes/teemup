import { TICK_DT, TICK_RATE } from '../shared/config.js';
import type { MinimapMessage } from '../shared/protocol.js';
import type { Role, RunPhase } from '../shared/types.js';
import { InputManager } from './input/inputManager.js';
import { EntityInterpolator } from './net/interpolation.js';
import { ClientPrediction } from './net/prediction.js';
import { SocketClient } from './net/socketClient.js';
import { GameRenderer } from './render/renderer.js';
import {
  AuthUi,
  claimGuestLootFromStorage,
  type ClientMetaState,
} from './ui/authUi.js';
import { BattlePassUi } from './ui/battlePassUi.js';
import { BossHudUi } from './ui/bossHudUi.js';
import { HudUi } from './ui/hudUi.js';
import { LobbyUi } from './ui/lobbyUi.js';
import { PerkDraftUi } from './ui/perkDraftUi.js';
import { ShopUi } from './ui/shopUi.js';

class GameClientApp {
  private readonly canvas: HTMLCanvasElement;
  private readonly uiRoot: HTMLElement;
  private readonly inputManager: InputManager;
  private readonly prediction = new ClientPrediction();
  private readonly interpolator = new EntityInterpolator();
  private readonly renderer: GameRenderer;
  private readonly lobbyUi: LobbyUi;
  private readonly authUi: AuthUi;
  private readonly shopUi: ShopUi;
  private readonly battlePassUi: BattlePassUi;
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
  private lastRunPhase: RunPhase | null = null;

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

    this.authUi = new AuthUi(
      this.uiRoot,
      () => this.refreshMetaProfile(),
      () => this.shopUi.show(),
      () => this.battlePassUi.show()
    );

    this.shopUi = new ShopUi(
      this.uiRoot,
      () => this.refreshMetaProfile(),
      () => this.authUi.openModal()
    );

    this.battlePassUi = new BattlePassUi(
      this.uiRoot,
      () => this.refreshMetaProfile(),
      () => this.authUi.openModal()
    );

    this.lobbyUi = new LobbyUi(
      this.uiRoot,
      ({ name, role }) => {
        this.joinGame(name, role);
      },
      () => this.shopUi.show(),
      () => this.battlePassUi.show()
    );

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
        if (msg.guestToken) {
          localStorage.setItem('ta_guest_token', msg.guestToken);
        }
        this.roomId = msg.roomId;
        this.inGame = true;
        this.lobbyUi.hide();
        this.authUi.hide();
        this.shopUi.hide();
        this.battlePassUi.hide();
        this.hudUi.show();
        this.bossHudUi.show();
        this.perkDraftUi.show();
        this.startInputLoop();
      },
      onSnapshot: (snapshot) => {
        if (
          snapshot.worldBoss?.runPhase === 'VICTORY_COLLAPSE' &&
          this.lastRunPhase !== 'VICTORY_COLLAPSE'
        ) {
          this.refreshMetaProfile();
        }
        this.lastRunPhase = snapshot.worldBoss?.runPhase ?? null;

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
        this.authUi.show();
        this.refreshMetaProfile();
      },
    });

    this.socket.connect();
    this.handleAuthRedirectParams();
    this.refreshMetaProfile();
    requestAnimationFrame((now) => this.frameLoop(now));
  }

  private handleAuthRedirectParams(): void {
    const params = new URLSearchParams(window.location.search);
    const resetToken = params.get('token');
    const authError = params.get('error');
    if (!resetToken && !authError) return;

    if (resetToken) {
      this.authUi.openResetPasswordModal(resetToken);
    } else if (authError) {
      this.authUi.showModalError(`Authentication error: ${authError}`);
    }

    params.delete('token');
    params.delete('error');
    const remaining = params.toString();
    const cleanedUrl =
      window.location.pathname +
      (remaining ? `?${remaining}` : '') +
      window.location.hash;
    window.history.replaceState({}, '', cleanedUrl);
  }

  private async refreshMetaProfile(): Promise<void> {
    try {
      const fetchProfile = async () => {
        const guestToken = localStorage.getItem('ta_guest_token') ?? '';
        const res = await fetch('/api/profile', {
          headers: guestToken ? { 'x-guest-token': guestToken } : {},
        });
        if (!res.ok) return null;
        return (await res.json()) as ClientMetaState;
      };

      let state = await fetchProfile();
      if (!state) return;

      if (
        state.authenticated &&
        sessionStorage.getItem('ta_claim_after_oauth') === '1'
      ) {
        sessionStorage.removeItem('ta_claim_after_oauth');
        if (await claimGuestLootFromStorage()) {
          state = (await fetchProfile()) ?? state;
        }
      }

      this.authUi.update(state);
      this.shopUi.update(state);
      this.battlePassUi.update(state);
      if (state.authenticated && state.profile?.username) {
        this.lobbyUi.setPilotName(state.profile.username);
      }
      if (state.profile) {
        this.lobbyUi.updateActiveBoostsDisplay(
          state.profile.activeBoosts ?? [],
          state.profile.equippedSkin ?? 'default',
          state.profile.equippedTrail ?? 'none'
        );
      }
    } catch {
      // Ignore background network errors
    }
  }

  private joinGame(name: string, role: Role): void {
    this.pendingJoin = { name, role };
    const guestToken = localStorage.getItem('ta_guest_token') ?? undefined;
    if (!this.socket.isConnected()) {
      this.socket.connect();
      const checkInterval = window.setInterval(() => {
        if (this.socket.isConnected() && this.pendingJoin) {
          this.socket.sendJoin(this.pendingJoin.name, this.pendingJoin.role, guestToken);
          this.pendingJoin = null;
          window.clearInterval(checkInterval);
        }
      }, 50);
      return;
    }
    this.socket.sendJoin(name, role, guestToken);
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
        camera: this.renderer.getCameraPosition(),
        viewport: {
          width: this.canvas.width,
          height: this.canvas.height,
        },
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
