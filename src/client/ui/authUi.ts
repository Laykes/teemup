import { authClient } from '../net/authClient.js';

export type SocialProviderId = 'discord' | 'google';
export type AuthModalMode =
  | 'login'
  | 'register'
  | 'forgot-password'
  | 'reset-password';

export interface ClientAccountProfile {
  id: string;
  username: string;
  bossTokens: number;
  premiumGems: number;
  totalBossKills: number;
  ownedCosmetics: string[];
  equippedSkin: string;
  equippedTrail: string;
  activeBoosts: string[];
}

export interface ClientSeasonProgress {
  userId: string;
  seasonId: string;
  seasonXp: number;
  hasPremiumPass: boolean;
  claimedPassTiers: string[];
}

export interface ClientAuthMeta {
  email: string | null;
  emailVerified: boolean;
  username: string | null;
  hasUsername: boolean;
  enabledSocialProviders: SocialProviderId[];
}

export interface ClientMetaState {
  authenticated: boolean;
  profile: ClientAccountProfile | null;
  authMeta?: ClientAuthMeta;
  seasonProgress: ClientSeasonProgress | null;
  guestProgress: { bossTokens: number; seasonXp: number; claimed: boolean } | null;
  devPaymentsEnabled?: boolean;
}

const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,16}$/;
const EMAIL_BASIC_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function claimGuestLootFromStorage(): Promise<boolean> {
  const guestToken = localStorage.getItem('ta_guest_token') ?? '';
  try {
    const res = await fetch('/api/auth/claim-guest', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(guestToken ? { 'x-guest-token': guestToken } : {}),
      },
      body: JSON.stringify({ guestToken }),
    });
    if (res.ok || res.status === 404 || res.status === 409 || res.status === 410) {
      localStorage.removeItem('ta_guest_token');
    }
    return res.ok;
  } catch {
    return false;
  }
}

export class AuthUi {
  private readonly topBar: HTMLElement;
  private readonly modalOverlay: HTMLElement;
  private readonly modalContent: HTMLElement;
  private readonly tokensPill: HTMLElement;
  private readonly gemsPill: HTMLElement;
  private readonly guestLootBadge: HTMLElement;
  private readonly devTopupBtn: HTMLButtonElement;
  private readonly userStatusContainer: HTMLElement;

  private mode: AuthModalMode = 'login';
  private resetToken = '';
  private modalTitleEl!: HTMLElement;
  private modalModeTabs!: HTMLElement;
  private loginTabBtn!: HTMLButtonElement;
  private registerTabBtn!: HTMLButtonElement;
  private modalHintBox!: HTMLElement;
  private modalEmailInput!: HTMLInputElement;
  private modalIdentifierInput!: HTMLInputElement;
  private modalUsernameInput!: HTMLInputElement;
  private modalPasswordInput!: HTMLInputElement;
  private forgotPasswordRow!: HTMLElement;
  private forgotPasswordBtn!: HTMLButtonElement;
  private backToLoginBtn!: HTMLButtonElement;
  private modalStatusMsg!: HTMLElement;
  private modalSubmitBtn!: HTMLButtonElement;
  private socialSection!: HTMLElement;
  private discordBtn!: HTMLButtonElement;
  private googleBtn!: HTMLButtonElement;
  private socialConfigHint!: HTMLElement;
  private currentState: ClientMetaState | null = null;

  constructor(
    container: HTMLElement,
    private readonly onStateChange: () => void,
    private readonly onOpenShop?: () => void,
    private readonly onOpenBattlePass?: () => void,
  ) {
    // 1. Top Bar
    this.topBar = document.createElement('div');
    this.topBar.id = 'auth-topbar';
    Object.assign(this.topBar.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      right: '0',
      height: '56px',
      background: 'rgba(11, 17, 32, 0.94)',
      backdropFilter: 'blur(10px)',
      borderBottom: '1px solid #1e293b',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '0 20px',
      zIndex: '120',
      boxShadow: '0 4px 20px rgba(0, 0, 0, 0.5)',
      fontFamily: "'Inter', system-ui, sans-serif",
      userSelect: 'none',
      color: '#e2e8f0',
    });

