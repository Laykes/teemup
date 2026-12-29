import './styles/ui.css';
import { TICK_DT } from '../shared/config.js';
import type { MinimapMessage } from '../shared/protocol.js';
import type { Role, RunPhase } from '../shared/types.js';
import { SoundEngine } from './audio/soundEngine.js';
import { InputManager } from './input/inputManager.js';
import { EntityInterpolator } from './net/interpolation.js';
import { MetaStore } from './net/metaStore.js';
import { ClientPrediction } from './net/prediction.js';
import { SocketClient } from './net/socketClient.js';
import { GameRenderer } from './render/renderer.js';
import { AuthModal } from './ui/authModal.js';
import { BattlePassUi } from './ui/battlePassUi.js';
import { BossHudUi } from './ui/bossHudUi.js';
import { HudUi } from './ui/hud/hudUi.js';
import { LobbyUi } from './ui/lobbyUi.js';
import { PerkDraftUi } from './ui/perkDraftUi.js';
import { ShopUi } from './ui/shopUi.js';
import { TalentTreeUi } from './ui/talentTreeUi.js';
import { TopNavBar } from './ui/topNavBar.js';

class GameClientApp {
  private readonly canvas: HTMLCanvasElement;
  private readonly uiRoot: HTMLElement;
  private readonly inputManager: InputManager;
  private readonly metaStore = new MetaStore();
  private readonly prediction = new ClientPrediction();
  private readonly interpolator = new EntityInterpolator();
  private readonly renderer: GameRenderer;
  private readonly soundEngine = new SoundEngine();
  private readonly lobbyUi: LobbyUi;
  private readonly topNavBar: TopNavBar;
  private readonly authModal: AuthModal;
  private readonly shopUi: ShopUi;
  private readonly battlePassUi: BattlePassUi;
  private readonly talentTreeUi: TalentTreeUi;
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
  private rafId: number | null = null;
  private destroyed = false;
  private readonly unsubscribeMeta: () => void;
  private readonly onPointerDownUnlock: () => void;
  private readonly onKeyDownShortcut: (e: KeyboardEvent) => void;

  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
    const uiRoot = document.getElementById('ui-root') as HTMLElement | null;
    if (!canvas || !uiRoot) {
      throw new Error('Missing #game-canvas or #ui-root elements');
    }

    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.renderer = new GameRenderer(this.canvas);
    this.inputManager = new InputManager(this.canvas, () =>
      this.renderer.getCssViewport()
    );

    this.authModal = new AuthModal(this.uiRoot, this.metaStore);

    this.topNavBar = new TopNavBar(this.uiRoot, this.metaStore, {
      onOpenAuthModal: (mode) => this.authModal.open(mode),
      onOpenShop: () => this.shopUi.show(),
      onOpenBattlePass: () => this.battlePassUi.show(),
      onOpenTalents: () => this.talentTreeUi.show(),
    });

    this.shopUi = new ShopUi(this.uiRoot, this.metaStore, () =>
      this.authModal.open('login')
    );

    this.battlePassUi = new BattlePassUi(this.uiRoot, this.metaStore, () =>
      this.authModal.open('login')
    );

    this.talentTreeUi = new TalentTreeUi(this.uiRoot, this.metaStore, (mode) =>
      this.authModal.open(mode ?? 'register')
    );

    this.lobbyUi = new LobbyUi(
      this.uiRoot,
      ({ name, role }) => {
        this.joinGame(name, role);
      },
      () => this.shopUi.show(),
      () => this.battlePassUi.show(),
      () => this.talentTreeUi.show(),
      (mode) => this.authModal.open(mode ?? 'register')
    );

    this.unsubscribeMeta = this.metaStore.subscribe((state) => {
      this.topNavBar.update(state);
      this.authModal.update(state);
      this.shopUi.update(state);
      this.battlePassUi.update(state);
      this.talentTreeUi.update(state);
      this.lobbyUi.updateAccountStatus(state);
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
    });

    this.hudUi = new HudUi(this.uiRoot, () => this.soundEngine.toggleMuted());
    this.hudUi.hide();

    // Unlock procedural WebAudio engine on first user gesture + M key mute shortcut
    this.onPointerDownUnlock = () => this.soundEngine.unlock();
    this.onKeyDownShortcut = (e: KeyboardEvent) => {
      this.soundEngine.unlock();
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
      if (e.code === 'KeyM' && !e.repeat) {
        this.soundEngine.toggleMuted();
      }
    };
    window.addEventListener('pointerdown', this.onPointerDownUnlock, {
      passive: true,
    });
    window.addEventListener('keydown', this.onKeyDownShortcut);

    this.bossHudUi = new BossHudUi(this.uiRoot);
    this.bossHudUi.hide();

    this.perkDraftUi = new PerkDraftUi(this.uiRoot, (perkId) => {
      this.socket.sendChoosePerk(perkId);
    });
    this.perkDraftUi.hide();

