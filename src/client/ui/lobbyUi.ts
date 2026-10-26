import { ROLE_CONFIGS } from '../../shared/config.js';
import { COSMETIC_ITEMS } from '../../shared/cosmetics.js';
import type { Role } from '../../shared/types.js';

export interface LobbyJoinPayload {
  name: string;
  role: Role;
}

export class LobbyUi {
  private readonly root: HTMLElement;
  private selectedRole: Role = 'DD';
  private readonly nameInput: HTMLInputElement;
  private readonly roleCards = new Map<Role, HTMLElement>();
  private readonly loadoutSummaryBar: HTMLElement;

  constructor(
    container: HTMLElement,
    private readonly onJoin: (payload: LobbyJoinPayload) => void,
    private readonly onOpenShop?: () => void,
    private readonly onOpenBattlePass?: () => void
  ) {
    this.root = document.createElement('div');
    this.root.id = 'lobby-overlay';
    Object.assign(this.root.style, {
      position: 'absolute',
      inset: '0',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'rgba(7, 10, 18, 0.88)',
      backdropFilter: 'blur(8px)',
      zIndex: '100',
      color: '#e6edf3',
      fontFamily: "'Inter', system-ui, sans-serif",
      userSelect: 'none',
    });

    const panel = document.createElement('div');
    Object.assign(panel.style, {
      width: '680px',
      maxWidth: '92vw',
      background: 'rgba(15, 23, 42, 0.95)',
      border: '1px solid #1e293b',
      borderRadius: '16px',
      padding: '32px',
      boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.7)',
      display: 'flex',
      flexDirection: 'column',
      gap: '24px',
    });

    const header = document.createElement('div');
    header.style.textAlign = 'center';
    header.innerHTML = `
      <h1 style="font-size: 32px; font-weight: 900; letter-spacing: 2px; color: #ffffff; margin-bottom: 6px;">
        TRINITY <span style="color: #ff2a55;">ARENA</span>
      </h1>
      <p style="font-size: 13px; color: #94a3b8; letter-spacing: 0.5px;">
        <span style="color: #e2e8f0; font-weight: 600;">WASD</span> Bewegen &nbsp;·&nbsp;
        <span style="color: #e2e8f0; font-weight: 600;">Maus</span> Zielen &nbsp;·&nbsp;
        <span style="color: #e2e8f0; font-weight: 600;">LMB</span> Fähigkeit 1 &nbsp;·&nbsp;
        <span style="color: #e2e8f0; font-weight: 600;">RMB / Leertaste</span> Fähigkeit 2
      </p>
    `;
    panel.appendChild(header);

    const nameRow = document.createElement('div');
    nameRow.style.display = 'flex';
    nameRow.style.flexDirection = 'column';
    nameRow.style.gap = '8px';

    const nameLabel = document.createElement('label');
    nameLabel.textContent = 'PILOTEN-RUFNAME';
    nameLabel.style.fontSize = '12px';
    nameLabel.style.fontWeight = '700';
    nameLabel.style.letterSpacing = '1px';
    nameLabel.style.color = '#94a3b8';