    // Left side: Nav items
    const leftNav = document.createElement('div');
    Object.assign(leftNav.style, {
      display: 'flex',
      alignItems: 'center',
      gap: '12px',
    });

    const brand = document.createElement('div');
    brand.innerHTML = `
      <span style="font-weight: 900; font-size: 15px; letter-spacing: 1.5px; color: #fff;">
        TRINITY <span style="color: #ff2a55;">ARENA</span>
      </span>
    `;
    leftNav.appendChild(brand);

    const shopNavBtn = document.createElement('button');
    shopNavBtn.textContent = '🛒 Shop';
    Object.assign(shopNavBtn.style, {
      background: '#1e293b',
      border: '1px solid #334155',
      color: '#38bdf8',
      borderRadius: '8px',
      padding: '6px 14px',
      fontSize: '13px',
      fontWeight: '700',
      cursor: 'pointer',
      transition: 'all 0.15s ease',
    });
    shopNavBtn.addEventListener('mouseenter', () => {
      shopNavBtn.style.background = '#0f2942';
      shopNavBtn.style.borderColor = '#38bdf8';
    });
    shopNavBtn.addEventListener('mouseleave', () => {
      shopNavBtn.style.background = '#1e293b';
      shopNavBtn.style.borderColor = '#334155';
    });
    shopNavBtn.addEventListener('click', () => {
      this.onOpenShop?.();
    });
    leftNav.appendChild(shopNavBtn);

    const passNavBtn = document.createElement('button');
    passNavBtn.textContent = '🎖️ Battle Pass';
    Object.assign(passNavBtn.style, {
      background: '#1e293b',
      border: '1px solid #334155',
      color: '#facc15',
      borderRadius: '8px',
      padding: '6px 14px',
      fontSize: '13px',
      fontWeight: '700',
      cursor: 'pointer',
      transition: 'all 0.15s ease',
    });
    passNavBtn.addEventListener('mouseenter', () => {
      passNavBtn.style.background = '#2e2608';
      passNavBtn.style.borderColor = '#facc15';
    });
    passNavBtn.addEventListener('mouseleave', () => {
      passNavBtn.style.background = '#1e293b';
      passNavBtn.style.borderColor = '#334155';
    });
    passNavBtn.addEventListener('click', () => {
      this.onOpenBattlePass?.();
    });
    leftNav.appendChild(passNavBtn);

    this.topBar.appendChild(leftNav);

    // Right side: Currencies & Auth Profile
    const rightNav = document.createElement('div');
    Object.assign(rightNav.style, {
      display: 'flex',
      alignItems: 'center',
      gap: '12px',
    });

    this.guestLootBadge = document.createElement('div');
    Object.assign(this.guestLootBadge.style, {
      display: 'none',
      background: 'rgba(234, 88, 12, 0.2)',
      border: '1px solid #ea580c',
      color: '#fb923c',
      borderRadius: '20px',
      padding: '4px 12px',
      fontSize: '12px',
      fontWeight: '700',
      letterSpacing: '0.3px',
      boxShadow: '0 0 10px rgba(234, 88, 12, 0.35)',
    });
    rightNav.appendChild(this.guestLootBadge);

    this.tokensPill = document.createElement('div');
    Object.assign(this.tokensPill.style, {
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      background: 'rgba(245, 158, 11, 0.12)',
      border: '1px solid rgba(245, 158, 11, 0.35)',
      color: '#fbbf24',
      borderRadius: '9999px',
      padding: '4px 12px',
      fontSize: '13px',
      fontWeight: '700',
    });
    this.tokensPill.textContent = '🪙 0';
    rightNav.appendChild(this.tokensPill);

    this.gemsPill = document.createElement('div');
    Object.assign(this.gemsPill.style, {
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      background: 'rgba(56, 189, 248, 0.12)',
      border: '1px solid rgba(56, 189, 248, 0.35)',
      color: '#38bdf8',
      borderRadius: '9999px',
      padding: '4px 12px',
      fontSize: '13px',
      fontWeight: '700',
    });
    this.gemsPill.textContent = '💎 0';
    rightNav.appendChild(this.gemsPill);

