import { ROLE_CONFIGS, xpThresholdForLevel } from '../../../shared/config.js';
import type { PlayerNetState, Role } from '../../../shared/types.js';

export class VitalsHudWidget {
  private readonly xpBarFill: HTMLElement;
  private readonly xpTextEl: HTMLElement;
  private readonly hpBarFill: HTMLElement;
  private readonly shieldBarFill: HTMLElement;
  private readonly hpTextEl: HTMLElement;

  private readonly cd1NameEl: HTMLElement;
  private readonly cd1Overlay: HTMLElement;
  private readonly cd1Text: HTMLElement;

  private readonly cd2NameEl: HTMLElement;
  private readonly cd2Overlay: HTMLElement;
  private readonly cd2Text: HTMLElement;

  private readonly respawnBanner: HTMLElement;
  private readonly respawnTimerEl: HTMLElement;

  // Dirty-check state
  private lastRespawnVisible = false;
  private lastRespawnText = '';
  private lastHpWidth = '';
  private lastShieldWidth = '';
  private lastHpText = '';
  private lastXpWidth = '';
  private lastXpText = '';
  private lastRole: Role | null = null;
  private lastCd1Transform = '';
  private lastCd1Text = '';
  private lastCd2Transform = '';
  private lastCd2Text = '';

  constructor(parent: HTMLElement) {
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
    parent.appendChild(bottomCenter);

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
    parent.appendChild(this.respawnBanner);
  }

  public update(self: PlayerNetState | null): void {
    if (!self) {
      if (this.lastRespawnVisible) {
        this.respawnBanner.style.display = 'none';
        this.lastRespawnVisible = false;
      }
      return;
    }

    if (self.dead) {
      if (!this.lastRespawnVisible) {
        this.respawnBanner.style.display = 'block';
        this.lastRespawnVisible = true;
      }
      const nextRespawn = `Respawn in ${self.respawnRemaining.toFixed(1)}s...`;
      if (nextRespawn !== this.lastRespawnText) {
        this.respawnTimerEl.textContent = nextRespawn;
        this.lastRespawnText = nextRespawn;
      }
    } else if (this.lastRespawnVisible) {
      this.respawnBanner.style.display = 'none';
      this.lastRespawnVisible = false;
    }

    const maxHp = Math.max(1, self.maxHp);
    const hpRatio = Math.max(0, Math.min(1, self.hp / maxHp));
    const nextHpWidth = `${(hpRatio * 100).toFixed(1)}%`;
    if (nextHpWidth !== this.lastHpWidth) {
      this.hpBarFill.style.width = nextHpWidth;
      this.lastHpWidth = nextHpWidth;
    }

    const shieldRatio = Math.max(0, Math.min(1, self.shield / maxHp));
    const nextShieldWidth = `${(shieldRatio * 100).toFixed(1)}%`;
    if (nextShieldWidth !== this.lastShieldWidth) {
      this.shieldBarFill.style.width = nextShieldWidth;
      this.lastShieldWidth = nextShieldWidth;
    }

    const shieldText = self.shield > 0 ? ` (+${Math.round(self.shield)})` : '';
    const nextHpText = `${Math.round(self.hp)} / ${self.maxHp}${shieldText}`;
    if (nextHpText !== this.lastHpText) {
      this.hpTextEl.textContent = nextHpText;
      this.lastHpText = nextHpText;
    }

    const prevThreshold = xpThresholdForLevel(self.level);
    const bracketSpan = Math.max(1, self.xpToNext - prevThreshold);
    const xpInBracket = Math.max(0, self.xp - prevThreshold);
    const xpRatio = Math.max(0, Math.min(1, xpInBracket / bracketSpan));
    const nextXpWidth = `${(xpRatio * 100).toFixed(1)}%`;
    if (nextXpWidth !== this.lastXpWidth) {
      this.xpBarFill.style.width = nextXpWidth;
      this.lastXpWidth = nextXpWidth;
    }

    const nextXpText = `LVL ${self.level}  •  ${Math.round(self.xp)} / ${self.xpToNext} XP`;
    if (nextXpText !== this.lastXpText) {
      this.xpTextEl.textContent = nextXpText;
      this.lastXpText = nextXpText;
    }

    if (self.role !== this.lastRole) {
      this.lastRole = self.role;
      const cfg = ROLE_CONFIGS[self.role];
      if (cfg) {
        this.cd1NameEl.textContent = cfg.ability1.name;
        this.cd2NameEl.textContent = cfg.ability2.name;
      }
    }

    const cd1Active = self.cd1Remaining > 0 && self.cd1Total > 0;
    const nextCd1Transform = cd1Active
      ? `scaleY(${Math.max(0, Math.min(1, self.cd1Remaining / self.cd1Total)).toFixed(3)})`
      : 'scaleY(0)';
    const nextCd1Text = cd1Active ? `${self.cd1Remaining.toFixed(1)}s` : '';
    if (nextCd1Transform !== this.lastCd1Transform) {
      this.cd1Overlay.style.transform = nextCd1Transform;
      this.lastCd1Transform = nextCd1Transform;
    }
    if (nextCd1Text !== this.lastCd1Text) {
      this.cd1Text.textContent = nextCd1Text;
      this.lastCd1Text = nextCd1Text;
    }

    const cd2Active = self.cd2Remaining > 0 && self.cd2Total > 0;
    const nextCd2Transform = cd2Active
      ? `scaleY(${Math.max(0, Math.min(1, self.cd2Remaining / self.cd2Total)).toFixed(3)})`
      : 'scaleY(0)';
    const nextCd2Text = cd2Active ? `${self.cd2Remaining.toFixed(1)}s` : '';
    if (nextCd2Transform !== this.lastCd2Transform) {
      this.cd2Overlay.style.transform = nextCd2Transform;
      this.lastCd2Transform = nextCd2Transform;
    }
    if (nextCd2Text !== this.lastCd2Text) {
      this.cd2Text.textContent = nextCd2Text;
      this.lastCd2Text = nextCd2Text;
    }
  }
}