    this.nameInput = document.createElement('input');
    this.nameInput.type = 'text';
    this.nameInput.maxLength = 16;
    const defaultName = `Pilot-${Math.floor(100 + Math.random() * 900)}`;
    this.nameInput.value = defaultName;
    this.nameInput.placeholder = 'Dein Name...';
    Object.assign(this.nameInput.style, {
      padding: '12px 16px',
      background: '#070a12',
      border: '1px solid #334155',
      borderRadius: '8px',
      color: '#ffffff',
      fontSize: '15px',
      fontWeight: '600',
      outline: 'none',
      transition: 'border-color 0.2s',
    });
    this.nameInput.addEventListener('focus', () => {
      this.nameInput.style.borderColor = '#00a8ff';
    });
    this.nameInput.addEventListener('blur', () => {
      this.nameInput.style.borderColor = '#334155';
    });
    this.nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        this.handleJoin();
      }
    });

    nameRow.appendChild(nameLabel);
    nameRow.appendChild(this.nameInput);
    panel.appendChild(nameRow);

    const roleSection = document.createElement('div');
    roleSection.style.display = 'flex';
    roleSection.style.flexDirection = 'column';
    roleSection.style.gap = '8px';

    const roleSectionLabel = document.createElement('div');
    roleSectionLabel.textContent = 'KLASSE WÄHLEN';
    roleSectionLabel.style.fontSize = '12px';
    roleSectionLabel.style.fontWeight = '700';
    roleSectionLabel.style.letterSpacing = '1px';
    roleSectionLabel.style.color = '#94a3b8';
    roleSection.appendChild(roleSectionLabel);

    const rolesContainer = document.createElement('div');
    Object.assign(rolesContainer.style, {
      display: 'grid',
      gridTemplateColumns: 'repeat(3, 1fr)',
      gap: '12px',
    });

    const roles: Role[] = ['DD', 'TANK', 'HEAL'];
    for (const role of roles) {
      const cfg = ROLE_CONFIGS[role];
      const card = document.createElement('div');
      card.dataset.role = role;
      Object.assign(card.style, {
        background: '#0b1120',
        border: '2px solid #1e293b',
        borderRadius: '12px',
        padding: '16px',
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        transition: 'all 0.2s ease',
      });

      card.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: baseline;">
          <span style="font-weight: 800; font-size: 14px; color: ${cfg.color};">${cfg.label}</span>
          <span style="font-size: 11px; color: #94a3b8;">${cfg.hp} HP</span>
        </div>
        <p style="font-size: 11px; color: #64748b; min-height: 28px; line-height: 1.3;">${cfg.subtitle}</p>
        <div style="border-top: 1px solid #1e293b; padding-top: 6px; font-size: 10px; color: #94a3b8; display: flex; flex-direction: column; gap: 4px;">
          <div><strong style="color: #f1f5f9;">[LMB]</strong> ${cfg.ability1.name}</div>
          <div><strong style="color: #f1f5f9;">[RMB]</strong> ${cfg.ability2.name}</div>
        </div>
      `;

      card.addEventListener('click', () => {
        this.selectRole(role);
      });

      this.roleCards.set(role, card);
      rolesContainer.appendChild(card);
    }
    roleSection.appendChild(rolesContainer);
    panel.appendChild(roleSection);

    // Summary bar (Cosmetics & Active Boosts & quick navigation)
    this.loadoutSummaryBar = document.createElement('div');
    Object.assign(this.loadoutSummaryBar.style, {
      background: '#0b1120',
      border: '1px solid #1e293b',
      borderRadius: '8px',
      padding: '10px 14px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '12px',
      fontSize: '12px',
      color: '#94a3b8',
    });
    this.updateActiveBoostsDisplay([], 'default', 'none');
    panel.appendChild(this.loadoutSummaryBar);

    const joinBtn = document.createElement('button');
    joinBtn.textContent = 'ARENA BETRETEN';
    Object.assign(joinBtn.style, {
      background: 'linear-gradient(135deg, #ff2a55 0%, #d81b60 100%)',
      color: '#ffffff',
      border: 'none',
      borderRadius: '8px',
      padding: '16px',
      fontSize: '16px',
      fontWeight: '800',
      letterSpacing: '1.5px',
      cursor: 'pointer',
      boxShadow: '0 4px 14px rgba(255, 42, 85, 0.4)',
      transition: 'transform 0.1s, filter 0.2s',
    });
    joinBtn.addEventListener('mouseenter', () => {
      joinBtn.style.filter = 'brightness(1.15)';
    });
    joinBtn.addEventListener('mouseleave', () => {
      joinBtn.style.filter = 'brightness(1.0)';
    });
    joinBtn.addEventListener('mousedown', () => {
      joinBtn.style.transform = 'scale(0.98)';
    });
    joinBtn.addEventListener('mouseup', () => {
      joinBtn.style.transform = 'scale(1)';
    });
    joinBtn.addEventListener('click', () => {
      this.handleJoin();
    });
    panel.appendChild(joinBtn);

    this.root.appendChild(panel);
    container.appendChild(this.root);

    this.selectRole('DD');
  }

  public setPilotName(name: string): void {
    if (name) {
      this.nameInput.value = name;
    }
  }

  public updateActiveBoostsDisplay(
    activeBoosts: string[],
    equippedSkin: string,
    equippedTrail: string
  ): void {
    const skinName = COSMETIC_ITEMS[equippedSkin]?.name ?? 'Standard-Kern';
    const trailName = COSMETIC_ITEMS[equippedTrail]?.name ?? 'Keine Spur';

    const boostLabels = activeBoosts
      .map((b) => COSMETIC_ITEMS[b]?.name ?? b)
      .join(', ');

    const boostText =
      activeBoosts.length > 0
        ? `<span style="color: #fb923c; font-weight: 700;">⚡ Boosts:</span> <span style="color: #fed7aa;">${boostLabels}</span>`
        : `<span style="color: #64748b;">Keine Boosts aktiv</span>`;

    this.loadoutSummaryBar.innerHTML = `
      <div style="display: flex; flex-direction: column; gap: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
        <div>
          <span style="color: #e2e8f0; font-weight: 600;">🎨 Skin:</span> <span style="color: #38bdf8;">${skinName}</span>
          &nbsp;·&nbsp;
          <span style="color: #e2e8f0; font-weight: 600;">🌠 Trail:</span> <span style="color: #c084fc;">${trailName}</span>
        </div>
        <div>${boostText}</div>
      </div>
      <div style="display: flex; gap: 8px; flex-shrink: 0;">
        <button id="lobby-quick-shop-btn" style="background: #1e293b; border: 1px solid #334155; color: #38bdf8; border-radius: 6px; padding: 5px 10px; font-size: 11px; font-weight: 700; cursor: pointer;">
          🛒 Shop
        </button>
        <button id="lobby-quick-bp-btn" style="background: #1e293b; border: 1px solid #334155; color: #facc15; border-radius: 6px; padding: 5px 10px; font-size: 11px; font-weight: 700; cursor: pointer;">
          🎖️ Pass
        </button>
      </div>
    `;

    const quickShopBtn = this.loadoutSummaryBar.querySelector('#lobby-quick-shop-btn');
    quickShopBtn?.addEventListener('click', () => {
      this.onOpenShop?.();
    });

    const quickBpBtn = this.loadoutSummaryBar.querySelector('#lobby-quick-bp-btn');
    quickBpBtn?.addEventListener('click', () => {
      this.onOpenBattlePass?.();
    });
  }

  public show(): void {
    this.root.style.display = 'flex';
    this.nameInput.focus();
  }

  public hide(): void {
    this.root.style.display = 'none';
  }

  private selectRole(role: Role): void {
    this.selectedRole = role;
    for (const [r, card] of this.roleCards.entries()) {
      const cfg = ROLE_CONFIGS[r];
      if (r === role) {
        card.style.borderColor = cfg.color;
        card.style.boxShadow = `0 0 16px ${cfg.color}33`;
        card.style.background = '#0e182e';
      } else {
        card.style.borderColor = '#1e293b';
        card.style.boxShadow = 'none';
        card.style.background = '#0b1120';
      }
    }
  }

  private handleJoin(): void {
    const rawName = this.nameInput.value.trim();
    const name = rawName.length > 0 ? rawName : 'Pilot';
    this.onJoin({ name, role: this.selectedRole });
  }
}