    this.devTopupBtn = document.createElement('button');
    this.devTopupBtn.textContent = '+100 💎 (Dev)';
    Object.assign(this.devTopupBtn.style, {
      display: 'none',
      background: '#047857',
      color: '#a7f3d0',
      border: '1px solid #10b981',
      borderRadius: '8px',
      padding: '4px 10px',
      fontSize: '12px',
      fontWeight: '700',
      cursor: 'pointer',
    });
    this.devTopupBtn.addEventListener('click', async () => {
      try {
        const res = await fetch('/api/payments/dev-topup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ amount: 100, eventId: `dev_${Date.now()}` }),
        });
        if (res.ok) {
          this.onStateChange();
        }
      } catch {
        // Dev top-up error ignored
      }
    });
    rightNav.appendChild(this.devTopupBtn);

    this.userStatusContainer = document.createElement('div');
    Object.assign(this.userStatusContainer.style, {
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
    });
    rightNav.appendChild(this.userStatusContainer);

    this.topBar.appendChild(rightNav);
    container.appendChild(this.topBar);

    // 2. Auth Modal
    this.modalOverlay = document.createElement('div');
    Object.assign(this.modalOverlay.style, {
      position: 'absolute',
      inset: '0',
      background: 'rgba(7, 10, 18, 0.88)',
      backdropFilter: 'blur(8px)',
      display: 'none',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: '200',
      fontFamily: "'Inter', system-ui, sans-serif",
      userSelect: 'none',
      color: '#e2e8f0',
    });

    this.modalContent = document.createElement('div');
    Object.assign(this.modalContent.style, {
      width: '420px',
      maxWidth: '92vw',
      background: '#0f172a',
      border: '1px solid #1e293b',
      borderRadius: '16px',
      padding: '28px',
      boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.85)',
      display: 'flex',
      flexDirection: 'column',
      gap: '18px',
    });

    this.buildModalContent();
    this.modalOverlay.appendChild(this.modalContent);
    container.appendChild(this.modalOverlay);
  }

  private buildModalContent(): void {
    const headerRow = document.createElement('div');
    Object.assign(headerRow.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
    });

    this.modalTitleEl = document.createElement('h2');
    this.modalTitleEl.textContent = 'Account & Authentication';
    this.modalTitleEl.style.fontSize = '18px';
    this.modalTitleEl.style.fontWeight = '800';
    this.modalTitleEl.style.color = '#ffffff';

    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕';
    Object.assign(closeBtn.style, {
      background: 'transparent',
      border: 'none',
      color: '#94a3b8',
      fontSize: '18px',
      cursor: 'pointer',
      padding: '4px 8px',
    });
    closeBtn.addEventListener('click', () => this.closeModal());
    headerRow.appendChild(this.modalTitleEl);
    headerRow.appendChild(closeBtn);
    this.modalContent.appendChild(headerRow);

    // Mode Toggle (Login / Register)
    this.modalModeTabs = document.createElement('div');
    Object.assign(this.modalModeTabs.style, {
      display: 'grid',
      gridTemplateColumns: '1fr 1fr',
      background: '#090d16',
      padding: '4px',
      borderRadius: '8px',
      gap: '4px',
    });

    this.loginTabBtn = document.createElement('button');
    this.loginTabBtn.textContent = 'Login';
    this.registerTabBtn = document.createElement('button');
    this.registerTabBtn.textContent = 'Register';

    this.loginTabBtn.addEventListener('click', () => this.setModalMode('login'));
    this.registerTabBtn.addEventListener('click', () =>
      this.setModalMode('register')
    );

    this.modalModeTabs.appendChild(this.loginTabBtn);
    this.modalModeTabs.appendChild(this.registerTabBtn);
    this.modalContent.appendChild(this.modalModeTabs);

    // Hint box
    this.modalHintBox = document.createElement('div');
    Object.assign(this.modalHintBox.style, {
      background: 'rgba(56, 189, 248, 0.08)',
      border: '1px solid rgba(56, 189, 248, 0.25)',
      borderRadius: '8px',
      padding: '10px 14px',
      fontSize: '12px',
      color: '#93c5fd',
      lineHeight: '1.4',
    });
    this.modalContent.appendChild(this.modalHintBox);

    // Inputs
    const inputStyle: Partial<CSSStyleDeclaration> = {
      background: '#070a12',
      border: '1px solid #334155',
      borderRadius: '8px',
      padding: '12px 14px',
      color: '#ffffff',
      fontSize: '14px',
      outline: 'none',
    };

    const inputGroup = document.createElement('div');
    Object.assign(inputGroup.style, {
      display: 'flex',
      flexDirection: 'column',
      gap: '10px',
    });

    this.modalIdentifierInput = document.createElement('input');
    this.modalIdentifierInput.type = 'text';
    this.modalIdentifierInput.placeholder = 'Username or Email';
    this.modalIdentifierInput.autocomplete = 'username';
    Object.assign(this.modalIdentifierInput.style, inputStyle);

    this.modalEmailInput = document.createElement('input');
    this.modalEmailInput.type = 'email';
    this.modalEmailInput.placeholder = 'Email address';
    this.modalEmailInput.autocomplete = 'email';
    Object.assign(this.modalEmailInput.style, inputStyle);

    this.modalUsernameInput = document.createElement('input');
    this.modalUsernameInput.type = 'text';
    this.modalUsernameInput.placeholder = 'Username (3-16 chars, a-z 0-9 _)';
    this.modalUsernameInput.maxLength = 16;
    this.modalUsernameInput.autocomplete = 'username';
    Object.assign(this.modalUsernameInput.style, inputStyle);

    this.modalPasswordInput = document.createElement('input');
    this.modalPasswordInput.type = 'password';
    this.modalPasswordInput.placeholder = 'Password (at least 8 chars)';
    this.modalPasswordInput.autocomplete = 'current-password';
    Object.assign(this.modalPasswordInput.style, inputStyle);

    this.forgotPasswordRow = document.createElement('div');
    Object.assign(this.forgotPasswordRow.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
    });

    this.forgotPasswordBtn = document.createElement('button');
    this.forgotPasswordBtn.type = 'button';
    this.forgotPasswordBtn.textContent = 'Forgot password?';
    Object.assign(this.forgotPasswordBtn.style, {
      background: 'transparent',
      border: 'none',
      color: '#38bdf8',
      fontSize: '12px',
      fontWeight: '600',
      cursor: 'pointer',
      padding: '0',
    });
    this.forgotPasswordBtn.addEventListener('click', () =>
      this.setModalMode('forgot-password')
    );

    this.backToLoginBtn = document.createElement('button');
    this.backToLoginBtn.type = 'button';
    this.backToLoginBtn.textContent = '← Back to Login';
    Object.assign(this.backToLoginBtn.style, {
      background: 'transparent',
      border: 'none',
      color: '#94a3b8',
      fontSize: '12px',
      fontWeight: '600',
      cursor: 'pointer',
      padding: '0',
    });
    this.backToLoginBtn.addEventListener('click', () =>
      this.setModalMode('login')
    );

    this.forgotPasswordRow.appendChild(this.forgotPasswordBtn);
    this.forgotPasswordRow.appendChild(this.backToLoginBtn);

    inputGroup.appendChild(this.modalIdentifierInput);
    inputGroup.appendChild(this.modalEmailInput);
    inputGroup.appendChild(this.modalUsernameInput);
    inputGroup.appendChild(this.modalPasswordInput);
    inputGroup.appendChild(this.forgotPasswordRow);
    this.modalContent.appendChild(inputGroup);

    this.modalStatusMsg = document.createElement('div');
    Object.assign(this.modalStatusMsg.style, {
      color: '#f87171',
      fontSize: '12px',
      fontWeight: '600',
      minHeight: '16px',
    });
    this.modalContent.appendChild(this.modalStatusMsg);

    this.modalSubmitBtn = document.createElement('button');
    this.modalSubmitBtn.textContent = 'Login';
    Object.assign(this.modalSubmitBtn.style, {
      background: 'linear-gradient(135deg, #00a8ff 0%, #0066cc 100%)',
      color: '#ffffff',
      border: 'none',
      borderRadius: '8px',
      padding: '13px',
      fontSize: '15px',
      fontWeight: '700',
      cursor: 'pointer',
      boxShadow: '0 4px 14px rgba(0, 168, 255, 0.35)',
    });

    const onEnter = (e: KeyboardEvent) => {
      if (e.key === 'Enter') this.handleAuthSubmit();
    };
    this.modalSubmitBtn.addEventListener('click', () => this.handleAuthSubmit());
    this.modalIdentifierInput.addEventListener('keydown', onEnter);
    this.modalEmailInput.addEventListener('keydown', onEnter);
    this.modalUsernameInput.addEventListener('keydown', onEnter);
    this.modalPasswordInput.addEventListener('keydown', onEnter);

    this.modalContent.appendChild(this.modalSubmitBtn);

    // Social OAuth section (Discord / Google)
    this.socialSection = document.createElement('div');
    Object.assign(this.socialSection.style, {
      display: 'flex',
      flexDirection: 'column',
      gap: '10px',
      marginTop: '4px',
    });

    const divider = document.createElement('div');
    Object.assign(divider.style, {
      display: 'flex',
      alignItems: 'center',
      gap: '10px',
      color: '#64748b',
      fontSize: '11px',
      fontWeight: '700',
      letterSpacing: '0.8px',
    });
    divider.innerHTML = `
      <span style="flex:1;height:1px;background:#1e293b;"></span>
      <span>OR CONTINUE WITH</span>
      <span style="flex:1;height:1px;background:#1e293b;"></span>
    `;
    this.socialSection.appendChild(divider);

    const socialBtnRow = document.createElement('div');
    Object.assign(socialBtnRow.style, {
      display: 'grid',
      gridTemplateColumns: '1fr 1fr',
      gap: '10px',
    });

    this.discordBtn = document.createElement('button');
    this.discordBtn.type = 'button';
    this.discordBtn.textContent = 'Discord';
    Object.assign(this.discordBtn.style, {
      background: '#5865F2',
      color: '#ffffff',
      border: 'none',
      borderRadius: '8px',
      padding: '10px 12px',
      fontSize: '13px',
      fontWeight: '700',
      cursor: 'pointer',
    });
    this.discordBtn.addEventListener('click', () =>
      this.handleSocialLogin('discord')
    );

    this.googleBtn = document.createElement('button');
    this.googleBtn.type = 'button';
    this.googleBtn.textContent = 'Google';
    Object.assign(this.googleBtn.style, {
      background: '#f8fafc',
      color: '#0f172a',
      border: 'none',
      borderRadius: '8px',
      padding: '10px 12px',
      fontSize: '13px',
      fontWeight: '700',
      cursor: 'pointer',
    });
    this.googleBtn.addEventListener('click', () =>
      this.handleSocialLogin('google')
    );

    socialBtnRow.appendChild(this.discordBtn);
    socialBtnRow.appendChild(this.googleBtn);
    this.socialSection.appendChild(socialBtnRow);

    this.socialConfigHint = document.createElement('div');
    Object.assign(this.socialConfigHint.style, {
      fontSize: '11px',
      color: '#64748b',
      textAlign: 'center',
      display: 'none',
    });
    this.socialSection.appendChild(this.socialConfigHint);

    this.modalContent.appendChild(this.socialSection);

    this.setModalMode('login');
  }

  private styleTabButton(btn: HTMLButtonElement, active: boolean): void {
    Object.assign(btn.style, {
      padding: '8px 0',
      borderRadius: '6px',
      border: 'none',
      background: active ? '#1e293b' : 'transparent',
      color: active ? '#ffffff' : '#94a3b8',
      fontWeight: active ? '700' : '500',
      fontSize: '13px',
      cursor: 'pointer',
      transition: 'all 0.15s ease',
    });
  }

  private setModalMessage(text: string, isError = true): void {
    this.modalStatusMsg.style.color = isError ? '#f87171' : '#34d399';
    this.modalStatusMsg.textContent = text;
  }

  private setModalMode(mode: AuthModalMode): void {
    this.mode = mode;
    this.setModalMessage('', true);

    this.modalModeTabs.style.display =
      mode === 'login' || mode === 'register' ? 'grid' : 'none';
    this.styleTabButton(this.loginTabBtn, mode === 'login');
    this.styleTabButton(this.registerTabBtn, mode === 'register');

    this.modalIdentifierInput.style.display =
      mode === 'login' ? 'block' : 'none';
    this.modalEmailInput.style.display =
      mode === 'register' || mode === 'forgot-password' ? 'block' : 'none';
    this.modalUsernameInput.style.display =
      mode === 'register' ? 'block' : 'none';
    this.modalPasswordInput.style.display =
      mode === 'login' || mode === 'register' || mode === 'reset-password'
        ? 'block'
        : 'none';

    this.forgotPasswordBtn.style.display =
      mode === 'login' ? 'inline-block' : 'none';
    this.backToLoginBtn.style.display =
      mode === 'forgot-password' || mode === 'reset-password'
        ? 'inline-block'
        : 'none';
    this.forgotPasswordRow.style.display =
      mode === 'login' ||
      mode === 'forgot-password' ||
      mode === 'reset-password'
        ? 'flex'
        : 'none';

    this.socialSection.style.display =
      mode === 'login' || mode === 'register' ? 'flex' : 'none';

    if (mode === 'login') {
      this.modalTitleEl.textContent = 'Account & Authentication';
      this.modalHintBox.textContent =
        'Guest progress (Boss Tokens & Season XP) is claimed automatically after login.';
      this.modalPasswordInput.placeholder = 'Password';
      this.modalPasswordInput.autocomplete = 'current-password';
      this.modalSubmitBtn.textContent = 'Login';
    } else if (mode === 'register') {
      this.modalTitleEl.textContent = 'Create Account';
      this.modalHintBox.textContent =
        'Pick a unique Arena username and email. Any earned guest loot transfers to your new account.';
      this.modalPasswordInput.placeholder = 'Password (at least 8 chars)';
      this.modalPasswordInput.autocomplete = 'new-password';
      this.modalSubmitBtn.textContent = 'Register & Start';
    } else if (mode === 'forgot-password') {
      this.modalTitleEl.textContent = 'Reset Password';
      this.modalHintBox.textContent =
        'Enter your account email. We will send a reset link (in dev mode, check the server console).';
      this.modalSubmitBtn.textContent = 'Send Reset Link';
    } else {
      this.modalTitleEl.textContent = 'Choose New Password';
      this.modalHintBox.textContent =
        'Enter your new password below to complete the password reset.';
      this.modalPasswordInput.placeholder = 'New password (at least 8 chars)';
      this.modalPasswordInput.autocomplete = 'new-password';
      this.modalSubmitBtn.textContent = 'Update Password';
    }

    this.refreshSocialButtons();
  }

  private refreshSocialButtons(): void {
    const enabled = new Set(
      this.currentState?.authMeta?.enabledSocialProviders ?? []
    );

    const configureBtn = (
      btn: HTMLButtonElement,
      provider: SocialProviderId,
      label: string
    ) => {
      const isEnabled = enabled.has(provider);
      btn.disabled = !isEnabled;
      btn.style.opacity = isEnabled ? '1' : '0.45';
      btn.style.cursor = isEnabled ? 'pointer' : 'not-allowed';
      btn.title = isEnabled
        ? `Continue with ${label}`
        : `${label} OAuth is not configured on the server`;
    };

    configureBtn(this.discordBtn, 'discord', 'Discord');
    configureBtn(this.googleBtn, 'google', 'Google');

    const missing: string[] = [];
    if (!enabled.has('discord')) missing.push('DISCORD_CLIENT_ID');
    if (!enabled.has('google')) missing.push('GOOGLE_CLIENT_ID');
    if (missing.length > 0 && this.currentState) {
      this.socialConfigHint.style.display = 'block';
      this.socialConfigHint.textContent = `OAuth disabled until ${missing.join(' / ')} configured in .env`;
    } else {
      this.socialConfigHint.style.display = 'none';
    }
  }

  private async handleSocialLogin(provider: SocialProviderId): Promise<void> {
    const enabled = new Set(
      this.currentState?.authMeta?.enabledSocialProviders ?? []
    );
    if (!enabled.has(provider)) {
      this.setModalMessage(
        `${provider} login is not configured on this server yet.`
      );
      return;
    }

    this.setModalMessage('Redirecting...', false);
    sessionStorage.setItem('ta_claim_after_oauth', '1');
    try {
      const res = await authClient.signIn.social({
        provider,
        callbackURL: `${window.location.origin}/`,
      });
      if (res?.error) {
        sessionStorage.removeItem('ta_claim_after_oauth');
        this.setModalMessage(
          res.error.message || `Failed to start ${provider} sign-in.`
        );
      }
    } catch {
      sessionStorage.removeItem('ta_claim_after_oauth');
      this.setModalMessage(`Failed to reach ${provider} login.`);
    }
  }

  private async handleAuthSubmit(): Promise<void> {
    this.modalSubmitBtn.disabled = true;
    this.modalSubmitBtn.style.opacity = '0.6';
    this.setModalMessage('Please wait...', false);

    try {
      if (this.mode === 'forgot-password') {
        const email = this.modalEmailInput.value.trim().toLowerCase();
        if (!EMAIL_BASIC_REGEX.test(email)) {
          this.setModalMessage('Please enter a valid email address.');
          return;
        }
        const res = await authClient.requestPasswordReset({
          email,
          redirectTo: `${window.location.origin}/`,
        });
        if (res.error) {
          this.setModalMessage(
            res.error.message || 'Could not send reset email.'
          );
          return;
        }
        this.setModalMessage(
          'If an account exists for that email, a reset link has been sent.',
          false
        );
        return;
      }

      if (this.mode === 'reset-password') {
        const newPassword = this.modalPasswordInput.value;
        if (!newPassword || newPassword.length < 8) {
          this.setModalMessage('Password must have at least 8 characters.');
          return;
        }
        const res = await authClient.resetPassword({
          newPassword,
          token: this.resetToken,
        });
        if (res.error) {
          this.setModalMessage(
            res.error.message || 'Invalid or expired reset link.'
          );
          return;
        }
        this.modalPasswordInput.value = '';
        this.resetToken = '';
        this.setModalMode('login');
        this.setModalMessage('Password updated! You can log in now.', false);
        return;
      }

      if (this.mode === 'register') {
        const email = this.modalEmailInput.value.trim().toLowerCase();
        const username = this.modalUsernameInput.value.trim();
        const password = this.modalPasswordInput.value;

        if (!EMAIL_BASIC_REGEX.test(email)) {
          this.setModalMessage('Please enter a valid email address.');
          return;
        }
        if (!USERNAME_REGEX.test(username)) {
          this.setModalMessage(
            'Username must be 3 to 16 chars (letters, numbers, underscore).'
          );
          return;
        }
        if (!password || password.length < 8) {
          this.setModalMessage('Password must have at least 8 characters.');
          return;
        }

        const res = await authClient.signUp.email({
          email,
          password,
          name: username,
          username,
        });
        if (res.error) {
          this.setModalMessage(res.error.message || 'Registration failed.');
          return;
        }

        await claimGuestLootFromStorage();
        this.modalPasswordInput.value = '';
        this.closeModal();
        this.onStateChange();
        return;
      }

      // Login mode (accepts username OR email)
      const identifier = this.modalIdentifierInput.value.trim();
      const password = this.modalPasswordInput.value;
      if (!identifier || !password) {
        this.setModalMessage('Enter your username/email and password.');
        return;
      }

      const res = identifier.includes('@')
        ? await authClient.signIn.email({
            email: identifier.toLowerCase(),
            password,
          })
        : await authClient.signIn.username({
            username: identifier,
            password,
          });

      if (res.error) {
        this.setModalMessage(
          res.error.message || 'Invalid username/email or password.'
        );
        return;
      }

      await claimGuestLootFromStorage();
      this.modalPasswordInput.value = '';
      this.closeModal();
      this.onStateChange();
    } catch {
      this.setModalMessage('Connection to server failed.');
    } finally {
      this.modalSubmitBtn.disabled = false;
      this.modalSubmitBtn.style.opacity = '1';
    }
  }

  public openModal(mode: 'login' | 'register' = 'login'): void {
    this.setModalMode(mode);
    this.modalOverlay.style.display = 'flex';
    if (mode === 'register') {
      this.modalEmailInput.focus();
    } else {
      this.modalIdentifierInput.focus();
    }
  }

  public openResetPasswordModal(token: string): void {
    this.resetToken = token;
    this.setModalMode('reset-password');
    this.modalOverlay.style.display = 'flex';
    this.modalPasswordInput.focus();
  }

  public showModalError(message: string): void {
    this.setModalMode('login');
    this.setModalMessage(message, true);
    this.modalOverlay.style.display = 'flex';
  }

  public closeModal(): void {
    this.modalOverlay.style.display = 'none';
  }

  public update(state: ClientMetaState): void {
    this.currentState = state;
    this.refreshSocialButtons();

    const tokens = state.profile
      ? state.profile.bossTokens
      : state.guestProgress?.bossTokens ?? 0;
    const gems = state.profile?.premiumGems ?? 0;

    this.tokensPill.textContent = `🪙 ${tokens}`;
    this.gemsPill.textContent = `💎 ${gems}`;

    if (state.devPaymentsEnabled && state.authenticated) {
      this.devTopupBtn.style.display = 'block';
    } else {
      this.devTopupBtn.style.display = 'none';
    }

    this.userStatusContainer.innerHTML = '';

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
        this.guestLootBadge.style.display = 'block';
        this.guestLootBadge.textContent = `Unclaimed Loot: 🪙 ${state.guestProgress.bossTokens} · ⭐ ${state.guestProgress.seasonXp} XP`;
      } else {
        this.guestLootBadge.style.display = 'none';
      }

      const authBtn = document.createElement('button');
      authBtn.textContent = 'Create Account / Login';
      Object.assign(authBtn.style, {
        background: '#00a8ff',
        color: '#ffffff',
        border: 'none',
        borderRadius: '8px',
        padding: '6px 14px',
        fontSize: '13px',
        fontWeight: '700',
        cursor: 'pointer',
      });
      authBtn.addEventListener('click', () => this.openModal('login'));
      this.userStatusContainer.appendChild(authBtn);
    } else {
      this.guestLootBadge.style.display = 'none';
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
        verifyBtn.textContent = 'Verify Email';
        verifyBtn.title = `Send verification email to ${state.authMeta.email}`;
        Object.assign(verifyBtn.style, {
          background: 'rgba(245, 158, 11, 0.16)',
          color: '#fbbf24',
          border: '1px solid rgba(245, 158, 11, 0.4)',
          borderRadius: '8px',
          padding: '5px 10px',
          fontSize: '11px',
          fontWeight: '700',
          cursor: 'pointer',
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
        claimGuestBtn.textContent = `Claim Guest Loot (🪙 ${state.guestProgress.bossTokens})`;
        Object.assign(claimGuestBtn.style, {
          background: '#ea580c',
          color: '#ffffff',
          border: 'none',
          borderRadius: '8px',
          padding: '6px 12px',
          fontSize: '12px',
          fontWeight: '700',
          cursor: 'pointer',
        });
        claimGuestBtn.addEventListener('click', async () => {
          if (await claimGuestLootFromStorage()) {
            this.onStateChange();
          }
        });
        this.userStatusContainer.appendChild(claimGuestBtn);
      }

      const logoutBtn = document.createElement('button');
      logoutBtn.textContent = 'Logout';
      Object.assign(logoutBtn.style, {
        background: '#334155',
        color: '#cbd5e1',
        border: 'none',
        borderRadius: '8px',
        padding: '6px 12px',
        fontSize: '12px',
        fontWeight: '600',
        cursor: 'pointer',
      });
      logoutBtn.addEventListener('click', async () => {
        try {
          await authClient.signOut();
        } finally {
          this.onStateChange();
        }
      });
      this.userStatusContainer.appendChild(logoutBtn);
    }
  }

  public show(): void {
    this.topBar.style.display = 'flex';
  }

  public hide(): void {
    this.topBar.style.display = 'none';
    this.closeModal();
  }
}
