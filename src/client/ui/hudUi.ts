import {
  BOSS_CRATER_RADIUS,
  MAP_RADIUS,
  MIDDLE_RING_RADIUS,
  ROLE_CONFIGS,
  xpThresholdForLevel,
} from '../../shared/config.js';
import type { MinimapMessage } from '../../shared/protocol.js';
import type {
  ActiveStatusEffectNetState,
  EnemyNetState,
  PlayerNetState,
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
  rttMs: number;
  roomId: string;
  camera?: { x: number; y: number } | null;
  viewport?: { width: number; height: number } | null;
}

export class HudUi {
  private readonly root: HTMLElement;

  private readonly roomInfoEl: HTMLElement;
  private readonly pingEl: HTMLElement;
  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D;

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

  constructor(container: HTMLElement) {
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
    statsHeader.appendChild(this.roomInfoEl);
    statsHeader.appendChild(this.pingEl);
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
    this.root.appendChild(topRight);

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

  public update(state: HudUpdateState): void {
    this.roomInfoEl.textContent = `Room: ${state.roomId || '--'}`;
    this.pingEl.textContent = `Ping: ${state.rttMs} ms`;
    if (state.rttMs < 60) {
      this.pingEl.style.color = '#10b981';
    } else if (state.rttMs < 120) {
      this.pingEl.style.color = '#eab308';
    } else {
      this.pingEl.style.color = '#ef4444';
    }

    this.drawMinimap(state);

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

    ctx.fillStyle = '#ff2a55';
    for (const enemy of state.enemies) {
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
