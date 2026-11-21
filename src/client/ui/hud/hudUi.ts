import type { MinimapMessage } from '../../../shared/protocol.js';
import type {
  EnemyNetState,
  MicroEventNetState,
  PlayerNetState,
} from '../../../shared/types.js';
import { FlowHudWidget } from './flowHudWidget.js';
import {
  formatLeaderboardDamage,
  LeaderboardWidget,
  resolveLeaderboardEntries,
} from './leaderboardWidget.js';
import { MicroEventHudWidget } from './microEventHudWidget.js';
import { MinimapWidget } from './minimapWidget.js';
import {
  computePlayerBuffBarPosition,
  PlayerEffectsBar,
  sortDisplayEffects,
} from './playerEffectsBar.js';
import { VitalsHudWidget } from './vitalsHudWidget.js';

export {
  computePlayerBuffBarPosition,
  formatLeaderboardDamage,
  resolveLeaderboardEntries,
  sortDisplayEffects,
};

export interface HudUpdateState {
  self: PlayerNetState | null;
  players: PlayerNetState[];
  enemies: EnemyNetState[];
  minimap?: MinimapMessage | null;
  microEvent?: MicroEventNetState | null;
  rttMs: number;
  roomId: string;
  camera?: { x: number; y: number } | null;
  viewport?: { width: number; height: number } | null;
  audioMuted?: boolean;
  nowMs?: number;
}

export class HudUi {
  private readonly root: HTMLElement;
  private readonly roomInfoEl: HTMLElement;
  private readonly pingEl: HTMLElement;
  private readonly muteBtnEl: HTMLElement;

  private readonly leaderboard: LeaderboardWidget;
  private readonly microEvent: MicroEventHudWidget;
  private readonly minimap: MinimapWidget;
  private readonly flow: FlowHudWidget;
  private readonly effectsBar: PlayerEffectsBar;
  private readonly vitals: VitalsHudWidget;

  private lastRoomId: string | null = null;
  private lastRttMs: number | null = null;
  private lastPingColor = '';
  private lastAudioMuted: boolean | null = null;
  private readonly onMuteClick?: () => void;

  constructor(container: HTMLElement, onToggleMute?: () => boolean) {
    this.root = document.createElement('div');
    this.root.id = 'hud-container';
    this.root.className = 'ui-hud-root';
    Object.assign(this.root.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
      fontFamily: "'Inter', system-ui, sans-serif",
      color: '#e6edf3',
      userSelect: 'none',
      overflow: 'hidden',
      zIndex: '20',
    });

    // Top-Right Panel (Room, Ping, Top 10 Session Damage Leaderboard)
    const topRight = document.createElement('div');
    topRight.id = 'hud-top-right';
    Object.assign(topRight.style, {
      position: 'absolute',
      top: '16px',
      right: '16px',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'flex-end',
      gap: '8px',
      zIndex: '25',
    });

    const statsHeader = document.createElement('div');
    Object.assign(statsHeader.style, {
      display: 'flex',
      alignItems: 'center',
      gap: '12px',
      fontSize: '12px',
      fontWeight: '600',
      background: 'rgba(15, 23, 42, 0.75)',
      padding: '6px 12px',
      borderRadius: '8px',
      border: '1px solid rgba(51, 65, 85, 0.5)',
      backdropFilter: 'blur(4px)',
    });

    this.roomInfoEl = document.createElement('span');
    this.roomInfoEl.textContent = 'Room: --';
    this.pingEl = document.createElement('span');
    this.pingEl.textContent = 'Ping: -- ms';

