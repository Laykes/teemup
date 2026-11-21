import {
  BATTLE_PASS_TIERS,
  SEASON_CONFIG,
  getCurrentBattlePassTier,
  type BattlePassTrack,
} from '../../shared/cosmetics.js';
import type { ClientMetaState, MetaStore } from '../net/metaStore.js';
import { BaseModal, StatusBanner } from './components/modal.js';

export class BattlePassUi {
  private readonly modal: BaseModal;
  private readonly seasonTitleEl: HTMLElement;
  private readonly tierSpanEl: HTMLElement;
  private readonly totalXpSpanEl: HTMLElement;
  private readonly remainingDaysSpanEl: HTMLElement;
  private readonly progressBarFill: HTMLElement;
  private readonly progressLabel: HTMLElement;
  private readonly premiumActionContainer: HTMLElement;
  private readonly tiersContainer: HTMLElement;
  private readonly statusBanner: StatusBanner;
  private currentState: ClientMetaState | null = null;
  private readonly busyClaims = new Set<string>();
  private upgrading = false;

  constructor(
    container: HTMLElement,
    private readonly metaStore: MetaStore,
    private readonly onOpenAuthModal?: () => void
  ) {
    this.modal = new BaseModal({
      container,
      id: 'battlepass-overlay',
      size: 'xl',
    });
    this.statusBanner = new StatusBanner();

    const card = this.modal.getCard();

    // Header
    const topRow = document.createElement('div');
    topRow.className = 'ui-modal-header';
    topRow.style.alignItems = 'flex-start';

    const headerContainer = document.createElement('div');
    this.seasonTitleEl = document.createElement('h2');
    this.seasonTitleEl.className = 'ui-modal-title';
    this.seasonTitleEl.textContent = `🎖️ ${SEASON_CONFIG.name}`;

    const subtitleEl = document.createElement('p');
    subtitleEl.className = 'ui-modal-subtitle';

    const tierPrefix = document.createElement('span');
    tierPrefix.textContent = 'Tier ';
    this.tierSpanEl = document.createElement('span');
    Object.assign(this.tierSpanEl.style, {
      color: '#38bdf8',
      fontWeight: '700',
    });
    this.tierSpanEl.textContent = '0';

    const sep1 = document.createElement('span');
    sep1.textContent = ` / ${BATTLE_PASS_TIERS.length} · Total: `;

    this.totalXpSpanEl = document.createElement('span');
    Object.assign(this.totalXpSpanEl.style, {
      color: '#facc15',
      fontWeight: '700',
    });
    this.totalXpSpanEl.textContent = '0 XP';

    const sep2 = document.createElement('span');
    sep2.textContent = ' · ';

    this.remainingDaysSpanEl = document.createElement('span');
    this.remainingDaysSpanEl.style.color = '#cbd5e1';
    this.remainingDaysSpanEl.textContent = '0 days remaining';

    subtitleEl.appendChild(tierPrefix);
    subtitleEl.appendChild(this.tierSpanEl);
    subtitleEl.appendChild(sep1);
    subtitleEl.appendChild(this.totalXpSpanEl);
    subtitleEl.appendChild(sep2);
    subtitleEl.appendChild(this.remainingDaysSpanEl);

    headerContainer.appendChild(this.seasonTitleEl);
    headerContainer.appendChild(subtitleEl);
    topRow.appendChild(headerContainer);
    topRow.appendChild(this.modal.createCloseButton());
    card.appendChild(topRow);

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

    card.appendChild(bannerBox);

    // Status Message
    card.appendChild(this.statusBanner.el);

    // Tiers Grid
    this.tiersContainer = document.createElement('div');
    this.tiersContainer.className = 'ui-bp-grid';
    card.appendChild(this.tiersContainer);
  }

  private clearContainer(el: HTMLElement): void {
    if (typeof el.replaceChildren === 'function') {
      el.replaceChildren();
    } else {
      el.innerHTML = '';
    }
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
      Math.ceil((SEASON_CONFIG.endsAt - Date.now()) / 86400000)
    );

    this.seasonTitleEl.textContent = `🎖️ ${SEASON_CONFIG.name}`;
    this.tierSpanEl.textContent = String(currentTier);
    this.totalXpSpanEl.textContent = `${seasonXp} XP`;
    this.remainingDaysSpanEl.textContent = `${remainingDays} days remaining`;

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
        : Math.min(
            100,
            Math.max(0, Math.round((currentTierProgress / tierSpan) * 100))
          );

    this.progressBarFill.style.width = `${progressPercent}%`;
    this.progressLabel.textContent =
      currentTier >= BATTLE_PASS_TIERS.length
        ? `Max tier reached (${seasonXp} XP)`
        : `Progress to Tier ${currentTier + 1}: ${seasonXp} / ${nextTierXp} XP (${progressPercent}%)`;

