import {
  BATTLE_PASS_TIERS,
  SEASON_CONFIG,
  getCurrentBattlePassTier,
  type BattlePassTrack,
} from '../../shared/cosmetics.js';
import type { ClientMetaState } from './authUi.js';

export class BattlePassUi {
  private readonly overlay: HTMLElement;
  private readonly modal: HTMLElement;
  private readonly headerContainer: HTMLElement;
  private readonly progressBarFill: HTMLElement;
  private readonly progressLabel: HTMLElement;
  private readonly premiumActionContainer: HTMLElement;
  private readonly tiersContainer: HTMLElement;
  private readonly statusMessage: HTMLElement;
  private currentState: ClientMetaState | null = null;

  constructor(
    container: HTMLElement,
    private readonly onStateChange: () => void,
    private readonly onOpenAuthModal?: () => void,
  ) {
    this.overlay = document.createElement('div');
    this.overlay.id = 'battlepass-overlay';
    Object.assign(this.overlay.style, {
      position: 'absolute',
      inset: '0',
      background: 'rgba(7, 10, 18, 0.88)',
      backdropFilter: 'blur(8px)',
      display: 'none',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: '150',
      fontFamily: "'Inter', system-ui, sans-serif",
      userSelect: 'none',
      color: '#e2e8f0',
    });

    this.modal = document.createElement('div');
    Object.assign(this.modal.style, {
      width: '840px',
      maxWidth: '94vw',
      maxHeight: '88vh',
      background: '#0f172a',
      border: '1px solid #1e293b',
      borderRadius: '16px',
      padding: '28px',
      boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.85)',
      display: 'flex',
      flexDirection: 'column',
      gap: '18px',
      overflow: 'hidden',
    });