    this.muteBtnEl = document.createElement('button');
    this.muteBtnEl.id = 'audio-mute-btn';
    this.muteBtnEl.title = 'Toggle Sound [M]';
    this.muteBtnEl.textContent = '🔊 SFX';
    Object.assign(this.muteBtnEl.style, {
      pointerEvents: 'auto',
      cursor: 'pointer',
      background: 'rgba(30, 41, 59, 0.85)',
      color: '#e2e8f0',
      border: '1px solid rgba(56, 189, 248, 0.45)',
      borderRadius: '6px',
      padding: '2px 7px',
      fontSize: '11px',
      fontWeight: '700',
      fontFamily: 'inherit',
    });
    if (onToggleMute) {
      this.onMuteClick = () => {
        const nextMuted = onToggleMute();
        this.updateMuteButton(nextMuted);
      };
      this.muteBtnEl.addEventListener('click', this.onMuteClick);
    }

    statsHeader.appendChild(this.roomInfoEl);
    statsHeader.appendChild(this.pingEl);
    statsHeader.appendChild(this.muteBtnEl);
    topRight.appendChild(statsHeader);

    this.leaderboard = new LeaderboardWidget(topRight);
    this.root.appendChild(topRight);

    // Bottom-Right Panel (Micro-Event Card + Minimap)
    const bottomRight = document.createElement('div');
    bottomRight.id = 'hud-bottom-right';
    Object.assign(bottomRight.style, {
      position: 'absolute',
      bottom: '16px',
      right: '16px',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'flex-end',
      gap: '8px',
      zIndex: '25',
    });

    this.microEvent = new MicroEventHudWidget(bottomRight);
    this.minimap = new MinimapWidget(bottomRight);
    this.root.appendChild(bottomRight);

    // Top-Left Panel (Trinity Flow / Combo Chain & Overdrive Meter)
    this.flow = new FlowHudWidget(this.root);

    // Player-Anchored Buff Bar
    this.effectsBar = new PlayerEffectsBar(this.root);

    // Bottom-Center Vitals (XP, HP, Shield, Cooldowns, Respawn)
    this.vitals = new VitalsHudWidget(this.root);

    container.appendChild(this.root);
  }

  public show(): void {
    this.root.style.display = 'block';
  }

  public hide(): void {
    this.root.style.display = 'none';
    this.effectsBar.hide();
    this.leaderboard.reset();
    this.minimap.reset();
  }

  private updateMuteButton(muted: boolean): void {
    if (this.lastAudioMuted === muted) return;
    this.lastAudioMuted = muted;
    this.muteBtnEl.textContent = muted ? '🔇 MUTED' : '🔊 SFX';
    this.muteBtnEl.style.borderColor = muted
      ? 'rgba(148, 163, 184, 0.45)'
      : 'rgba(56, 189, 248, 0.55)';
    this.muteBtnEl.style.color = muted ? '#94a3b8' : '#e0f2fe';
  }

  public update(state: HudUpdateState): void {
    const roomId = state.roomId || '--';
    if (roomId !== this.lastRoomId) {
      this.roomInfoEl.textContent = `Room: ${roomId}`;
      this.lastRoomId = roomId;
    }

    if (state.rttMs !== this.lastRttMs) {
      this.pingEl.textContent = `Ping: ${state.rttMs} ms`;
      this.lastRttMs = state.rttMs;
      const nextPingColor =
        state.rttMs < 60 ? '#10b981' : state.rttMs < 120 ? '#eab308' : '#ef4444';
      if (nextPingColor !== this.lastPingColor) {
        this.pingEl.style.color = nextPingColor;
        this.lastPingColor = nextPingColor;
      }
    }

    if (state.audioMuted !== undefined) {
      this.updateMuteButton(state.audioMuted);
    }

    this.minimap.update(state, state.nowMs);
    this.leaderboard.update(state);
    this.flow.update(state.self);
    this.microEvent.update(state.microEvent ?? null, state.self);
    this.vitals.update(state.self);
    this.effectsBar.update(state.self, state.camera, state.viewport);
  }

  public destroy(): void {
    if (
      this.onMuteClick &&
      typeof this.muteBtnEl.removeEventListener === 'function'
    ) {
      this.muteBtnEl.removeEventListener('click', this.onMuteClick);
    }
    this.hide();
    if (typeof this.root.remove === 'function') {
      this.root.remove();
    }
  }
}
