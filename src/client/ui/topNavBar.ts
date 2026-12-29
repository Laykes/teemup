import { authClient } from '../net/authClient.js';
import type { ClientMetaState, MetaStore } from '../net/metaStore.js';

export interface TopNavBarCallbacks {
  onOpenAuthModal: (mode?: 'login' | 'register') => void;
  onOpenShop?: () => void;
  onOpenBattlePass?: () => void;
  onOpenTalents?: () => void;
}

export class TopNavBar {
  private readonly topBar: HTMLElement;
  private readonly talentsNavBtn: HTMLButtonElement;
  private readonly tokensPill: HTMLElement;
  private readonly gemsPill: HTMLElement;
  private readonly guestLootBadge: HTMLElement;
  private readonly devTopupBtn: HTMLButtonElement;
  private readonly userStatusContainer: HTMLElement;

  constructor(
    container: HTMLElement,
    private readonly metaStore: MetaStore,
    private readonly callbacks: TopNavBarCallbacks
  ) {
    this.topBar = document.createElement('div');
    this.topBar.id = 'auth-topbar';
    this.topBar.className = 'ui-topbar';

    // Left side: Brand & Nav items
    const leftNav = document.createElement('div');
    leftNav.className = 'ui-topbar__group';

    const brand = document.createElement('div');
    brand.className = 'ui-topbar__brand';
    const brandMain = document.createElement('span');
    brandMain.textContent = 'TRINITY ';
    const brandAccent = document.createElement('span');
    brandAccent.className = 'ui-topbar__brand-accent';
    brandAccent.textContent = 'ARENA';
    brand.appendChild(brandMain);
    brand.appendChild(brandAccent);
    leftNav.appendChild(brand);

    const shopNavBtn = document.createElement('button');
    shopNavBtn.type = 'button';
    shopNavBtn.className = 'ui-btn ui-btn--nav-shop';
    shopNavBtn.textContent = '🛒 Shop';
    shopNavBtn.addEventListener('click', () => {
      this.callbacks.onOpenShop?.();
    });
    leftNav.appendChild(shopNavBtn);

    const passNavBtn = document.createElement('button');
    passNavBtn.type = 'button';
    passNavBtn.className = 'ui-btn ui-btn--nav-pass';
    passNavBtn.textContent = '🎖️ Battle Pass';
    passNavBtn.addEventListener('click', () => {
      this.callbacks.onOpenBattlePass?.();
    });
    leftNav.appendChild(passNavBtn);

    this.talentsNavBtn = document.createElement('button');
    this.talentsNavBtn.id = 'nav-talents-btn';
    this.talentsNavBtn.type = 'button';
    this.talentsNavBtn.className = 'ui-btn ui-btn--nav-talents';
    this.talentsNavBtn.textContent = '🌟 Talents';
    this.talentsNavBtn.addEventListener('click', () => {
      this.callbacks.onOpenTalents?.();
    });
    leftNav.appendChild(this.talentsNavBtn);

    this.topBar.appendChild(leftNav);

    // Right side: Currencies & Auth Profile
    const rightNav = document.createElement('div');
    rightNav.className = 'ui-topbar__group';

    this.guestLootBadge = document.createElement('div');
    this.guestLootBadge.className = 'ui-pill ui-pill--loot';
    this.guestLootBadge.style.display = 'none';
    rightNav.appendChild(this.guestLootBadge);

    this.tokensPill = document.createElement('div');
    this.tokensPill.className = 'ui-pill ui-pill--tokens';
    this.tokensPill.textContent = '🪙 0';
    rightNav.appendChild(this.tokensPill);

    this.gemsPill = document.createElement('div');
    this.gemsPill.className = 'ui-pill ui-pill--gems';
    this.gemsPill.textContent = '💎 0';
    rightNav.appendChild(this.gemsPill);

    this.devTopupBtn = document.createElement('button');
    this.devTopupBtn.type = 'button';
    this.devTopupBtn.className = 'ui-btn ui-btn--dev';
    this.devTopupBtn.textContent = '+100 💎 (Dev)';
    Object.assign(this.devTopupBtn.style, {
      display: 'none',
      padding: '4px 10px',
      fontSize: '12px',
    });
    this.devTopupBtn.addEventListener('click', async () => {
      this.devTopupBtn.disabled = true;
      try {
        await this.metaStore.devTopup(100);
      } finally {
        this.devTopupBtn.disabled = false;
      }
    });
    rightNav.appendChild(this.devTopupBtn);

    this.userStatusContainer = document.createElement('div');
    this.userStatusContainer.className = 'ui-topbar__user';
    rightNav.appendChild(this.userStatusContainer);

    this.topBar.appendChild(rightNav);
    container.appendChild(this.topBar);
  }

