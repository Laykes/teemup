import { TICK_DT } from '../shared/config.js';
import type { MinimapMessage } from '../shared/protocol.js';
import type { Role, RunPhase } from '../shared/types.js';
import { SoundEngine } from './audio/soundEngine.js';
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
  private readonly soundEngine = new SoundEngine();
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
  private simAccumulator = 0;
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

    this.hudUi = new HudUi(this.uiRoot, () => this.soundEngine.toggleMuted());
    this.hudUi.hide();

    // Unlock procedural WebAudio engine on first user gesture + M key mute shortcut
    const unlockAudio = () => this.soundEngine.unlock();
    window.addEventListener('pointerdown', unlockAudio, { passive: true });
    window.addEventListener('keydown', (e) => {
      this.soundEngine.unlock();
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
      if (e.code === 'KeyM' && !e.repeat) {
        this.soundEngine.toggleMuted();
      }
    });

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
        this.latestMinimap = null;
        this.simAccumulator = 0;
        this.prediction.reset();
        this.interpolator.reset();
        this.renderer.resetFeedback();
        this.soundEngine.resetSessionState();
        this.lobbyUi.hide();
        this.authUi.hide();
        this.shopUi.hide();
        this.battlePassUi.hide();
        this.hudUi.show();
        this.bossHudUi.show();
        this.perkDraftUi.show();
      },
      onSnapshot: (snapshot) => {
        if (
          snapshot.worldBoss?.runPhase === 'VICTORY_COLLAPSE' &&
          this.lastRunPhase !== 'VICTORY_COLLAPSE'
        ) {
          this.refreshMetaProfile();
        }
        this.lastRunPhase = snapshot.worldBoss?.runPhase ?? null;

        const prevRaw = this.prediction.getRawState();
        const wasDeadOrMissing = !prevRaw || prevRaw.dead;
        this.prediction.reconcile(snapshot);
        const nextRaw = this.prediction.getRawState();
        const nextVisual = this.prediction.peekVisualPosition();
        const cam = this.renderer.getCameraPosition();
        if (
          nextRaw &&
          nextVisual &&
          (!prevRaw ||
            (wasDeadOrMissing && !nextRaw.dead) ||
            Math.hypot(nextVisual.x - cam.x, nextVisual.y - cam.y) >= 180)
        ) {
          this.renderer.snapCamera(nextVisual.x, nextVisual.y);
        }
        const events = this.interpolator.pushSnapshot(
          snapshot,
          performance.now()
        );
        const listenerPos = nextVisual ?? nextRaw ?? cam;
        const selfId = nextRaw?.id ?? snapshot.self?.id ?? null;
        this.renderer.pushWorldEvents(events, selfId);
        this.soundEngine.syncWorldState(
          nextRaw ?? snapshot.self,
          snapshot.zones,
          snapshot.worldBoss?.runPhase ?? null,
          { x: listenerPos.x, y: listenerPos.y, selfId }
        );
        this.soundEngine.processEvents(events, {
          x: listenerPos.x,
          y: listenerPos.y,
          selfId,
        });
      },
      onMinimap: (minimap) => {
        this.latestMinimap = minimap;
      },
      onDisconnect: () => {
        this.inGame = false;
        this.latestMinimap = null;
        this.simAccumulator = 0;
        this.prediction.reset();
        this.interpolator.reset();
        this.renderer.resetFeedback();
        this.soundEngine.resetSessionState();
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

  private stepPredictedInputAccumulator(dt: number): void {
    if (!this.inGame || !this.prediction.hasState()) {
      this.simAccumulator = 0;
      return;
    }

    this.simAccumulator = Math.min(this.simAccumulator + dt, TICK_DT * 3);
    const cam = this.renderer.getCameraPosition();
    const visualPos = this.prediction.peekVisualPosition();

    while (this.simAccumulator >= TICK_DT) {
      const rawSelf = this.prediction.getRawState();
      if (!rawSelf) break;

      const input = this.inputManager.sampleInput(
        visualPos ? visualPos.x : rawSelf.x,
        visualPos ? visualPos.y : rawSelf.y,
        cam.x,
        cam.y
      );

      this.prediction.applyLocalInput(input, TICK_DT);
      this.socket.sendInput(input);
      this.simAccumulator -= TICK_DT;
    }
  }

  private frameLoop(nowMs: number): void {
    const dt = Math.min(0.1, Math.max(0.0001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    this.stepPredictedInputAccumulator(dt);
    const alpha =
      this.inGame && this.prediction.hasState()
        ? this.simAccumulator / TICK_DT
        : 1;

    this.interpolator.stepClientEntities(dt);
    const self = this.prediction.getRenderSelf(dt, alpha);
    const view = this.interpolator.getInterpolatedView(nowMs);

    this.renderer.render({
      self,
      players: view.players,
      enemies: view.enemies,
      projectiles: view.projectiles,
      zones: view.zones,
      xpOrbs: view.xpOrbs,
      worldBoss: view.worldBoss,
      microEvent: view.microEvent,
      dt,
      nowMs,
    });

    if (this.inGame) {
      this.hudUi.update({
        self,
        players: view.players,
        enemies: view.enemies,
        minimap: this.latestMinimap,
        microEvent: view.microEvent,
        rttMs: this.socket.getRttMs(),
        roomId: this.roomId,
        camera: this.renderer.getCameraPosition(),
        viewport: {
          width: this.canvas.width,
          height: this.canvas.height,
        },
        audioMuted: this.soundEngine.isMuted(),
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