    this.socket = new SocketClient({
      onOpen: () => {
        if (this.pendingJoin) {
          const { name, role } = this.pendingJoin;
          this.pendingJoin = null;
          const guestToken = this.metaStore.getGuestToken() || undefined;
          this.socket.sendJoin(name, role, guestToken);
        }
      },
      onWelcome: (msg) => {
        if (msg.guestToken) {
          this.metaStore.setGuestToken(msg.guestToken);
        }
        this.pendingJoin = null;
        this.roomId = msg.roomId;
        this.inGame = true;
        this.resetGameSession();
        this.lobbyUi.clearError();
        this.lobbyUi.hide();
        this.topNavBar.hide();
        this.authModal.close();
        this.shopUi.hide();
        this.battlePassUi.hide();
        this.talentTreeUi.hide();
        this.hudUi.show();
        this.bossHudUi.show();
        this.perkDraftUi.show();
      },
      onSnapshot: (snapshot) => {
        if (
          snapshot.worldBoss?.runPhase === 'VICTORY_COLLAPSE' &&
          this.lastRunPhase !== 'VICTORY_COLLAPSE'
        ) {
          void this.metaStore.refreshProfile();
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
      onError: (err) => {
        this.pendingJoin = null;
        const text = err.message || err.code || 'Server rejected the request.';
        this.lobbyUi.showError(text);
        if (!this.inGame) {
          this.lobbyUi.show();
          this.topNavBar.show();
        }
      },
      onDisconnect: () => {
        const wasJoining = this.pendingJoin !== null;
        const wasInGame = this.inGame;
        this.inGame = false;
        this.pendingJoin = null;
        this.resetGameSession();
        this.hudUi.hide();
        this.bossHudUi.hide();
        this.perkDraftUi.hide();
        this.lobbyUi.show();
        this.topNavBar.show();
        if (wasJoining) {
          this.lobbyUi.showError(
            'Could not connect to the arena server. Please try again.'
          );
        } else if (wasInGame) {
          this.lobbyUi.showError('Disconnected from the arena server.');
        }
        void this.metaStore.refreshProfile();
      },
    });

    this.socket.connect();
    this.handleAuthRedirectParams();
    void this.metaStore.refreshProfile();
    this.rafId = requestAnimationFrame((now) => this.frameLoop(now));
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('pointerdown', this.onPointerDownUnlock);
    window.removeEventListener('keydown', this.onKeyDownShortcut);
    this.unsubscribeMeta();
    this.socket.disconnect();
    this.inputManager.destroy();
    this.renderer.destroy();
    this.soundEngine.destroy();
    this.hudUi.destroy();
    this.bossHudUi.destroy();
    this.perkDraftUi.destroy();
    this.lobbyUi.destroy();
    this.topNavBar.destroy();
    this.authModal.destroy();
    this.shopUi.destroy();
    this.battlePassUi.destroy();
    this.talentTreeUi.destroy();
  }

  private resetGameSession(): void {
    this.latestMinimap = null;
    this.simAccumulator = 0;
    this.lastRunPhase = null;
    this.inputManager.resetInputs();
    this.prediction.reset();
    this.interpolator.reset();
    this.renderer.resetFeedback();
    this.soundEngine.resetSessionState();
  }

  private handleAuthRedirectParams(): void {
    const params = new URLSearchParams(window.location.search);
    const resetToken = params.get('token');
    const authError = params.get('error');
    if (!resetToken && !authError) return;

    if (resetToken) {
      this.authModal.openResetPassword(resetToken);
    } else if (authError) {
      this.authModal.showError(`Authentication error: ${authError}`);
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

  private joinGame(name: string, role: Role): void {
    this.lobbyUi.clearError();
    const guestToken = this.metaStore.getGuestToken() || undefined;

    if (this.socket.isConnected()) {
      this.pendingJoin = null;
      this.socket.sendJoin(name, role, guestToken);
      return;
    }

    this.pendingJoin = { name, role };
    if (this.socket.isConnecting()) {
      // Wait for existing handshake; onOpen will send pendingJoin
      return;
    }

    this.socket.connect();
  }

  private stepPredictedInputAccumulator(dt: number): void {
    if (!this.inGame || !this.prediction.hasState()) {
      this.simAccumulator = 0;
      return;
    }

    this.simAccumulator = Math.min(this.simAccumulator + dt, TICK_DT * 3);
    const cam = this.renderer.getCameraPosition();
    let subtick = 0;

    while (this.simAccumulator >= TICK_DT) {
      const rawSelf = this.prediction.getRawState();
      if (!rawSelf) break;

      const pos =
        subtick === 0
          ? (this.prediction.peekVisualPosition() ?? rawSelf)
          : rawSelf;

      const input = this.inputManager.sampleInput(pos.x, pos.y, cam.x, cam.y);

      this.prediction.applyLocalInput(input, TICK_DT);
      this.socket.sendInput(input);
      this.simAccumulator -= TICK_DT;
      subtick++;
    }
  }

  private frameLoop(nowMs: number): void {
    if (this.destroyed) return;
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
        viewport: this.renderer.getCssViewport(),
        audioMuted: this.soundEngine.isMuted(),
        nowMs,
      });
      this.bossHudUi.update(view.worldBoss, self);
      this.perkDraftUi.update(self);
    }

    this.rafId = requestAnimationFrame((nextNow) => this.frameLoop(nextNow));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new GameClientApp();
});