    // Premium upgrade button / badge
    this.clearContainer(this.premiumActionContainer);
    if (hasPremiumPass) {
      const badge = document.createElement('span');
      badge.textContent = '✨ Premium Pass Active';
      Object.assign(badge.style, {
        background:
          'linear-gradient(135deg, rgba(234, 179, 8, 0.25) 0%, rgba(202, 138, 4, 0.15) 100%)',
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
      upgradeBtn.type = 'button';
      upgradeBtn.className = 'ui-btn ui-btn--gold';
      upgradeBtn.textContent = `✨ Unlock Premium Pass (💎 ${SEASON_CONFIG.premiumPassGemCost})`;
      upgradeBtn.disabled = this.upgrading;
      Object.assign(upgradeBtn.style, {
        padding: '6px 14px',
        fontSize: '12px',
      });
      upgradeBtn.addEventListener('click', () => {
        if (!state.authenticated) {
          this.statusBanner.setMessage(
            'Please log in/register to purchase the Premium Pass.',
            'error'
          );
          this.onOpenAuthModal?.();
          return;
        }
        void this.handleUpgrade(upgradeBtn);
      });
      this.premiumActionContainer.appendChild(upgradeBtn);
    }

    this.renderTiers(seasonXp, hasPremiumPass, claimedPassTiers);
  }

  private renderTiers(
    seasonXp: number,
    hasPremiumPass: boolean,
    claimedPassTiers: string[]
  ): void {
    this.clearContainer(this.tiersContainer);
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
      const tierNumSpan = document.createElement('span');
      tierNumSpan.textContent = `Tier ${tierDef.tier}`;
      Object.assign(tierNumSpan.style, {
        fontSize: '13px',
        fontWeight: '800',
        color: isReached ? '#38bdf8' : '#94a3b8',
      });
      const tierXpSpan = document.createElement('span');
      tierXpSpan.textContent = `${tierDef.requiredXp} XP`;
      Object.assign(tierXpSpan.style, {
        fontSize: '11px',
        color: '#64748b',
      });
      tierTitle.appendChild(tierNumSpan);
      tierTitle.appendChild(tierXpSpan);
      card.appendChild(tierTitle);

      // Free Track Section
      const freeSection = this.createTrackCard(
        'FREE',
        tierDef.tier,
        tierDef.requiredXp,
        tierDef.freeReward.label,
        isReached,
        true,
        claimedPassTiers.includes(`${tierDef.tier}:FREE`),
        state?.authenticated ?? false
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
        state?.authenticated ?? false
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
    isAuthenticated: boolean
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
    const trackLabelSpan = document.createElement('span');
    trackLabelSpan.textContent = isFree ? 'FREE' : 'PREMIUM';
    trackLabelSpan.style.color = isFree ? '#94a3b8' : '#facc15';
    labelRow.appendChild(trackLabelSpan);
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

    if (isClaimed) {
      const claimedBadge = document.createElement('div');
      claimedBadge.textContent = '✓ Claimed';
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
      const claimKey = `${tier}:${track}`;
      const claimBtn = document.createElement('button');
      claimBtn.type = 'button';
      claimBtn.className = isFree
        ? 'ui-btn ui-btn--info'
        : 'ui-btn ui-btn--gold';
      claimBtn.textContent = 'Claim';
      claimBtn.disabled = this.busyClaims.has(claimKey);
      Object.assign(claimBtn.style, {
        borderRadius: '5px',
        padding: '5px 0',
        fontSize: '11px',
      });
      claimBtn.addEventListener('click', () => {
        if (!isAuthenticated) {
          this.statusBanner.setMessage(
            'Please log in/register to claim rewards.',
            'error'
          );
          this.onOpenAuthModal?.();
          return;
        }
        void this.handleClaim(tier, track, claimBtn);
      });
      box.appendChild(claimBtn);
    } else {
      const lockedLabel = document.createElement('div');
      lockedLabel.textContent = !isReached
        ? `🔒 ${requiredXp} XP`
        : '🔒 Premium';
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

  private async handleClaim(
    tier: number,
    track: BattlePassTrack,
    triggerBtn: HTMLButtonElement
  ): Promise<void> {
    const claimKey = `${tier}:${track}`;
    if (
      this.busyClaims.has(claimKey) ||
      this.metaStore.isActionInFlight(`bp:claim:${claimKey}`)
    ) {
      return;
    }
    this.busyClaims.add(claimKey);
    triggerBtn.disabled = true;
    this.statusBanner.setMessage('Claiming reward...', 'info');
    try {
      const result = await this.metaStore.claimBattlePassTier(tier, track);
      if (result.ignored) return;
      if (!result.ok) {
        this.statusBanner.setMessage(result.error || 'Claim failed.', 'error');
        return;
      }
      this.statusBanner.setMessage('Reward claimed successfully!', 'success');
    } finally {
      this.busyClaims.delete(claimKey);
      triggerBtn.disabled = false;
    }
  }

  private async handleUpgrade(triggerBtn: HTMLButtonElement): Promise<void> {
    if (this.upgrading || this.metaStore.isActionInFlight('bp:upgrade')) {
      return;
    }
    this.upgrading = true;
    triggerBtn.disabled = true;
    this.statusBanner.setMessage('Unlocking Premium Pass...', 'info');
    try {
      const result = await this.metaStore.upgradeBattlePass();
      if (result.ignored) return;
      if (!result.ok) {
        this.statusBanner.setMessage(
          result.error || 'Upgrade failed.',
          'error'
        );
        return;
      }
      this.statusBanner.setMessage(
        '✨ Premium Pass unlocked successfully!',
        'warning'
      );
    } finally {
      this.upgrading = false;
      triggerBtn.disabled = false;
    }
  }

  public show(): void {
    this.statusBanner.clear();
    this.modal.open();
    if (this.currentState) {
      this.update(this.currentState);
    }
  }

  public hide(): void {
    this.modal.close();
  }

  public isOpen(): boolean {
    return this.modal.isOpen();
  }

  public destroy(): void {
    this.modal.destroy();
  }
}