  public update(state: ClientMetaState): void {
    const tokens = state.profile
      ? state.profile.bossTokens
      : state.guestProgress?.bossTokens ?? 0;
    const gems = state.profile?.premiumGems ?? 0;

    this.tokensPill.textContent = `🪙 ${tokens}`;
    this.gemsPill.textContent = `💎 ${gems}`;
    this.devTopupBtn.style.display =
      state.devPaymentsEnabled && state.authenticated ? 'block' : 'none';

    const availPts =
      state.authenticated && state.accountProgress
        ? state.accountProgress.availablePoints
        : 0;
    this.talentsNavBtn.textContent =
      availPts > 0 ? `🌟 Talents (+${availPts})` : '🌟 Talents';
    this.talentsNavBtn.className =
      availPts > 0
        ? 'ui-btn ui-btn--nav-talents ui-btn--nav-talents-notify'
        : 'ui-btn ui-btn--nav-talents';

    this.userStatusContainer.replaceChildren();

    if (!state.authenticated) {
      const guestBadge = document.createElement('span');
      guestBadge.textContent = 'Guest Mode';
      Object.assign(guestBadge.style, {
        fontSize: '12px',
        color: '#94a3b8',
        fontWeight: '600',
      });
      this.userStatusContainer.appendChild(guestBadge);

      if (
        state.guestProgress &&
        (state.guestProgress.bossTokens > 0 || state.guestProgress.seasonXp > 0)
      ) {
        this.guestLootBadge.style.display = 'inline-flex';
        this.guestLootBadge.textContent = `Unclaimed Loot: 🪙 ${state.guestProgress.bossTokens} · ⭐ ${state.guestProgress.seasonXp} XP`;
      } else {
        this.guestLootBadge.style.display = 'none';
      }

      const authBtn = document.createElement('button');
      authBtn.type = 'button';
      authBtn.className = 'ui-btn ui-btn--primary-solid';
      authBtn.textContent = 'Create Account / Login';
      Object.assign(authBtn.style, {
        padding: '6px 14px',
        fontSize: '13px',
      });
      authBtn.addEventListener('click', () =>
        this.callbacks.onOpenAuthModal('login')
      );
      this.userStatusContainer.appendChild(authBtn);
      return;
    }

    this.guestLootBadge.style.display = 'none';

    if (state.accountProgress) {
      const levelPill = document.createElement('span');
      levelPill.id = 'topbar-account-level-pill';
      levelPill.className = 'ui-pill ui-pill--level';
      levelPill.textContent = `⭐ LVL ${state.accountProgress.level}`;
      levelPill.title = `Global XP: ${state.accountProgress.globalXp} (${state.accountProgress.availablePoints} Talent Points available)`;
      this.userStatusContainer.appendChild(levelPill);
    }

    const userBadge = document.createElement('span');
    userBadge.textContent = `👤 ${state.profile?.username ?? 'Pilot'}`;
    Object.assign(userBadge.style, {
      fontSize: '13px',
      color: '#38bdf8',
      fontWeight: '700',
    });
    this.userStatusContainer.appendChild(userBadge);

    if (state.authMeta?.email && !state.authMeta.emailVerified) {
      const verifyBtn = document.createElement('button');
      verifyBtn.type = 'button';
      verifyBtn.className = 'ui-btn ui-btn--verify';
      verifyBtn.textContent = 'Verify Email';
      verifyBtn.title = `Send verification email to ${state.authMeta.email}`;
      Object.assign(verifyBtn.style, {
        padding: '5px 10px',
        fontSize: '11px',
      });
      const emailToVerify = state.authMeta.email;
      verifyBtn.addEventListener('click', async () => {
        verifyBtn.disabled = true;
        verifyBtn.textContent = 'Sending...';
        try {
          const res = await authClient.sendVerificationEmail({
            email: emailToVerify,
            callbackURL: `${window.location.origin}/`,
          });
          verifyBtn.textContent = res.error ? 'Retry Verify' : 'Email Sent ✓';
        } catch {
          verifyBtn.textContent = 'Retry Verify';
        } finally {
          verifyBtn.disabled = false;
        }
      });
      this.userStatusContainer.appendChild(verifyBtn);
    }

    if (
      state.guestProgress &&
      !state.guestProgress.claimed &&
      (state.guestProgress.bossTokens > 0 || state.guestProgress.seasonXp > 0)
    ) {
      const claimGuestBtn = document.createElement('button');
      claimGuestBtn.type = 'button';
      claimGuestBtn.className = 'ui-btn ui-btn--warning';
      claimGuestBtn.textContent = `Claim Guest Loot (🪙 ${state.guestProgress.bossTokens})`;
      Object.assign(claimGuestBtn.style, {
        padding: '6px 12px',
        fontSize: '12px',
      });
      claimGuestBtn.addEventListener('click', async () => {
        claimGuestBtn.disabled = true;
        try {
          if (await this.metaStore.claimGuestLoot()) {
            await this.metaStore.refreshProfile();
          }
        } finally {
          claimGuestBtn.disabled = false;
        }
      });
      this.userStatusContainer.appendChild(claimGuestBtn);
    }

    const logoutBtn = document.createElement('button');
    logoutBtn.type = 'button';
    logoutBtn.className = 'ui-btn ui-btn--secondary';
    logoutBtn.textContent = 'Logout';
    Object.assign(logoutBtn.style, {
      padding: '6px 12px',
      fontSize: '12px',
      fontWeight: '600',
    });
    logoutBtn.addEventListener('click', async () => {
      logoutBtn.disabled = true;
      try {
        await authClient.signOut();
      } finally {
        await this.metaStore.refreshProfile();
      }
    });
    this.userStatusContainer.appendChild(logoutBtn);
  }

  public show(): void {
    this.topBar.style.display = 'flex';
  }

  public hide(): void {
    this.topBar.style.display = 'none';
  }

  public destroy(): void {
    this.hide();
    if (typeof this.topBar.remove === 'function') {
      this.topBar.remove();
    }
  }
}