    // Header
    const topRow = document.createElement('div');
    Object.assign(topRow.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
    });

    this.headerContainer = document.createElement('div');
    topRow.appendChild(this.headerContainer);

    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕';
    Object.assign(closeBtn.style, {
      background: 'transparent',
      border: 'none',
      color: '#94a3b8',
      fontSize: '20px',
      cursor: 'pointer',
      padding: '4px 8px',
    });
    closeBtn.addEventListener('click', () => this.hide());
    topRow.appendChild(closeBtn);
    this.modal.appendChild(topRow);

    // Season progress bar & Premium upgrade section
    const bannerBox = document.createElement('div');
    Object.assign(bannerBox.style, {
      background: '#0b1120',
      border: '1px solid #1e293b',
      borderRadius: '12px',
      padding: '16px',
      display: 'flex',
      flexDirection: 'column',
      gap: '12px',
    });

    const progressHeaderRow = document.createElement('div');
    Object.assign(progressHeaderRow.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
    });

    this.progressLabel = document.createElement('div');
    Object.assign(this.progressLabel.style, {
      fontSize: '13px',
      fontWeight: '700',
      color: '#e2e8f0',
    });
    progressHeaderRow.appendChild(this.progressLabel);

    this.premiumActionContainer = document.createElement('div');
    progressHeaderRow.appendChild(this.premiumActionContainer);
    bannerBox.appendChild(progressHeaderRow);

    // Progress Bar Track
    const progressBarTrack = document.createElement('div');
    Object.assign(progressBarTrack.style, {
      width: '100%',
      height: '10px',
      background: '#1e293b',
      borderRadius: '9999px',
      overflow: 'hidden',
    });

    this.progressBarFill = document.createElement('div');
    Object.assign(this.progressBarFill.style, {
      width: '0%',
      height: '100%',
      background: 'linear-gradient(90deg, #00a8ff 0%, #38bdf8 50%, #facc15 100%)',
      borderRadius: '9999px',
      transition: 'width 0.3s ease',
    });
    progressBarTrack.appendChild(this.progressBarFill);
    bannerBox.appendChild(progressBarTrack);

    this.modal.appendChild(bannerBox);

    // Status Message
    this.statusMessage = document.createElement('div');
    Object.assign(this.statusMessage.style, {
      fontSize: '12px',
      fontWeight: '600',
      minHeight: '16px',
      color: '#f87171',
    });
    this.modal.appendChild(this.statusMessage);

    // Tiers Grid
    this.tiersContainer = document.createElement('div');
    Object.assign(this.tiersContainer.style, {
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
      gap: '12px',
      overflowY: 'auto',
      paddingRight: '6px',
      maxHeight: '48vh',
    });
    this.modal.appendChild(this.tiersContainer);

    this.overlay.appendChild(this.modal);
    container.appendChild(this.overlay);

    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) {
        this.hide();
      }
    });
  }

  public update(state: ClientMetaState): void {
    this.currentState = state;
    const seasonXp = state.seasonProgress
      ? state.seasonProgress.seasonXp
      : state.guestProgress?.seasonXp ?? 0;
    const hasPremiumPass = state.seasonProgress?.hasPremiumPass ?? false;
    const claimedPassTiers = state.seasonProgress?.claimedPassTiers ?? [];

    const currentTier = getCurrentBattlePassTier(seasonXp, BATTLE_PASS_TIERS);
    const remainingDays = Math.max(
      0,
      Math.ceil((SEASON_CONFIG.endsAt - Date.now()) / 86400000),
    );

    // Header text
    this.headerContainer.innerHTML = `
      <h2 style="font-size: 20px; font-weight: 800; color: #ffffff; display: flex; align-items: center; gap: 8px;">
        🎖️ ${SEASON_CONFIG.name}
      </h2>
      <p style="font-size: 12px; color: #94a3b8; margin-top: 3px;">
        Stufe <span style="color: #38bdf8; font-weight: 700;">${currentTier}</span> / ${BATTLE_PASS_TIERS.length} &nbsp;·&nbsp;
        Gesamt: <span style="color: #facc15; font-weight: 700;">${seasonXp} XP</span> &nbsp;·&nbsp;
        <span style="color: #cbd5e1;">${remainingDays} Tage verbleibend</span>
      </p>
    `;

    // Progress Bar Calculation
    let nextTierXp = BATTLE_PASS_TIERS[BATTLE_PASS_TIERS.length - 1].requiredXp;
    let prevTierXp = 0;
    if (currentTier === 0) {
      nextTierXp = BATTLE_PASS_TIERS[0].requiredXp;
      prevTierXp = 0;
    } else if (currentTier >= BATTLE_PASS_TIERS.length) {
      nextTierXp = BATTLE_PASS_TIERS[BATTLE_PASS_TIERS.length - 1].requiredXp;
      prevTierXp = nextTierXp;
    } else {
      prevTierXp = BATTLE_PASS_TIERS[currentTier - 1].requiredXp;
      nextTierXp = BATTLE_PASS_TIERS[currentTier].requiredXp;
    }

    const currentTierProgress = seasonXp - prevTierXp;
    const tierSpan = Math.max(1, nextTierXp - prevTierXp);
    const progressPercent =
      currentTier >= BATTLE_PASS_TIERS.length
        ? 100
        : Math.min(100, Math.max(0, Math.round((currentTierProgress / tierSpan) * 100)));

    this.progressBarFill.style.width = `${progressPercent}%`;
    this.progressLabel.textContent =
      currentTier >= BATTLE_PASS_TIERS.length
        ? `Max-Stufe erreicht (${seasonXp} XP)`
        : `Fortschritt zu Stufe ${currentTier + 1}: ${seasonXp} / ${nextTierXp} XP (${progressPercent}%)`;

    // Premium upgrade button / badge
    this.premiumActionContainer.innerHTML = '';
    if (hasPremiumPass) {
      const badge = document.createElement('span');
      badge.textContent = '✨ Premium-Pass Aktiv';
      Object.assign(badge.style, {
        background: 'linear-gradient(135deg, rgba(234, 179, 8, 0.25) 0%, rgba(202, 138, 4, 0.15) 100%)',
        border: '1px solid #facc15',
        color: '#fde047',
        padding: '5px 12px',
        borderRadius: '9999px',
        fontSize: '12px',
        fontWeight: '800',
        letterSpacing: '0.5px',
        boxShadow: '0 0 12px rgba(250, 204, 21, 0.3)',
      });
      this.premiumActionContainer.appendChild(badge);
    } else {
      const upgradeBtn = document.createElement('button');
      upgradeBtn.textContent = `✨ Premium-Pass freischalten (💎 ${SEASON_CONFIG.premiumPassGemCost})`;
      Object.assign(upgradeBtn.style, {
        background: 'linear-gradient(135deg, #d97706 0%, #b45309 100%)',
        border: '1px solid #f59e0b',
        color: '#ffffff',
        padding: '6px 14px',
        borderRadius: '8px',
        fontSize: '12px',
        fontWeight: '700',
        cursor: 'pointer',
        boxShadow: '0 2px 10px rgba(245, 158, 11, 0.3)',
      });
      upgradeBtn.addEventListener('click', async () => {
        if (!state.authenticated) {
          this.statusMessage.textContent =
            'Bitte einloggen/registrieren, um den Premium-Pass zu kaufen.';
          this.statusMessage.style.color = '#f87171';
          this.onOpenAuthModal?.();
          return;
        }
        await this.handleUpgrade();
      });
      this.premiumActionContainer.appendChild(upgradeBtn);
    }

    // Render Tiers
    this.renderTiers(seasonXp, hasPremiumPass, claimedPassTiers);
  }

  private renderTiers(
    seasonXp: number,
    hasPremiumPass: boolean,
    claimedPassTiers: string[],
  ): void {
    this.tiersContainer.innerHTML = '';
    const state = this.currentState;

    for (const tierDef of BATTLE_PASS_TIERS) {
      const isReached = seasonXp >= tierDef.requiredXp;
      const card = document.createElement('div');
      Object.assign(card.style, {
        background: isReached ? '#131e33' : '#0b1120',
        border: isReached ? '1px solid #0284c7' : '1px solid #1e293b',
        borderRadius: '10px',
        padding: '12px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      });

      // Tier header
      const tierTitle = document.createElement('div');
      Object.assign(tierTitle.style, {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'baseline',
      });
      tierTitle.innerHTML = `
        <span style="font-size: 13px; font-weight: 800; color: ${isReached ? '#38bdf8' : '#94a3b8'};">
          Stufe ${tierDef.tier}
        </span>
        <span style="font-size: 11px; color: #64748b;">
          ${tierDef.requiredXp} XP
        </span>
      `;
      card.appendChild(tierTitle);

      // Free Track Section
      const freeSection = this.createTrackCard(
        'FREE',
        tierDef.tier,
        tierDef.requiredXp,
        tierDef.freeReward.label,
        isReached,
        true, // always eligible if reached
        claimedPassTiers.includes(`${tierDef.tier}:FREE`),
        state?.authenticated ?? false,
      );
      card.appendChild(freeSection);

      // Premium Track Section
      const premiumSection = this.createTrackCard(
        'PREMIUM',
        tierDef.tier,
        tierDef.requiredXp,
        tierDef.premiumReward.label,
        isReached,
        hasPremiumPass,
        claimedPassTiers.includes(`${tierDef.tier}:PREMIUM`),
        state?.authenticated ?? false,
      );
      card.appendChild(premiumSection);

      this.tiersContainer.appendChild(card);
    }
  }

  private createTrackCard(
    track: BattlePassTrack,
    tier: number,
    requiredXp: number,
    rewardLabel: string,
    isReached: boolean,
    hasTrackAccess: boolean,
    isClaimed: boolean,
    isAuthenticated: boolean,
  ): HTMLElement {
    const box = document.createElement('div');
    const isFree = track === 'FREE';
    Object.assign(box.style, {
      background: isFree ? '#090d16' : '#171408',
      border: isFree ? '1px solid #1e293b' : '1px solid #3d3209',
      borderRadius: '8px',
      padding: '8px',
      display: 'flex',
      flexDirection: 'column',
      gap: '6px',
    });

    const labelRow = document.createElement('div');
    Object.assign(labelRow.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      fontSize: '10px',
      fontWeight: '800',
      letterSpacing: '0.4px',
    });
    labelRow.innerHTML = isFree
      ? `<span style="color: #94a3b8;">FREE</span>`
      : `<span style="color: #facc15;">PREMIUM</span>`;
    box.appendChild(labelRow);

    const rewardText = document.createElement('div');
    rewardText.textContent = rewardLabel;
    Object.assign(rewardText.style, {
      fontSize: '11px',
      fontWeight: '600',
      color: '#ffffff',
      lineHeight: '1.2',
      minHeight: '26px',
    });
    box.appendChild(rewardText);

    // Button / Status
    if (isClaimed) {
      const claimedBadge = document.createElement('div');
      claimedBadge.textContent = '✓ Eingelöst';
      Object.assign(claimedBadge.style, {
        textAlign: 'center',
        padding: '5px 0',
        borderRadius: '5px',
        fontSize: '11px',
        fontWeight: '700',
        background: 'rgba(16, 185, 129, 0.15)',
        color: '#34d399',
        border: '1px solid #059669',
      });
      box.appendChild(claimedBadge);
    } else if (isReached && hasTrackAccess) {
      const claimBtn = document.createElement('button');
      claimBtn.textContent = 'Einlösen';
      Object.assign(claimBtn.style, {
        background: isFree ? '#0284c7' : '#d97706',
        color: '#ffffff',
        border: 'none',
        borderRadius: '5px',
        padding: '5px 0',
        fontSize: '11px',
        fontWeight: '700',
        cursor: 'pointer',
        transition: 'all 0.15s ease',
      });
      claimBtn.addEventListener('click', async () => {
        if (!isAuthenticated) {
          this.statusMessage.textContent =
            'Bitte einloggen/registrieren, um Belohnungen einzulösen.';
          this.statusMessage.style.color = '#f87171';
          this.onOpenAuthModal?.();
          return;
        }
        await this.handleClaim(tier, track);
      });
      box.appendChild(claimBtn);
    } else {
      const lockedLabel = document.createElement('div');
      if (!isReached) {
        lockedLabel.textContent = `🔒 ${requiredXp} XP`;
      } else {
        lockedLabel.textContent = '🔒 Premium';
      }
      Object.assign(lockedLabel.style, {
        textAlign: 'center',
        padding: '5px 0',
        borderRadius: '5px',
        fontSize: '11px',
        fontWeight: '600',
        color: '#64748b',
        background: '#101623',
      });
      box.appendChild(lockedLabel);
    }

    return box;
  }

  private async handleClaim(tier: number, track: BattlePassTrack): Promise<void> {
    this.statusMessage.textContent = 'Belohnung wird eingelöst...';
    this.statusMessage.style.color = '#38bdf8';
    try {
      const res = await fetch('/api/battlepass/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier, track }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        this.statusMessage.textContent =
          data.error || data.message || 'Einlösen fehlgeschlagen.';
        this.statusMessage.style.color = '#f87171';
        return;
      }
      this.statusMessage.textContent = 'Belohnung erfolgreich eingelöst!';
      this.statusMessage.style.color = '#34d399';
      this.onStateChange();
    } catch {
      this.statusMessage.textContent = 'Netzwerkfehler beim Einlösen.';
      this.statusMessage.style.color = '#f87171';
    }
  }

  private async handleUpgrade(): Promise<void> {
    this.statusMessage.textContent = 'Premium-Pass wird freigeschaltet...';
    this.statusMessage.style.color = '#38bdf8';
    try {
      const res = await fetch('/api/battlepass/upgrade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        this.statusMessage.textContent =
          data.error || data.message || 'Upgrade fehlgeschlagen.';
        this.statusMessage.style.color = '#f87171';
        return;
      }
      this.statusMessage.textContent = '✨ Premium-Pass erfolgreich freigeschaltet!';
      this.statusMessage.style.color = '#facc15';
      this.onStateChange();
    } catch {
      this.statusMessage.textContent = 'Netzwerkfehler beim Upgrade.';
      this.statusMessage.style.color = '#f87171';
    }
  }

  public show(): void {
    this.statusMessage.textContent = '';
    this.overlay.style.display = 'flex';
    if (this.currentState) {
      this.update(this.currentState);
    }
  }

  public hide(): void {
    this.overlay.style.display = 'none';
  }

  public isOpen(): boolean {
    return this.overlay.style.display === 'flex';
  }
}
