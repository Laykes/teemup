import {
  BOSS_CRATER_RADIUS,
  getFlowBonuses,
  getRoleColor,
  MAP_RADIUS,
  MICRO_EVENT_META,
  MIDDLE_RING_RADIUS,
  ROLE_CONFIGS,
  TRINITY_ROLES,
  xpThresholdForLevel,
} from '../../shared/config.js';
import type { MinimapMessage } from '../../shared/protocol.js';
import type {
  ActiveStatusEffectNetState,
  EnemyNetState,
  MicroEventNetState,
  PlayerNetState,
  Role,
  StatusEffectType,
} from '../../shared/types.js';

const EFFECT_DISPLAY_ORDER: Record<StatusEffectType, number> = {
  OVERCHARGE: 0,
  HASTE: 1,
  CDR: 2,
  SHIELD: 3,
  SLOW: 4,
  MARK: 5,
  TAUNT: 6,
  STUN: 7,
};

const EFFECT_STYLES: Record<
  string,
  { border: string; color: string; icon: string }
> = {
  OVERCHARGE: { border: '#00ff88', color: '#00ff88', icon: '⚡' },
  HASTE: { border: '#4ade80', color: '#86efac', icon: '»' },
  CDR: { border: '#bef264', color: '#ecfccb', icon: '⏱' },
  SHIELD: { border: '#00a8ff', color: '#bae6fd', icon: '🛡' },
  SLOW: { border: '#22d3ee', color: '#67e8f9', icon: '❄' },
  MARK: { border: '#bf5af2', color: '#e9d5ff', icon: '⌖' },
  TAUNT: { border: '#f43f5e', color: '#fda4af', icon: '⚔' },
  STUN: { border: '#f59e0b', color: '#fde047', icon: '★' },
};

/** Orders temporary combat buffs (Overcharge, Haste, CDR) consistently before debuffs. */
export function sortDisplayEffects(
  effects: readonly ActiveStatusEffectNetState[]
): ActiveStatusEffectNetState[] {
  return [...effects].sort(
    (a, b) =>
      (EFFECT_DISPLAY_ORDER[a.type] ?? 99) -
      (EFFECT_DISPLAY_ORDER[b.type] ?? 99)
  );
}

/** Computes viewport-clamped screen coordinates directly beneath the local player orb. */
export function computePlayerBuffBarPosition(
  self: Pick<PlayerNetState, 'x' | 'y' | 'radius'>,
  camera?: { x: number; y: number } | null,
  viewport?: { width: number; height: number } | null
): { left: number; top: number } {
  const viewW =
    viewport?.width ??
    (typeof window !== 'undefined' ? window.innerWidth : 1280);
  const viewH =
    viewport?.height ??
    (typeof window !== 'undefined' ? window.innerHeight : 720);
  const camX = camera?.x ?? self.x;
  const camY = camera?.y ?? self.y;
  const rawLeft = viewW / 2 + (self.x - camX);
  const rawTop = viewH / 2 + (self.y - camY) + self.radius + 24;
  const minLeft = Math.min(90, viewW / 2);
  const maxLeft = Math.max(minLeft, viewW - minLeft);
  const minTop = Math.min(80, viewH / 2);
  const maxTop = Math.max(minTop, viewH - 210);
  return {
    left: Math.max(minLeft, Math.min(maxLeft, rawLeft)),
    top: Math.max(minTop, Math.min(maxTop, rawTop)),
  };
}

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
}

export class HudUi {
  private readonly root: HTMLElement;

  private readonly roomInfoEl: HTMLElement;
  private readonly pingEl: HTMLElement;
  private readonly muteBtnEl: HTMLElement;
  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D;

  private readonly microEventPanelEl: HTMLElement;
  private readonly microEventTitleEl: HTMLElement;
  private readonly microEventTimerEl: HTMLElement;
  private readonly microEventProgressFillEl: HTMLElement;
  private readonly microEventProgressTextEl: HTMLElement;
  private readonly microEventMetaEl: HTMLElement;

  private readonly flowPanelEl: HTMLElement;
  private readonly flowTierBadgeEl: HTMLElement;
  private readonly flowChainCountEl: HTMLElement;
  private readonly flowBonusEl: HTMLElement;
  private readonly flowMeterFillEl: HTMLElement;
  private readonly flowMeterLabelEl: HTMLElement;
  private readonly flowTimerFillEl: HTMLElement;
  private readonly trinityPips: Record<Role, HTMLElement>;
  private readonly trinityStatusEl: HTMLElement;

  private readonly xpBarFill: HTMLElement;
  private readonly xpTextEl: HTMLElement;
  private readonly hpBarFill: HTMLElement;
  private readonly shieldBarFill: HTMLElement;
  private readonly hpTextEl: HTMLElement;
  private readonly effectsContainer: HTMLElement;

  private readonly cd1NameEl: HTMLElement;
  private readonly cd1Overlay: HTMLElement;
  private readonly cd1Text: HTMLElement;

  private readonly cd2NameEl: HTMLElement;
  private readonly cd2Overlay: HTMLElement;
  private readonly cd2Text: HTMLElement;

  private readonly respawnBanner: HTMLElement;
  private readonly respawnTimerEl: HTMLElement;

  private lastEffectsSignature = '';
  private lastEffectsLeft = '';
  private lastEffectsTop = '';
  private lastFlowSignature = '';
  private lastMicroEventSignature = '';

