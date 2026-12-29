import { authClient } from '../net/authClient.js';
import type {
  AuthModalMode,
  ClientMetaState,
  MetaStore,
  SocialProviderId,
} from '../net/metaStore.js';
import { BaseModal, StatusBanner } from './components/modal.js';

const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,16}$/;
const EMAIL_BASIC_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class AuthModal {
  private readonly modal: BaseModal;
  private readonly statusBanner: StatusBanner;

  private mode: AuthModalMode = 'login';
  private resetToken = '';
  private submitting = false;
  private currentState: ClientMetaState | null = null;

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
  private modalSubmitBtn!: HTMLButtonElement;
  private socialSection!: HTMLElement;
  private discordBtn!: HTMLButtonElement;
  private googleBtn!: HTMLButtonElement;
  private socialConfigHint!: HTMLElement;

  constructor(
    container: HTMLElement,
    private readonly metaStore: MetaStore
  ) {
    this.modal = new BaseModal({
      container,
      id: 'auth-modal-overlay',
      size: 'sm',
    });
    this.statusBanner = new StatusBanner();
    this.buildModalContent();
  }

  private buildModalContent(): void {
    const card = this.modal.getCard();

    const headerRow = document.createElement('div');
    headerRow.className = 'ui-modal-header';

    this.modalTitleEl = document.createElement('h2');
    this.modalTitleEl.className = 'ui-modal-title';
    this.modalTitleEl.style.fontSize = '18px';
    this.modalTitleEl.textContent = 'Account & Authentication';

    const closeBtn = this.modal.createCloseButton();
    headerRow.appendChild(this.modalTitleEl);
    headerRow.appendChild(closeBtn);
    card.appendChild(headerRow);

    // Mode Toggle (Login / Register)
    this.modalModeTabs = document.createElement('div');
    this.modalModeTabs.className = 'ui-mode-tabs';

    this.loginTabBtn = document.createElement('button');
    this.loginTabBtn.type = 'button';
    this.loginTabBtn.textContent = 'Login';
    this.registerTabBtn = document.createElement('button');
    this.registerTabBtn.type = 'button';
    this.registerTabBtn.textContent = 'Register';

    this.loginTabBtn.addEventListener('click', () => this.setModalMode('login'));
    this.registerTabBtn.addEventListener('click', () =>
      this.setModalMode('register')
    );

    this.modalModeTabs.appendChild(this.loginTabBtn);
    this.modalModeTabs.appendChild(this.registerTabBtn);
    card.appendChild(this.modalModeTabs);

    // Hint box
    this.modalHintBox = document.createElement('div');
    this.modalHintBox.className = 'ui-hint-box';
    card.appendChild(this.modalHintBox);

    // Inputs
    const inputGroup = document.createElement('div');
    Object.assign(inputGroup.style, {
      display: 'flex',
      flexDirection: 'column',
      gap: '10px',
    });

    this.modalIdentifierInput = document.createElement('input');
    this.modalIdentifierInput.className = 'ui-input';
    this.modalIdentifierInput.type = 'text';
    this.modalIdentifierInput.placeholder = 'Username or Email';
    this.modalIdentifierInput.autocomplete = 'username';

    this.modalEmailInput = document.createElement('input');
    this.modalEmailInput.className = 'ui-input';
    this.modalEmailInput.type = 'email';
    this.modalEmailInput.placeholder = 'Email address';
    this.modalEmailInput.autocomplete = 'email';

    this.modalUsernameInput = document.createElement('input');
    this.modalUsernameInput.className = 'ui-input';
    this.modalUsernameInput.type = 'text';
    this.modalUsernameInput.placeholder = 'Username (3-16 chars, a-z 0-9 _)';
    this.modalUsernameInput.maxLength = 16;
    this.modalUsernameInput.autocomplete = 'username';

    this.modalPasswordInput = document.createElement('input');
    this.modalPasswordInput.className = 'ui-input';
    this.modalPasswordInput.type = 'password';
    this.modalPasswordInput.placeholder = 'Password (at least 8 chars)';
    this.modalPasswordInput.autocomplete = 'current-password';

    this.forgotPasswordRow = document.createElement('div');
    Object.assign(this.forgotPasswordRow.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
    });

    this.forgotPasswordBtn = document.createElement('button');
    this.forgotPasswordBtn.type = 'button';
    this.forgotPasswordBtn.className = 'ui-btn ui-btn--link';
    this.forgotPasswordBtn.textContent = 'Forgot password?';
    this.forgotPasswordBtn.addEventListener('click', () =>
      this.setModalMode('forgot-password')
    );

    this.backToLoginBtn = document.createElement('button');
    this.backToLoginBtn.type = 'button';
    this.backToLoginBtn.className = 'ui-btn ui-btn--link ui-btn--link-muted';
    this.backToLoginBtn.textContent = '← Back to Login';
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
    card.appendChild(inputGroup);

    card.appendChild(this.statusBanner.el);

    this.modalSubmitBtn = document.createElement('button');
    this.modalSubmitBtn.type = 'button';
    this.modalSubmitBtn.className = 'ui-btn ui-btn--primary';
    this.modalSubmitBtn.textContent = 'Login';
    Object.assign(this.modalSubmitBtn.style, {
      padding: '13px',
      fontSize: '15px',
    });

    const onEnter = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        void this.handleAuthSubmit();
      }
    };
    this.modalSubmitBtn.addEventListener('click', () => {
      void this.handleAuthSubmit();
    });
    this.modalIdentifierInput.addEventListener('keydown', onEnter);
    this.modalEmailInput.addEventListener('keydown', onEnter);
    this.modalUsernameInput.addEventListener('keydown', onEnter);
    this.modalPasswordInput.addEventListener('keydown', onEnter);

    card.appendChild(this.modalSubmitBtn);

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
    const lineLeft = document.createElement('span');
    Object.assign(lineLeft.style, { flex: '1', height: '1px', background: '#1e293b' });
    const dividerLabel = document.createElement('span');
    dividerLabel.textContent = 'OR CONTINUE WITH';
    const lineRight = document.createElement('span');
    Object.assign(lineRight.style, { flex: '1', height: '1px', background: '#1e293b' });
    divider.appendChild(lineLeft);
    divider.appendChild(dividerLabel);
    divider.appendChild(lineRight);
    this.socialSection.appendChild(divider);

    const socialBtnRow = document.createElement('div');
    Object.assign(socialBtnRow.style, {
      display: 'grid',
      gridTemplateColumns: '1fr 1fr',
      gap: '10px',
    });

    this.discordBtn = document.createElement('button');
    this.discordBtn.type = 'button';
    this.discordBtn.className = 'ui-btn ui-btn--discord';
    this.discordBtn.textContent = 'Discord';
    this.discordBtn.addEventListener('click', () => {
      void this.handleSocialLogin('discord');
    });

    this.googleBtn = document.createElement('button');
    this.googleBtn.type = 'button';
    this.googleBtn.className = 'ui-btn ui-btn--google';
    this.googleBtn.textContent = 'Google';
    this.googleBtn.addEventListener('click', () => {
      void this.handleSocialLogin('google');
    });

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

    card.appendChild(this.socialSection);

    this.setModalMode('login');
  }

  private setModalMode(mode: AuthModalMode): void {
    this.mode = mode;
    this.statusBanner.clear();

    this.modalModeTabs.style.display =
      mode === 'login' || mode === 'register' ? 'grid' : 'none';
    this.loginTabBtn.className =
      mode === 'login' ? 'ui-mode-tab ui-mode-tab--active' : 'ui-mode-tab';
    this.registerTabBtn.className =
      mode === 'register' ? 'ui-mode-tab ui-mode-tab--active' : 'ui-mode-tab';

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
        'Unlock permanent Global XP & the Account Talent Tree (+1 starter Talent Point immediately!). Pick a unique Arena username and email — any earned guest loot transfers over.';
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
      this.statusBanner.setMessage(
        `${provider} login is not configured on this server yet.`,
        'error'
      );
      return;
    }

    this.statusBanner.setMessage('Redirecting...', 'success');
    this.metaStore.markClaimAfterOAuth();
    try {
      const res = await authClient.signIn.social({
        provider,
        callbackURL: `${window.location.origin}/`,
      });
      if (res?.error) {
        this.metaStore.clearClaimAfterOAuth();
        this.statusBanner.setMessage(
          res.error.message || `Failed to start ${provider} sign-in.`,
          'error'
        );
      }
    } catch {
      this.metaStore.clearClaimAfterOAuth();
      this.statusBanner.setMessage(
        `Failed to reach ${provider} login.`,
        'error'
      );
    }
  }

  private async handleAuthSubmit(): Promise<void> {
    if (this.submitting) return;
    this.submitting = true;
    this.modalSubmitBtn.disabled = true;
    this.statusBanner.setMessage('Please wait...', 'info');

    try {
      if (this.mode === 'forgot-password') {
        const email = this.modalEmailInput.value.trim().toLowerCase();
        if (!EMAIL_BASIC_REGEX.test(email)) {
          this.statusBanner.setMessage(
            'Please enter a valid email address.',
            'error'
          );
          return;
        }
        const res = await authClient.requestPasswordReset({
          email,
          redirectTo: `${window.location.origin}/`,
        });
        if (res.error) {
          this.statusBanner.setMessage(
            res.error.message || 'Could not send reset email.',
            'error'
          );
          return;
        }
        this.statusBanner.setMessage(
          'If an account exists for that email, a reset link has been sent.',
          'success'
        );
        return;
      }

      if (this.mode === 'reset-password') {
        const newPassword = this.modalPasswordInput.value;
        if (!newPassword || newPassword.length < 8) {
          this.statusBanner.setMessage(
            'Password must have at least 8 characters.',
            'error'
          );
          return;
        }
        const res = await authClient.resetPassword({
          newPassword,
          token: this.resetToken,
        });
        if (res.error) {
          this.statusBanner.setMessage(
            res.error.message || 'Invalid or expired reset link.',
            'error'
          );
          return;
        }
        this.modalPasswordInput.value = '';
        this.resetToken = '';
        this.setModalMode('login');
        this.statusBanner.setMessage(
          'Password updated! You can log in now.',
          'success'
        );
        return;
      }

      if (this.mode === 'register') {
        const email = this.modalEmailInput.value.trim().toLowerCase();
        const username = this.modalUsernameInput.value.trim();
        const password = this.modalPasswordInput.value;

        if (!EMAIL_BASIC_REGEX.test(email)) {
          this.statusBanner.setMessage(
            'Please enter a valid email address.',
            'error'
          );
          return;
        }
        if (!USERNAME_REGEX.test(username)) {
          this.statusBanner.setMessage(
            'Username must be 3 to 16 chars (letters, numbers, underscore).',
            'error'
          );
          return;
        }
        if (!password || password.length < 8) {
          this.statusBanner.setMessage(
            'Password must have at least 8 characters.',
            'error'
          );
          return;
        }

        const res = await authClient.signUp.email({
          email,
          password,
          name: username,
          username,
        });
        if (res.error) {
          this.statusBanner.setMessage(
            res.error.message || 'Registration failed.',
            'error'
          );
          return;
        }

        await this.metaStore.claimGuestLoot();
        this.modalPasswordInput.value = '';
        this.close();
        await this.metaStore.refreshProfile();
        return;
      }

      // Login mode (accepts username OR email)
      const identifier = this.modalIdentifierInput.value.trim();
      const password = this.modalPasswordInput.value;
      if (!identifier || !password) {
        this.statusBanner.setMessage(
          'Enter your username/email and password.',
          'error'
        );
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
        this.statusBanner.setMessage(
          res.error.message || 'Invalid username/email or password.',
          'error'
        );
        return;
      }

      await this.metaStore.claimGuestLoot();
      this.modalPasswordInput.value = '';
      this.close();
      await this.metaStore.refreshProfile();
    } catch {
      this.statusBanner.setMessage('Connection to server failed.', 'error');
    } finally {
      this.submitting = false;
      this.modalSubmitBtn.disabled = false;
    }
  }

  public update(state: ClientMetaState): void {
    this.currentState = state;
    this.refreshSocialButtons();
  }

  public open(mode: 'login' | 'register' = 'login'): void {
    this.setModalMode(mode);
    this.modal.open();
    if (mode === 'register') {
      this.modalEmailInput.focus?.();
    } else {
      this.modalIdentifierInput.focus?.();
    }
  }

  public openResetPassword(token: string): void {
    this.resetToken = token;
    this.setModalMode('reset-password');
    this.modal.open();
    this.modalPasswordInput.focus?.();
  }

  public showError(message: string): void {
    this.setModalMode('login');
    this.statusBanner.setMessage(message, 'error');
    this.modal.open();
  }

  public close(): void {
    this.modal.close();
  }

  public isOpen(): boolean {
    return this.modal.isOpen();
  }

  public destroy(): void {
    this.modal.destroy();
  }
}
