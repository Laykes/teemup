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

export interface ClientMetaState {
  authenticated: boolean;
  profile: ClientAccountProfile | null;
  seasonProgress: ClientSeasonProgress | null;
  guestProgress: { bossTokens: number; seasonXp: number; claimed: boolean } | null;
  devPaymentsEnabled?: boolean;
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

  private isRegisterMode = false;
  private modalUsernameInput!: HTMLInputElement;
  private modalPasswordInput!: HTMLInputElement;
  private modalErrorMsg!: HTMLElement;
  private modalSubmitBtn!: HTMLButtonElement;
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

    const title = document.createElement('h2');
    title.textContent = 'Account & Authentifizierung';
    title.style.fontSize = '18px';
    title.style.fontWeight = '800';
    title.style.color = '#ffffff';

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
    headerRow.appendChild(title);
    headerRow.appendChild(closeBtn);
    this.modalContent.appendChild(headerRow);

    // Mode Toggle
    const modeTabs = document.createElement('div');
    Object.assign(modeTabs.style, {
      display: 'grid',
      gridTemplateColumns: '1fr 1fr',
      background: '#090d16',
      padding: '4px',
      borderRadius: '8px',
      gap: '4px',
    });

    const loginTab = document.createElement('button');
    loginTab.textContent = 'Anmelden';
    const registerTab = document.createElement('button');
    registerTab.textContent = 'Registrieren';

    const setTabStyle = (btn: HTMLButtonElement, active: boolean) => {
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
    };

    setTabStyle(loginTab, !this.isRegisterMode);
    setTabStyle(registerTab, this.isRegisterMode);

    loginTab.addEventListener('click', () => {
      this.isRegisterMode = false;
      setTabStyle(loginTab, true);
      setTabStyle(registerTab, false);
      this.modalSubmitBtn.textContent = 'Anmelden';
      this.modalErrorMsg.textContent = '';
    });
    registerTab.addEventListener('click', () => {
      this.isRegisterMode = true;
      setTabStyle(loginTab, false);
      setTabStyle(registerTab, true);
      this.modalSubmitBtn.textContent = 'Registrieren & Starten';
      this.modalErrorMsg.textContent = '';
    });

    modeTabs.appendChild(loginTab);
    modeTabs.appendChild(registerTab);
    this.modalContent.appendChild(modeTabs);

    // Hint box
    const hintBox = document.createElement('div');
    Object.assign(hintBox.style, {
      background: 'rgba(56, 189, 248, 0.08)',
      border: '1px solid rgba(56, 189, 248, 0.25)',
      borderRadius: '8px',
      padding: '10px 14px',
      fontSize: '12px',
      color: '#93c5fd',
      lineHeight: '1.4',
    });
    hintBox.textContent =
      'Dein aktueller Gast-Fortschritt (Boss-Tokens & Saison-XP) wird beim Login/Registrieren automatisch mit 1 Klick übernommen.';
    this.modalContent.appendChild(hintBox);

    // Inputs
    const inputGroup = document.createElement('div');
    Object.assign(inputGroup.style, {
      display: 'flex',
      flexDirection: 'column',
      gap: '12px',
    });

    this.modalUsernameInput = document.createElement('input');
    this.modalUsernameInput.type = 'text';
    this.modalUsernameInput.placeholder = 'Benutzername (3-16 Zeichen, a-z 0-9 _)';
    this.modalUsernameInput.maxLength = 16;
    Object.assign(this.modalUsernameInput.style, {
      background: '#070a12',
      border: '1px solid #334155',
      borderRadius: '8px',
      padding: '12px 14px',
      color: '#ffffff',
      fontSize: '14px',
      outline: 'none',
    });

    this.modalPasswordInput = document.createElement('input');
    this.modalPasswordInput.type = 'password';
    this.modalPasswordInput.placeholder = 'Passwort (mindestens 8 Zeichen)';
    Object.assign(this.modalPasswordInput.style, {
      background: '#070a12',
      border: '1px solid #334155',
      borderRadius: '8px',
      padding: '12px 14px',
      color: '#ffffff',
      fontSize: '14px',
      outline: 'none',
    });

    inputGroup.appendChild(this.modalUsernameInput);
    inputGroup.appendChild(this.modalPasswordInput);
    this.modalContent.appendChild(inputGroup);

    this.modalErrorMsg = document.createElement('div');
    Object.assign(this.modalErrorMsg.style, {
      color: '#f87171',
      fontSize: '12px',
      fontWeight: '600',
      minHeight: '16px',
    });
    this.modalContent.appendChild(this.modalErrorMsg);