  constructor(container: HTMLElement, onToggleMute?: () => boolean) {
    this.root = document.createElement('div');
    this.root.id = 'hud-container';
    Object.assign(this.root.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
      fontFamily: "'Inter', system-ui, sans-serif",
      color: '#e6edf3',
      userSelect: 'none',
      overflow: 'hidden',
    });

    // Top-Right Panel (Room, Ping, Minimap)
    const topRight = document.createElement('div');
    Object.assign(topRight.style, {
      position: 'absolute',
      top: '16px',
      right: '16px',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'flex-end',
      gap: '8px',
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
      this.muteBtnEl.addEventListener('click', () => {
        const nextMuted = onToggleMute();
        this.updateMuteButton(nextMuted);
      });
    }

    statsHeader.appendChild(this.roomInfoEl);
    statsHeader.appendChild(this.pingEl);
    statsHeader.appendChild(this.muteBtnEl);
    topRight.appendChild(statsHeader);

    const minimapWrap = document.createElement('div');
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
    this.minimapCanvas = document.createElement('canvas');
    this.minimapCanvas.width = 150;
    this.minimapCanvas.height = 150;
    const mCtx = this.minimapCanvas.getContext('2d');
    if (!mCtx) {
      throw new Error('Failed to create minimap 2D context');
    }
    this.minimapCtx = mCtx;
    minimapWrap.appendChild(this.minimapCanvas);
    topRight.appendChild(minimapWrap);

    // Dynamic Arena Micro-Event Card
    this.microEventPanelEl = document.createElement('div');
    this.microEventPanelEl.id = 'micro-event-panel';
    Object.assign(this.microEventPanelEl.style, {
      display: 'none',
      flexDirection: 'column',
      gap: '5px',
      width: '216px',
      padding: '8px 10px',
      background: 'rgba(10, 15, 28, 0.88)',
      border: '1.5px solid #22d3ee',
      borderRadius: '10px',
      backdropFilter: 'blur(6px)',
      boxShadow: '0 0 18px rgba(34, 211, 238, 0.28), 0 4px 16px rgba(0, 0, 0, 0.5)',
    });

    const microHeaderRow = document.createElement('div');
    Object.assign(microHeaderRow.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: '6px',
    });

    this.microEventTitleEl = document.createElement('span');
    this.microEventTitleEl.id = 'micro-event-title';
    Object.assign(this.microEventTitleEl.style, {
      fontSize: '11px',
      fontWeight: '900',
      letterSpacing: '0.06em',
      color: '#22d3ee',
      textTransform: 'uppercase',
    });

    this.microEventTimerEl = document.createElement('span');
    this.microEventTimerEl.id = 'micro-event-timer';
    Object.assign(this.microEventTimerEl.style, {
      fontSize: '11px',
      fontWeight: '900',
      color: '#fde047',
      fontVariantNumeric: 'tabular-nums',
    });

    microHeaderRow.appendChild(this.microEventTitleEl);
    microHeaderRow.appendChild(this.microEventTimerEl);
    this.microEventPanelEl.appendChild(microHeaderRow);

    const microTrack = document.createElement('div');
    Object.assign(microTrack.style, {
      position: 'relative',
      width: '100%',
      height: '13px',
      background: 'rgba(15, 23, 42, 0.92)',
      borderRadius: '4px',
      border: '1px solid rgba(71, 85, 105, 0.75)',
      overflow: 'hidden',
    });