    this.modalSubmitBtn = document.createElement('button');
    this.modalSubmitBtn.textContent = 'Anmelden';
    Object.assign(this.modalSubmitBtn.style, {
      background: 'linear-gradient(135deg, #00a8ff 0%, #0066cc 100%)',
      color: '#ffffff',
      border: 'none',
      borderRadius: '8px',
      padding: '14px',
      fontSize: '15px',
      fontWeight: '700',
      cursor: 'pointer',
      boxShadow: '0 4px 14px rgba(0, 168, 255, 0.35)',
    });

    this.modalSubmitBtn.addEventListener('click', () => this.handleAuthSubmit());
    this.modalPasswordInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.handleAuthSubmit();
    });
    this.modalUsernameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.handleAuthSubmit();
    });

    this.modalContent.appendChild(this.modalSubmitBtn);
  }

  private async handleAuthSubmit(): Promise<void> {
    const username = this.modalUsernameInput.value.trim();
    const password = this.modalPasswordInput.value;
    const guestToken = localStorage.getItem('ta_guest_token') || undefined;

    if (!username || username.length < 3) {
      this.modalErrorMsg.textContent = 'Benutzername muss mindestens 3 Zeichen haben.';
      return;
    }
    if (!password || password.length < 8) {
      this.modalErrorMsg.textContent = 'Passwort muss mindestens 8 Zeichen haben.';
      return;
    }

    const endpoint = this.isRegisterMode ? '/api/auth/register' : '/api/auth/login';
    this.modalSubmitBtn.disabled = true;
    this.modalSubmitBtn.style.opacity = '0.6';
    this.modalErrorMsg.textContent = 'Bitte warten...';

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, guestToken }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        this.modalErrorMsg.textContent =
          data.error || data.message || `Aktion fehlgeschlagen (${res.status})`;
        this.modalSubmitBtn.disabled = false;
        this.modalSubmitBtn.style.opacity = '1';
        return;
      }

      this.modalPasswordInput.value = '';
      this.closeModal();
      this.onStateChange();
    } catch {
      this.modalErrorMsg.textContent = 'Verbindung zum Server fehlgeschlagen.';
    } finally {
      this.modalSubmitBtn.disabled = false;
      this.modalSubmitBtn.style.opacity = '1';
    }
  }

  public openModal(mode?: 'login' | 'register'): void {
    if (mode === 'register') {
      this.isRegisterMode = true;
      this.modalSubmitBtn.textContent = 'Registrieren & Starten';
    } else {
      this.isRegisterMode = false;
      this.modalSubmitBtn.textContent = 'Anmelden';
    }
    this.modalErrorMsg.textContent = '';
    this.modalOverlay.style.display = 'flex';
    this.modalUsernameInput.focus();
  }

  public closeModal(): void {
    this.modalOverlay.style.display = 'none';
  }

  public update(state: ClientMetaState): void {
    this.currentState = state;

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
      // Guest mode
      const guestBadge = document.createElement('span');
      guestBadge.textContent = 'Gast-Modus';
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
        this.guestLootBadge.textContent = `Ungesicherte Beute: 🪙 ${state.guestProgress.bossTokens} · ⭐ ${state.guestProgress.seasonXp} XP`;
      } else {
        this.guestLootBadge.style.display = 'none';
      }

      const authBtn = document.createElement('button');
      authBtn.textContent = 'Account erstellen / Login';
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
      authBtn.addEventListener('click', () => this.openModal());
      this.userStatusContainer.appendChild(authBtn);
    } else {
      // Logged in
      this.guestLootBadge.style.display = 'none';
      const userBadge = document.createElement('span');
      userBadge.textContent = `👤 ${state.profile?.username ?? 'Pilot'}`;
      Object.assign(userBadge.style, {
        fontSize: '13px',
        color: '#38bdf8',
        fontWeight: '700',
      });
      this.userStatusContainer.appendChild(userBadge);

      if (
        state.guestProgress &&
        !state.guestProgress.claimed &&
        (state.guestProgress.bossTokens > 0 || state.guestProgress.seasonXp > 0)
      ) {
        const claimGuestBtn = document.createElement('button');
        claimGuestBtn.textContent = `Gast-Beute übernehmen (🪙 ${state.guestProgress.bossTokens})`;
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
          try {
            const guestToken = localStorage.getItem('ta_guest_token') || '';
            const res = await fetch('/api/auth/claim-guest', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ guestToken }),
            });
            if (res.ok) {
              this.onStateChange();
            }
          } catch {
            // Claim error ignored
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
          await fetch('/api/auth/logout', { method: 'POST' });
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