    this.microEventProgressFillEl = document.createElement('div');
    Object.assign(this.microEventProgressFillEl.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      bottom: '0',
      width: '0%',
      background: 'linear-gradient(90deg, #06b6d4 0%, #fbbf24 100%)',
      transition: 'width 0.08s linear',
    });
    microTrack.appendChild(this.microEventProgressFillEl);

    this.microEventProgressTextEl = document.createElement('div');
    this.microEventProgressTextEl.id = 'micro-event-status';
    Object.assign(this.microEventProgressTextEl.style, {
      position: 'absolute',
      inset: '0',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '9px',
      fontWeight: '800',
      letterSpacing: '0.04em',
      color: '#ffffff',
      textShadow: '0 1px 2px rgba(0, 0, 0, 0.95)',
    });
    microTrack.appendChild(this.microEventProgressTextEl);
    this.microEventPanelEl.appendChild(microTrack);

    this.microEventMetaEl = document.createElement('div');
    this.microEventMetaEl.id = 'micro-event-meta';
    Object.assign(this.microEventMetaEl.style, {
      fontSize: '10px',
      fontWeight: '700',
      color: '#cbd5e1',
      lineHeight: '1.25',
    });
    this.microEventPanelEl.appendChild(this.microEventMetaEl);

    topRight.appendChild(this.microEventPanelEl);
    this.root.appendChild(topRight);

    // Top-Left Panel (Trinity Flow / Combo Chain & Overdrive Meter)
    this.flowPanelEl = document.createElement('div');
    this.flowPanelEl.id = 'flow-hud-panel';
    Object.assign(this.flowPanelEl.style, {
      position: 'absolute',
      top: '16px',
      left: '16px',
      width: '238px',
      padding: '10px 12px',
      background: 'rgba(10, 15, 28, 0.8)',
      border: '1px solid rgba(51, 65, 85, 0.6)',
      borderRadius: '10px',
      backdropFilter: 'blur(6px)',
      boxShadow: '0 4px 16px rgba(0, 0, 0, 0.45)',
      display: 'flex',
      flexDirection: 'column',
      gap: '6px',
      opacity: '0.62',
      transition: 'opacity 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease',
      zIndex: '35',
    });

    const flowHeaderRow = document.createElement('div');
    Object.assign(flowHeaderRow.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: '8px',
    });

    this.flowTierBadgeEl = document.createElement('span');
    this.flowTierBadgeEl.id = 'flow-tier-badge';
    this.flowTierBadgeEl.textContent = 'TRINITY FLOW';
    Object.assign(this.flowTierBadgeEl.style, {
      fontSize: '12px',
      fontWeight: '900',
      letterSpacing: '0.07em',
      color: '#94a3b8',
    });

    this.flowChainCountEl = document.createElement('span');
    this.flowChainCountEl.id = 'flow-chain-count';
    this.flowChainCountEl.textContent = 'CHAIN 0';
    Object.assign(this.flowChainCountEl.style, {
      fontSize: '11px',
      fontWeight: '800',
      color: '#cbd5e1',
      fontVariantNumeric: 'tabular-nums',
    });

    flowHeaderRow.appendChild(this.flowTierBadgeEl);
    flowHeaderRow.appendChild(this.flowChainCountEl);
    this.flowPanelEl.appendChild(flowHeaderRow);

    const meterTrack = document.createElement('div');
    Object.assign(meterTrack.style, {
      position: 'relative',
      width: '100%',
      height: '14px',
      background: 'rgba(15, 23, 42, 0.92)',
      borderRadius: '5px',
      border: '1px solid rgba(51, 65, 85, 0.75)',
      overflow: 'hidden',
    });

    this.flowMeterFillEl = document.createElement('div');
    Object.assign(this.flowMeterFillEl.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      bottom: '0',
      width: '0%',
      background: 'linear-gradient(90deg, #0ea5e9 0%, #38bdf8 100%)',
      transition: 'width 0.08s linear',
    });
    meterTrack.appendChild(this.flowMeterFillEl);

    this.flowMeterLabelEl = document.createElement('div');
    this.flowMeterLabelEl.textContent = 'OVERDRIVE 0%';
    Object.assign(this.flowMeterLabelEl.style, {
      position: 'absolute',
      inset: '0',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '9px',
      fontWeight: '800',
      letterSpacing: '0.06em',
      color: '#f8fafc',
      textShadow: '0 1px 2px rgba(0, 0, 0, 0.95)',
    });
    meterTrack.appendChild(this.flowMeterLabelEl);
    this.flowPanelEl.appendChild(meterTrack);

    const timerTrack = document.createElement('div');
    Object.assign(timerTrack.style, {
      width: '100%',
      height: '4px',
      background: 'rgba(15, 23, 42, 0.85)',
      borderRadius: '3px',
      overflow: 'hidden',
    });

    this.flowTimerFillEl = document.createElement('div');
    Object.assign(this.flowTimerFillEl.style, {
      width: '0%',
      height: '100%',
      background: '#38bdf8',
      transition: 'width 0.06s linear',
    });
    timerTrack.appendChild(this.flowTimerFillEl);
    this.flowPanelEl.appendChild(timerTrack);

    const flowFooterRow = document.createElement('div');
    Object.assign(flowFooterRow.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: '6px',
    });

    const pipsWrap = document.createElement('div');
    Object.assign(pipsWrap.style, {
      display: 'flex',
      gap: '4px',
      alignItems: 'center',
    });

    const makeRolePip = (role: Role): HTMLElement => {
      const pip = document.createElement('span');
      pip.textContent = role;
      Object.assign(pip.style, {
        fontSize: '9px',
        fontWeight: '800',
        padding: '1px 5px',
        borderRadius: '4px',
        border: '1px solid rgba(71, 85, 105, 0.7)',
        color: '#64748b',
        background: 'rgba(15, 23, 42, 0.75)',
      });
      pipsWrap.appendChild(pip);
      return pip;
    };

    this.trinityPips = {
      DD: makeRolePip('DD'),
      TANK: makeRolePip('TANK'),
      HEAL: makeRolePip('HEAL'),
    };

    this.trinityStatusEl = document.createElement('span');
    this.trinityStatusEl.textContent = '';
    Object.assign(this.trinityStatusEl.style, {
      fontSize: '9px',
      fontWeight: '800',
      letterSpacing: '0.04em',
      color: '#94a3b8',
    });

    flowFooterRow.appendChild(pipsWrap);
    flowFooterRow.appendChild(this.trinityStatusEl);
    this.flowPanelEl.appendChild(flowFooterRow);

    this.flowBonusEl = document.createElement('div');
    this.flowBonusEl.textContent = 'Kill • Heal • Taunt/Block for Flow';
    Object.assign(this.flowBonusEl.style, {
      fontSize: '10px',
      fontWeight: '700',
      color: '#94a3b8',
      fontVariantNumeric: 'tabular-nums',
    });
    this.flowPanelEl.appendChild(this.flowBonusEl);

    this.root.appendChild(this.flowPanelEl);

    // Player-Anchored Buff Bar (positioned directly below player orb)
    this.effectsContainer = document.createElement('div');
    this.effectsContainer.id = 'player-effects-bar';
    Object.assign(this.effectsContainer.style, {
      position: 'absolute',
      left: '50%',
      top: '50%',
      transform: 'translateX(-50%)',
      display: 'none',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: '5px',
      maxWidth: '340px',
      pointerEvents: 'none',
      zIndex: '30',
    });
    this.root.appendChild(this.effectsContainer);

    // Bottom-Center Panel (XP, HP, Cooldowns)
    const bottomCenter = document.createElement('div');
    Object.assign(bottomCenter.style, {
      position: 'absolute',
      bottom: '24px',
      left: '50%',
      transform: 'translateX(-50%)',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      gap: '12px',
    });

    const xpWrap = document.createElement('div');
    Object.assign(xpWrap.style, {
      position: 'relative',
      width: '380px',
      height: '16px',
      background: 'rgba(15, 23, 42, 0.85)',
      borderRadius: '5px',
      border: '1px solid #334155',
      overflow: 'hidden',
    });

    this.xpBarFill = document.createElement('div');
    Object.assign(this.xpBarFill.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      bottom: '0',
      width: '0%',
      background: 'linear-gradient(90deg, #0ea5e9 0%, #38bdf8 100%)',
      transition: 'width 0.1s linear',
    });
    xpWrap.appendChild(this.xpBarFill);

    this.xpTextEl = document.createElement('div');
    Object.assign(this.xpTextEl.style, {
      position: 'absolute',
      inset: '0',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '10px',
      fontWeight: '800',
      color: '#e0f2fe',
      textShadow: '0 1px 2px rgba(0, 0, 0, 0.9)',
    });
    xpWrap.appendChild(this.xpTextEl);
    bottomCenter.appendChild(xpWrap);

    const hpWrap = document.createElement('div');
    Object.assign(hpWrap.style, {
      position: 'relative',
      width: '380px',
      height: '24px',
      background: 'rgba(15, 23, 42, 0.85)',
      borderRadius: '6px',
      border: '1px solid #334155',
      overflow: 'hidden',
      boxShadow: '0 4px 12px rgba(0, 0, 0, 0.5)',
    });

    this.hpBarFill = document.createElement('div');
    Object.assign(this.hpBarFill.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      bottom: '0',
      width: '100%',
      background: 'linear-gradient(90deg, #10b981 0%, #059669 100%)',
      transition: 'width 0.1s linear',
    });
    hpWrap.appendChild(this.hpBarFill);

    this.shieldBarFill = document.createElement('div');
    Object.assign(this.shieldBarFill.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      bottom: '0',
      width: '0%',
      background: 'rgba(0, 168, 255, 0.55)',
      transition: 'width 0.1s linear',
    });
    hpWrap.appendChild(this.shieldBarFill);

    this.hpTextEl = document.createElement('div');
    Object.assign(this.hpTextEl.style, {
      position: 'absolute',
      inset: '0',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '12px',
      fontWeight: '800',
      color: '#ffffff',
      textShadow: '0 1px 3px rgba(0, 0, 0, 0.8)',
    });
    hpWrap.appendChild(this.hpTextEl);
    bottomCenter.appendChild(hpWrap);

    const cdsWrap = document.createElement('div');
    Object.assign(cdsWrap.style, {
      display: 'flex',
      gap: '16px',
    });

    const createCdBox = (slotLabel: string) => {
      const box = document.createElement('div');
      Object.assign(box.style, {
        position: 'relative',
        width: '182px',
        height: '48px',
        background: 'rgba(15, 23, 42, 0.85)',
        border: '1px solid #334155',
        borderRadius: '8px',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        padding: '0 12px',
      });

      const overlay = document.createElement('div');
      Object.assign(overlay.style, {
        position: 'absolute',
        top: '0',
        left: '0',
        right: '0',
        bottom: '0',
        background: 'rgba(0, 0, 0, 0.65)',
        transformOrigin: 'bottom',
        transform: 'scaleY(0)',
        transition: 'transform 0.05s linear',
      });
      box.appendChild(overlay);

      const label = document.createElement('div');
      label.textContent = slotLabel;
      Object.assign(label.style, {
        position: 'relative',
        fontSize: '10px',
        fontWeight: '700',
        color: '#94a3b8',
        zIndex: '1',
      });
      box.appendChild(label);

      const nameEl = document.createElement('div');
      Object.assign(nameEl.style, {
        position: 'relative',
        fontSize: '12px',
        fontWeight: '700',
        color: '#ffffff',
        zIndex: '1',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      });
      box.appendChild(nameEl);

      const timerEl = document.createElement('div');
      Object.assign(timerEl.style, {
        position: 'absolute',
        right: '10px',
        top: '50%',
        transform: 'translateY(-50%)',
        fontSize: '14px',
        fontWeight: '800',
        color: '#ff2a55',
        zIndex: '2',
      });
      box.appendChild(timerEl);

      return { box, overlay, nameEl, timerEl };
    };

    const cd1 = createCdBox('[LMB] ABILITY 1');
    this.cd1NameEl = cd1.nameEl;
    this.cd1Overlay = cd1.overlay;
    this.cd1Text = cd1.timerEl;
    cdsWrap.appendChild(cd1.box);

    const cd2 = createCdBox('[RMB / SPACE] ABILITY 2');
    this.cd2NameEl = cd2.nameEl;
    this.cd2Overlay = cd2.overlay;
    this.cd2Text = cd2.timerEl;
    cdsWrap.appendChild(cd2.box);

    bottomCenter.appendChild(cdsWrap);
    this.root.appendChild(bottomCenter);

    // Center Respawn Banner
    this.respawnBanner = document.createElement('div');
    Object.assign(this.respawnBanner.style, {
      position: 'absolute',
      top: '40%',
      left: '50%',
      transform: 'translate(-50%, -50%)',
      background: 'rgba(15, 23, 42, 0.92)',
      border: '2px solid #ff2a55',
      borderRadius: '12px',
      padding: '24px 48px',
      textAlign: 'center',
      boxShadow: '0 0 30px rgba(255, 42, 85, 0.35)',
      display: 'none',
      zIndex: '50',
    });

    const respawnTitle = document.createElement('div');
    respawnTitle.textContent = 'ELIMINATED';
    Object.assign(respawnTitle.style, {
      fontSize: '24px',
      fontWeight: '900',
      color: '#ff2a55',
      letterSpacing: '2px',
      marginBottom: '8px',
    });
    this.respawnBanner.appendChild(respawnTitle);

    this.respawnTimerEl = document.createElement('div');
    Object.assign(this.respawnTimerEl.style, {
      fontSize: '15px',
      fontWeight: '600',
      color: '#e2e8f0',
    });
    this.respawnBanner.appendChild(this.respawnTimerEl);
    this.root.appendChild(this.respawnBanner);

    container.appendChild(this.root);
  }

  public show(): void {
    this.root.style.display = 'block';
  }

  public hide(): void {
    this.root.style.display = 'none';
    this.hidePlayerEffects();
  }

  private hidePlayerEffects(): void {
    this.effectsContainer.style.display = 'none';
    this.lastEffectsLeft = '';
    this.lastEffectsTop = '';
    if (this.lastEffectsSignature !== '') {
      this.effectsContainer.innerHTML = '';
      this.lastEffectsSignature = '';
    }
  }

  private updateMuteButton(muted: boolean): void {
    this.muteBtnEl.textContent = muted ? '🔇 MUTED' : '🔊 SFX';
    this.muteBtnEl.style.borderColor = muted
      ? 'rgba(148, 163, 184, 0.45)'
      : 'rgba(56, 189, 248, 0.55)';
    this.muteBtnEl.style.color = muted ? '#94a3b8' : '#e0f2fe';
  }

  private updateFlowHud(self: PlayerNetState | null): void {
    const flow = self && !self.dead ? self.flow : undefined;
    if (!flow) {
      if (this.lastFlowSignature !== 'hidden') {
        this.flowPanelEl.style.opacity = '0.45';
        this.flowTierBadgeEl.textContent = 'TRINITY FLOW';
        this.flowTierBadgeEl.style.color = '#94a3b8';
        this.flowChainCountEl.textContent = 'CHAIN 0';
        this.flowMeterFillEl.style.width = '0%';
        this.flowMeterLabelEl.textContent = 'OVERDRIVE 0%';
        this.flowTimerFillEl.style.width = '0%';
        this.flowBonusEl.textContent = 'Kill • Heal • Taunt/Block for Flow';
        this.trinityStatusEl.textContent = '';
        this.flowPanelEl.style.borderColor = 'rgba(51, 65, 85, 0.6)';
        this.flowPanelEl.style.boxShadow = '0 4px 16px rgba(0, 0, 0, 0.45)';
        for (const role of TRINITY_ROLES) {
          this.trinityPips[role].style.color = '#64748b';
          this.trinityPips[role].style.borderColor = 'rgba(71, 85, 105, 0.7)';
          this.trinityPips[role].style.background = 'rgba(15, 23, 42, 0.75)';
        }
        this.lastFlowSignature = 'hidden';
      }
      return;
    }

    const isOverdrive = flow.overdriveRemaining > 0;
    const isTrinityReady = flow.trinityRoles.length >= TRINITY_ROLES.length;
    const bonuses = getFlowBonuses(flow.chain, isOverdrive);

    const sig = [
      flow.chain,
      flow.tier,
      Math.round(flow.meter),
      flow.timerRemaining.toFixed(1),
      flow.overdriveRemaining.toFixed(1),
      flow.trinityActive ? 1 : 0,
      flow.trinityRoles.join(','),
    ].join('|');

    if (sig === this.lastFlowSignature) return;
    this.lastFlowSignature = sig;

    const isActive = flow.chain > 0 || isOverdrive;
    this.flowPanelEl.style.opacity = isActive ? '1' : '0.62';

    let accent = '#38bdf8';
    let badgeText = 'TRINITY FLOW';
    let meterGradient = 'linear-gradient(90deg, #0ea5e9 0%, #38bdf8 100%)';

    if (isOverdrive && flow.trinityActive) {
      accent = '#00ff88';
      badgeText = '✦ TRINITY OVERDRIVE';
      meterGradient =
        'linear-gradient(90deg, #ff2a55 0%, #00a8ff 50%, #00ff88 100%)';
    } else if (isOverdrive) {
      accent = '#f59e0b';
      badgeText = '⚡ OVERDRIVE';
      meterGradient = 'linear-gradient(90deg, #f59e0b 0%, #fde047 100%)';
    } else if (flow.tier === 3) {
      accent = '#e879f9';
      badgeText = 'FLOW x10';
      meterGradient = 'linear-gradient(90deg, #c084fc 0%, #f472b6 100%)';
    } else if (flow.tier === 2) {
      accent = '#38bdf8';
      badgeText = 'FLOW x5';
      meterGradient = 'linear-gradient(90deg, #0284c7 0%, #38bdf8 100%)';
    } else if (flow.tier === 1) {
      accent = '#60a5fa';
      badgeText = 'FLOW x1';
      meterGradient = 'linear-gradient(90deg, #2563eb 0%, #60a5fa 100%)';
    }

    this.flowTierBadgeEl.textContent = badgeText;
    this.flowTierBadgeEl.style.color = isActive ? accent : '#94a3b8';
    this.flowChainCountEl.textContent = `CHAIN ${flow.chain}`;
    this.flowChainCountEl.style.color = isActive ? '#f8fafc' : '#94a3b8';

    this.flowPanelEl.style.borderColor = isActive
      ? accent
      : 'rgba(51, 65, 85, 0.6)';
    this.flowPanelEl.style.boxShadow = isOverdrive
      ? `0 0 22px ${accent}55, 0 4px 16px rgba(0, 0, 0, 0.55)`
      : isActive
        ? `0 0 12px ${accent}33, 0 4px 16px rgba(0, 0, 0, 0.45)`
        : '0 4px 16px rgba(0, 0, 0, 0.45)';

    if (isOverdrive) {
      const pct = Math.max(
        0,
        Math.min(
          100,
          (flow.overdriveRemaining / Math.max(0.1, flow.overdriveDuration)) * 100
        )
      );
      this.flowMeterFillEl.style.width = `${pct.toFixed(1)}%`;
      this.flowMeterFillEl.style.background = meterGradient;
      this.flowMeterLabelEl.textContent = `${flow.trinityActive ? 'TEAM OVERDRIVE' : 'OVERDRIVE'} ${flow.overdriveRemaining.toFixed(1)}s`;
      this.flowTimerFillEl.style.width = '100%';
      this.flowTimerFillEl.style.background = accent;
    } else {
      const meterPct = Math.max(0, Math.min(100, flow.meter));
      this.flowMeterFillEl.style.width = `${meterPct.toFixed(1)}%`;
      this.flowMeterFillEl.style.background = meterGradient;
      this.flowMeterLabelEl.textContent = `OVERDRIVE ${Math.round(meterPct)}%`;

      const timerPct =
        flow.timerDuration > 0
          ? Math.max(0, Math.min(100, (flow.timerRemaining / flow.timerDuration) * 100))
          : 0;
      this.flowTimerFillEl.style.width = `${timerPct.toFixed(1)}%`;
      this.flowTimerFillEl.style.background =
        timerPct < 30 && flow.chain > 0 ? '#ff2a55' : accent;
    }

    for (const role of TRINITY_ROLES) {
      const pip = this.trinityPips[role];
      const lit = flow.trinityRoles.includes(role);
      const roleColor = getRoleColor(role);
      pip.style.color = lit ? '#ffffff' : '#64748b';
      pip.style.borderColor = lit ? roleColor : 'rgba(71, 85, 105, 0.7)';
      pip.style.background = lit ? `${roleColor}33` : 'rgba(15, 23, 42, 0.75)';
    }

    this.trinityStatusEl.textContent = flow.trinityActive
      ? 'TEAM BOOST'
      : isTrinityReady
        ? 'TRINITY READY'
        : `${flow.trinityRoles.length}/3 TRINITY`;
    this.trinityStatusEl.style.color =
      flow.trinityActive || isTrinityReady ? '#00ff88' : '#94a3b8';

    if (isActive) {
      const magPct = Math.round((bonuses.orbMagnetRadiusMul - 1) * 100);
      const hastePct = Math.round((bonuses.attackSpeedMul - 1) * 100);
      const movePct = Math.round((bonuses.moveSpeedMul - 1) * 100);
      this.flowBonusEl.textContent = `MAGNET +${magPct}%  •  HASTE +${hastePct}%  •  SPD +${movePct}%`;
      this.flowBonusEl.style.color = isOverdrive ? '#fef08a' : '#bae6fd';
    } else {
      this.flowBonusEl.textContent = 'Kill • Heal • Taunt/Block for Flow';
      this.flowBonusEl.style.color = '#94a3b8';
    }
  }

  public update(state: HudUpdateState): void {
    this.roomInfoEl.textContent = `Room: ${state.roomId || '--'}`;
    this.pingEl.textContent = `Ping: ${state.rttMs} ms`;
    if (state.audioMuted !== undefined) {
      this.updateMuteButton(state.audioMuted);
    }
    if (state.rttMs < 60) {
      this.pingEl.style.color = '#10b981';
    } else if (state.rttMs < 120) {
      this.pingEl.style.color = '#eab308';
    } else {
      this.pingEl.style.color = '#ef4444';
    }

    this.drawMinimap(state);
    this.updateFlowHud(state.self);
    this.updateMicroEventHud(state.microEvent ?? null, state.self);

    const self = state.self;
    if (!self) {
      this.respawnBanner.style.display = 'none';
      this.hidePlayerEffects();
      return;
    }

    if (self.dead) {
      this.respawnBanner.style.display = 'block';
      this.respawnTimerEl.textContent = `Respawn in ${self.respawnRemaining.toFixed(1)}s...`;
    } else {
      this.respawnBanner.style.display = 'none';
    }

    const hpRatio = Math.max(0, Math.min(1, self.hp / self.maxHp));
    this.hpBarFill.style.width = `${hpRatio * 100}%`;
    const shieldRatio = Math.min(1, self.shield / self.maxHp);
    this.shieldBarFill.style.width = `${shieldRatio * 100}%`;

    const shieldText = self.shield > 0 ? ` (+${Math.round(self.shield)})` : '';
    this.hpTextEl.textContent = `${Math.round(self.hp)} / ${self.maxHp}${shieldText}`;

    const prevThreshold = xpThresholdForLevel(self.level);
    const bracketSpan = Math.max(1, self.xpToNext - prevThreshold);
    const xpInBracket = Math.max(0, self.xp - prevThreshold);
    const xpRatio = Math.max(0, Math.min(1, xpInBracket / bracketSpan));
    this.xpBarFill.style.width = `${xpRatio * 100}%`;
    this.xpTextEl.textContent = `LVL ${self.level}  •  ${Math.round(self.xp)} / ${self.xpToNext} XP`;

    const cfg = ROLE_CONFIGS[self.role];
    if (cfg) {
      this.cd1NameEl.textContent = cfg.ability1.name;
      this.cd2NameEl.textContent = cfg.ability2.name;
    }

    if (self.cd1Remaining > 0 && self.cd1Total > 0) {
      const frac = Math.max(0, Math.min(1, self.cd1Remaining / self.cd1Total));
      this.cd1Overlay.style.transform = `scaleY(${frac})`;
      this.cd1Text.textContent = `${self.cd1Remaining.toFixed(1)}s`;
    } else {
      this.cd1Overlay.style.transform = 'scaleY(0)';
      this.cd1Text.textContent = '';
    }

    if (self.cd2Remaining > 0 && self.cd2Total > 0) {
      const frac = Math.max(0, Math.min(1, self.cd2Remaining / self.cd2Total));
      this.cd2Overlay.style.transform = `scaleY(${frac})`;
      this.cd2Text.textContent = `${self.cd2Remaining.toFixed(1)}s`;
    } else {
      this.cd2Overlay.style.transform = 'scaleY(0)';
      this.cd2Text.textContent = '';
    }

    if (self.dead || !self.effects || self.effects.length === 0) {
      this.hidePlayerEffects();
      return;
    }

    const pos = computePlayerBuffBarPosition(
      self,
      state.camera,
      state.viewport
    );
    const nextLeft = `${pos.left.toFixed(1)}px`;
    const nextTop = `${pos.top.toFixed(1)}px`;
    if (nextLeft !== this.lastEffectsLeft) {
      this.effectsContainer.style.left = nextLeft;
      this.lastEffectsLeft = nextLeft;
    }
    if (nextTop !== this.lastEffectsTop) {
      this.effectsContainer.style.top = nextTop;
      this.lastEffectsTop = nextTop;
    }
    this.effectsContainer.style.display = 'flex';

    const ordered = sortDisplayEffects(self.effects);
    const sig = ordered
      .map((eff) => `${eff.type}:${eff.stacks}:${eff.remaining.toFixed(1)}`)
      .join('|');
    if (sig === this.lastEffectsSignature) {
      return;
    }
    this.lastEffectsSignature = sig;
    this.effectsContainer.innerHTML = '';

    for (const eff of ordered) {
      const style = EFFECT_STYLES[eff.type] ?? {
        border: '#00a8ff',
        color: '#a0e0ff',
        icon: '•',
      };
      const badge = document.createElement('span');
      const stackText = eff.stacks > 1 ? ` x${eff.stacks}` : '';
      badge.textContent = `${style.icon} ${eff.type}${stackText} (${eff.remaining.toFixed(1)}s)`;
      Object.assign(badge.style, {
        fontSize: '10px',
        fontWeight: '800',
        padding: '2px 7px',
        borderRadius: '5px',
        background: 'rgba(7, 10, 18, 0.84)',
        border: `1px solid ${style.border}`,
        color: style.color,
        boxShadow: `0 2px 8px rgba(0, 0, 0, 0.65), 0 0 8px ${style.border}33`,
        whiteSpace: 'nowrap',
        fontVariantNumeric: 'tabular-nums',
      });
      this.effectsContainer.appendChild(badge);
    }
  }

  private updateMicroEventHud(
    microEvent: MicroEventNetState | null,
    self: PlayerNetState | null
  ): void {
    if (!microEvent) {
      if (this.lastMicroEventSignature !== 'none') {
        this.microEventPanelEl.style.display = 'none';
        this.lastMicroEventSignature = 'none';
      }
      return;
    }

    const dist =
      self && !self.dead
        ? Math.round(Math.hypot(microEvent.x - self.x, microEvent.y - self.y))
        : null;
    const sig = [
      microEvent.id,
      microEvent.phase,
      microEvent.remaining.toFixed(1),
      Math.round(microEvent.progress * 100),
      microEvent.killsCount ?? '',
      microEvent.playersInside ?? '',
      microEvent.holdRemaining?.toFixed(1) ?? '',
      microEvent.targetHp ?? '',
      dist !== null ? Math.round(dist / 25) : '',
    ].join('|');

    if (sig === this.lastMicroEventSignature) return;
    this.lastMicroEventSignature = sig;

    const meta = MICRO_EVENT_META[microEvent.kind];
    const isCompleted = microEvent.phase === 'COMPLETED';
    const isFailed = microEvent.phase === 'FAILED';
    const accent = isCompleted
      ? '#fde047'
      : isFailed
        ? '#94a3b8'
        : meta.color;

    this.microEventPanelEl.style.display = 'flex';
    this.microEventPanelEl.style.borderColor = accent;
    this.microEventPanelEl.style.boxShadow = isFailed
      ? '0 4px 14px rgba(0, 0, 0, 0.45)'
      : `0 0 18px ${accent}44, 0 4px 16px rgba(0, 0, 0, 0.55)`;

    this.microEventTitleEl.textContent = `${meta.icon} ${microEvent.title}`;
    this.microEventTitleEl.style.color = accent;

    if (isCompleted) {
      this.microEventTimerEl.textContent = 'CLEARED!';
      this.microEventTimerEl.style.color = '#fde047';
      this.microEventProgressFillEl.style.width = '100%';
      this.microEventProgressFillEl.style.background =
        'linear-gradient(90deg, #10b981 0%, #fde047 100%)';
      this.microEventProgressTextEl.textContent = 'EVENT COMPLETE';
      this.microEventMetaEl.textContent =
        microEvent.rewardText ?? microEvent.subtitle;
      this.microEventMetaEl.style.color = '#fef08a';
      return;
    }

    if (isFailed) {
      this.microEventTimerEl.textContent = 'ENDED';
      this.microEventTimerEl.style.color = '#94a3b8';
      this.microEventProgressFillEl.style.width = '0%';
      this.microEventProgressTextEl.textContent = 'MISSED';
      this.microEventMetaEl.textContent =
        microEvent.rewardText ?? microEvent.subtitle;
      this.microEventMetaEl.style.color = '#94a3b8';
      return;
    }

    this.microEventTimerEl.textContent = `${microEvent.remaining.toFixed(1)}s`;
    this.microEventTimerEl.style.color =
      microEvent.remaining <= 5 ? '#ff2a55' : '#fde047';

    const distTag = dist !== null ? ` • ${dist}m` : '';

    if (microEvent.kind === 'RIFT_RUNNER') {
      const hpPct =
        microEvent.targetMaxHp && microEvent.targetMaxHp > 0
          ? Math.max(
              0,
              Math.min(
                100,
                ((microEvent.targetHp ?? 0) / microEvent.targetMaxHp) * 100
              )
            )
          : 100;
      this.microEventProgressFillEl.style.width = `${hpPct.toFixed(1)}%`;
      this.microEventProgressFillEl.style.background =
        'linear-gradient(90deg, #06b6d4 0%, #fbbf24 100%)';
      this.microEventProgressTextEl.textContent = `HP ${microEvent.targetHp ?? 0} / ${microEvent.targetMaxHp ?? 0}`;
      this.microEventMetaEl.textContent = `XP Fountain + Free Perk${distTag}`;
      this.microEventMetaEl.style.color = '#bae6fd';
    } else if (microEvent.kind === 'SWARM_FRENZY') {
      const remainPct =
        microEvent.duration > 0
          ? Math.max(
              0,
              Math.min(100, (microEvent.remaining / microEvent.duration) * 100)
            )
          : 0;
      this.microEventProgressFillEl.style.width = `${remainPct.toFixed(1)}%`;
      this.microEventProgressFillEl.style.background =
        'linear-gradient(90deg, #f59e0b 0%, #e879f9 100%)';
      this.microEventProgressTextEl.textContent = `${microEvent.xpMultiplier ?? 2}× XP • ${microEvent.killsCount ?? 0} SLAIN`;
      this.microEventMetaEl.textContent = `AoE Swarm Waves${distTag}`;
      this.microEventMetaEl.style.color = '#fde68a';
    } else {
      // OVERCHARGE_SHRINE
      const pct = Math.max(0, Math.min(100, microEvent.progress * 100));
      const inside = microEvent.playersInside ?? 0;
      const holdLeft = (microEvent.holdRemaining ?? 0).toFixed(1);
      this.microEventProgressFillEl.style.width = `${pct.toFixed(1)}%`;
      this.microEventProgressFillEl.style.background =
        'linear-gradient(90deg, #00ff88 0%, #38bdf8 100%)';
      this.microEventProgressTextEl.textContent =
        inside > 0
          ? `HOLD ${holdLeft}s • ${inside} INSIDE`
          : `ENTER RING (${holdLeft}s)`;
      this.microEventMetaEl.textContent = `Team Buff + Epic Perk${distTag}`;
      this.microEventMetaEl.style.color = '#bbf7d0';
    }
  }

  private drawMinimap(state: HudUpdateState): void {
    const ctx = this.minimapCtx;
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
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

    // Active Micro-Event zone footprint (drawn underneath entity dots for readability)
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

    // High-stakes Micro-Event radar ping & glowing beacon rendered prominently above other dots
    if (activeEvent) {
      const mx = cx + activeEvent.x * scale;
      const my = cy + activeEvent.y * scale;
      const meta = MICRO_EVENT_META[activeEvent.kind];
      const nowMs =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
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
