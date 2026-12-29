import { ROLE_CONFIGS } from '../../shared/config.js';
import { COSMETIC_ITEMS } from '../../shared/cosmetics.js';
import { computeAccountProgress } from '../../shared/talents.js';
import type { Role } from '../../shared/types.js';
import type { ClientMetaState } from '../net/metaStore.js';

export interface LobbyJoinPayload {
  name: string;
  role: Role;
}

export class LobbyUi {
  private readonly root: HTMLElement;
  private selectedRole: Role = 'DD';
  private readonly nameInput: HTMLInputElement;
  private readonly roleCards = new Map<Role, HTMLElement>();
  private readonly skinValueEl: HTMLElement;
  private readonly trailValueEl: HTMLElement;
  private readonly boostsRowEl: HTMLElement;
  private readonly accountBannerEl: HTMLElement;
  private readonly quickTalentsBtn: HTMLButtonElement;
  private readonly errorBannerEl: HTMLElement;

  constructor(
    container: HTMLElement,
    private readonly onJoin: (payload: LobbyJoinPayload) => void,
    private readonly onOpenShop?: () => void,
    private readonly onOpenBattlePass?: () => void,
    private readonly onOpenTalents?: () => void,
    private readonly onOpenAuthModal?: (mode?: 'login' | 'register') => void
  ) {
    this.root = document.createElement('div');
    this.root.id = 'lobby-overlay';
    this.root.className = 'ui-lobby';

    const panel = document.createElement('div');
    panel.className = 'ui-lobby__panel';

    // Header
    const header = document.createElement('div');
    header.className = 'ui-lobby__header';

    const title = document.createElement('h1');
    title.className = 'ui-lobby__title';
    const titleMain = document.createElement('span');
    titleMain.textContent = 'TRINITY ';
    const titleAccent = document.createElement('span');
    titleAccent.className = 'ui-topbar__brand-accent';
    titleAccent.textContent = 'ARENA';
    title.appendChild(titleMain);
    title.appendChild(titleAccent);

    const controls = document.createElement('p');
    controls.className = 'ui-lobby__controls';
    const controlParts: Array<[string, string]> = [
      ['WASD', ' Move'],
      ['Mouse', ' Aim'],
      ['LMB', ' Ability 1'],
      ['RMB / Space', ' Ability 2'],
    ];
    controlParts.forEach(([key, desc], index) => {
      if (index > 0) {
        controls.appendChild(document.createTextNode('  ·  '));
      }
      const keySpan = document.createElement('span');
      keySpan.className = 'ui-lobby__controls-key';
      keySpan.textContent = key;
      controls.appendChild(keySpan);
      controls.appendChild(document.createTextNode(desc));
    });

    header.appendChild(title);
    header.appendChild(controls);
    panel.appendChild(header);

    // Pilot name input
    const nameRow = document.createElement('div');
    Object.assign(nameRow.style, {
      display: 'flex',
      flexDirection: 'column',
      gap: '8px',
    });

    const nameLabel = document.createElement('label');
    nameLabel.className = 'ui-lobby__field-label';
    nameLabel.textContent = 'PILOT CALLSIGN';

    this.nameInput = document.createElement('input');
    this.nameInput.className = 'ui-input';
    this.nameInput.type = 'text';
    this.nameInput.maxLength = 16;
    const defaultName = `Pilot-${Math.floor(100 + Math.random() * 900)}`;
    this.nameInput.value = defaultName;
    this.nameInput.placeholder = 'Your name...';
    Object.assign(this.nameInput.style, {
      padding: '12px 16px',
      fontSize: '15px',
      fontWeight: '600',
    });
    this.nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        this.handleJoin();
      }
    });

    nameRow.appendChild(nameLabel);
    nameRow.appendChild(this.nameInput);
    panel.appendChild(nameRow);

    // Role selector
    const roleSection = document.createElement('div');
    Object.assign(roleSection.style, {
      display: 'flex',
      flexDirection: 'column',
      gap: '8px',
    });

    const roleSectionLabel = document.createElement('div');
    roleSectionLabel.className = 'ui-lobby__field-label';
    roleSectionLabel.textContent = 'SELECT CLASS';
    roleSection.appendChild(roleSectionLabel);

    const rolesContainer = document.createElement('div');
    rolesContainer.className = 'ui-lobby__role-grid';

    const roles: Role[] = ['DD', 'TANK', 'HEAL'];
    for (const role of roles) {
      const cfg = ROLE_CONFIGS[role];
      const card = document.createElement('div');
      card.className = 'ui-lobby__role-card';
      card.dataset.role = role;

      const cardTop = document.createElement('div');
      Object.assign(cardTop.style, {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'baseline',
      });
      const roleLabelEl = document.createElement('span');
      roleLabelEl.textContent = cfg.label;
      Object.assign(roleLabelEl.style, {
        fontWeight: '800',
        fontSize: '14px',
        color: cfg.color,
      });
      const hpEl = document.createElement('span');
      hpEl.textContent = `${cfg.hp} HP`;
      Object.assign(hpEl.style, {
        fontSize: '11px',
        color: '#94a3b8',
      });
      cardTop.appendChild(roleLabelEl);
      cardTop.appendChild(hpEl);

      const subtitleP = document.createElement('p');
      subtitleP.textContent = cfg.subtitle;
      Object.assign(subtitleP.style, {
        fontSize: '11px',
        color: '#64748b',
        minHeight: '28px',
        lineHeight: '1.3',
      });

      const abilitiesWrap = document.createElement('div');
      Object.assign(abilitiesWrap.style, {
        borderTop: '1px solid #1e293b',
        paddingTop: '6px',
        fontSize: '10px',
        color: '#94a3b8',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
      });

      const makeAbilityLine = (keyText: string, abilityName: string) => {
        const line = document.createElement('div');
        const strong = document.createElement('strong');
        strong.style.color = '#f1f5f9';
        strong.textContent = keyText;
        line.appendChild(strong);
        line.appendChild(document.createTextNode(` ${abilityName}`));
        return line;
      };

      abilitiesWrap.appendChild(makeAbilityLine('[LMB]', cfg.ability1.name));
      abilitiesWrap.appendChild(makeAbilityLine('[RMB]', cfg.ability2.name));

      card.appendChild(cardTop);
      card.appendChild(subtitleP);
      card.appendChild(abilitiesWrap);

      card.addEventListener('click', () => {
        this.selectRole(role);
      });

      this.roleCards.set(role, card);
      rolesContainer.appendChild(card);
    }
    roleSection.appendChild(rolesContainer);
    panel.appendChild(roleSection);

    // Summary bar (Cosmetics, Active Boosts & quick navigation)
    const loadoutSummaryBar = document.createElement('div');
    loadoutSummaryBar.className = 'ui-lobby__loadout';

    const loadoutInfo = document.createElement('div');
    Object.assign(loadoutInfo.style, {
      display: 'flex',
      flexDirection: 'column',
      gap: '3px',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    });

    const cosmeticsLine = document.createElement('div');
    const skinLabel = document.createElement('span');
    Object.assign(skinLabel.style, { color: '#e2e8f0', fontWeight: '600' });
    skinLabel.textContent = '🎨 Skin: ';
    this.skinValueEl = document.createElement('span');
    this.skinValueEl.style.color = '#38bdf8';

    const sep = document.createTextNode('  ·  ');

    const trailLabel = document.createElement('span');
    Object.assign(trailLabel.style, { color: '#e2e8f0', fontWeight: '600' });
    trailLabel.textContent = '🌠 Trail: ';
    this.trailValueEl = document.createElement('span');
    this.trailValueEl.style.color = '#c084fc';

    cosmeticsLine.appendChild(skinLabel);
    cosmeticsLine.appendChild(this.skinValueEl);
    cosmeticsLine.appendChild(sep);
    cosmeticsLine.appendChild(trailLabel);
    cosmeticsLine.appendChild(this.trailValueEl);

    this.boostsRowEl = document.createElement('div');

    loadoutInfo.appendChild(cosmeticsLine);
    loadoutInfo.appendChild(this.boostsRowEl);

    const quickNavGroup = document.createElement('div');
    Object.assign(quickNavGroup.style, {
      display: 'flex',
      gap: '8px',
      flexShrink: '0',
    });

    const quickShopBtn = document.createElement('button');
    quickShopBtn.id = 'lobby-quick-shop-btn';
    quickShopBtn.type = 'button';
    quickShopBtn.className = 'ui-btn ui-btn--nav-shop';
    quickShopBtn.textContent = '🛒 Shop';
    Object.assign(quickShopBtn.style, {
      padding: '5px 10px',
      fontSize: '11px',
      borderRadius: '6px',
    });
    quickShopBtn.addEventListener('click', () => {
      this.onOpenShop?.();
    });

    const quickBpBtn = document.createElement('button');
    quickBpBtn.id = 'lobby-quick-bp-btn';
    quickBpBtn.type = 'button';
    quickBpBtn.className = 'ui-btn ui-btn--nav-pass';
    quickBpBtn.textContent = '🎖️ Pass';
    Object.assign(quickBpBtn.style, {
      padding: '5px 10px',
      fontSize: '11px',
      borderRadius: '6px',
    });
    quickBpBtn.addEventListener('click', () => {
      this.onOpenBattlePass?.();
    });

    this.quickTalentsBtn = document.createElement('button');
    this.quickTalentsBtn.id = 'lobby-quick-talents-btn';
    this.quickTalentsBtn.type = 'button';
    this.quickTalentsBtn.className = 'ui-btn ui-btn--nav-talents';
    this.quickTalentsBtn.textContent = '🌟 Talents';
    Object.assign(this.quickTalentsBtn.style, {
      padding: '5px 10px',
      fontSize: '11px',
      borderRadius: '6px',
    });
    this.quickTalentsBtn.addEventListener('click', () => {
      this.onOpenTalents?.();
    });

    quickNavGroup.appendChild(quickShopBtn);
    quickNavGroup.appendChild(quickBpBtn);
    quickNavGroup.appendChild(this.quickTalentsBtn);

    loadoutSummaryBar.appendChild(loadoutInfo);
    loadoutSummaryBar.appendChild(quickNavGroup);
    this.updateActiveBoostsDisplay([], 'default', 'none');
    panel.appendChild(loadoutSummaryBar);

    // Account Progression / Advantage Banner
    this.accountBannerEl = document.createElement('div');
    this.accountBannerEl.id = 'lobby-account-banner';
    this.accountBannerEl.className = 'ui-lobby__account-banner';
    panel.appendChild(this.accountBannerEl);

    // Server / Connection Error Banner
    this.errorBannerEl = document.createElement('div');
    this.errorBannerEl.id = 'lobby-error-banner';
    this.errorBannerEl.className = 'ui-lobby__error';
    this.errorBannerEl.style.display = 'none';
    this.errorBannerEl.setAttribute?.('role', 'alert');
    panel.appendChild(this.errorBannerEl);

    // Join CTA button
    const joinBtn = document.createElement('button');
    joinBtn.type = 'button';
    joinBtn.className = 'ui-lobby__join-btn';
    joinBtn.textContent = 'ENTER ARENA';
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

  public showError(message: string): void {
    this.errorBannerEl.textContent = message;
    this.errorBannerEl.style.display = 'block';
  }

  public clearError(): void {
    this.errorBannerEl.textContent = '';
    this.errorBannerEl.style.display = 'none';
  }

  public updateAccountStatus(state: ClientMetaState): void {
    if (typeof this.accountBannerEl.replaceChildren === 'function') {
      this.accountBannerEl.replaceChildren();
    } else {
      this.accountBannerEl.innerHTML = '';
    }

    const isAuth = state.authenticated && Boolean(state.profile);
    if (!isAuth) {
      this.quickTalentsBtn.textContent = '🌟 Talents';
      this.quickTalentsBtn.className = 'ui-btn ui-btn--nav-talents';
      this.accountBannerEl.className =
        'ui-lobby__account-banner ui-lobby__account-banner--guest';

      const textWrap = document.createElement('div');
      textWrap.className = 'ui-lobby__account-banner-text';

      const title = document.createElement('div');
      title.className = 'ui-lobby__account-banner-title';
      title.textContent = '⚡ Unlock Global XP & Talent Tree';

      const desc = document.createElement('div');
      desc.className = 'ui-lobby__account-banner-desc';
      desc.textContent =
        'Create a free account to earn Global XP, get +1 starter Talent Point, and unlock 15 permanent powerups.';

      textWrap.appendChild(title);
      textWrap.appendChild(desc);

      const ctaBtn = document.createElement('button');
      ctaBtn.id = 'lobby-create-account-cta';
      ctaBtn.type = 'button';
      ctaBtn.className = 'ui-btn ui-btn--primary';
      ctaBtn.textContent = 'Create Free Account';
      Object.assign(ctaBtn.style, {
        padding: '6px 12px',
        fontSize: '11px',
        flexShrink: '0',
      });
      ctaBtn.addEventListener('click', () => {
        this.onOpenAuthModal?.('register');
      });

      this.accountBannerEl.appendChild(textWrap);
      this.accountBannerEl.appendChild(ctaBtn);
      return;
    }

    const progress =
      state.accountProgress ??
      computeAccountProgress(
        state.profile?.globalXp ?? 0,
        state.profile?.talentRanks
      );
    const avail = progress.availablePoints;

    this.quickTalentsBtn.textContent =
      avail > 0 ? `🌟 Talents (+${avail})` : '🌟 Talents';
    this.quickTalentsBtn.className =
      avail > 0
        ? 'ui-btn ui-btn--nav-talents ui-btn--nav-talents-notify'
        : 'ui-btn ui-btn--nav-talents';

    this.accountBannerEl.className =
      'ui-lobby__account-banner ui-lobby__account-banner--auth';

    const infoCol = document.createElement('div');
    infoCol.className = 'ui-lobby__account-banner-text';
    infoCol.style.flex = '1';

    const topLine = document.createElement('div');
    topLine.className = 'ui-lobby__account-banner-title';
    topLine.textContent = `⭐ Account Level ${progress.level}  ·  ${progress.spentPoints} Active Talents${
      avail > 0 ? `  ·  +${avail} Point${avail === 1 ? '' : 's'} to spend!` : ''
    }`;

    const span = Math.max(1, progress.nextLevelXp - progress.currentLevelXp);
    const intoLevel = Math.max(0, progress.globalXp - progress.currentLevelXp);
    const pct =
      progress.level >= progress.maxLevel
        ? 100
        : Math.min(100, Math.max(0, Math.round((intoLevel / span) * 100)));

    const track = document.createElement('div');
    track.className = 'ui-talent-xp-track';
    track.style.marginTop = '5px';
    const fill = document.createElement('div');
    fill.className = 'ui-talent-xp-fill';
    fill.style.width = `${pct}%`;
    track.appendChild(fill);

    infoCol.appendChild(topLine);
    infoCol.appendChild(track);

    const openBtn = document.createElement('button');
    openBtn.id = 'lobby-open-talents-btn';
    openBtn.type = 'button';
    openBtn.className =
      avail > 0 ? 'ui-btn ui-btn--talent-upgrade' : 'ui-btn ui-btn--nav-talents';
    openBtn.textContent = avail > 0 ? `Spend Points (+${avail})` : 'Open Talent Tree';
    Object.assign(openBtn.style, {
      padding: '6px 12px',
      fontSize: '11px',
      flexShrink: '0',
    });
    openBtn.addEventListener('click', () => {
      this.onOpenTalents?.();
    });

    this.accountBannerEl.appendChild(infoCol);
    this.accountBannerEl.appendChild(openBtn);
  }

  public updateActiveBoostsDisplay(
    activeBoosts: string[],
    equippedSkin: string,
    equippedTrail: string
  ): void {
    const skinName = COSMETIC_ITEMS[equippedSkin]?.name ?? 'Standard Core';
    const trailName = COSMETIC_ITEMS[equippedTrail]?.name ?? 'No Trail';
    this.skinValueEl.textContent = skinName;
    this.trailValueEl.textContent = trailName;

    if (typeof this.boostsRowEl.replaceChildren === 'function') {
      this.boostsRowEl.replaceChildren();
    } else {
      this.boostsRowEl.innerHTML = '';
    }

    if (activeBoosts.length > 0) {
      const boostLabels = activeBoosts
        .map((b) => COSMETIC_ITEMS[b]?.name ?? b)
        .join(', ');
      const prefix = document.createElement('span');
      Object.assign(prefix.style, { color: '#fb923c', fontWeight: '700' });
      prefix.textContent = '⚡ Boosts: ';
      const value = document.createElement('span');
      value.style.color = '#fed7aa';
      value.textContent = boostLabels;
      this.boostsRowEl.appendChild(prefix);
      this.boostsRowEl.appendChild(value);
    } else {
      const empty = document.createElement('span');
      empty.style.color = '#64748b';
      empty.textContent = 'No active boosts';
      this.boostsRowEl.appendChild(empty);
    }
  }

  public show(): void {
    this.root.style.display = 'flex';
    this.nameInput.focus?.();
  }

  public hide(): void {
    this.root.style.display = 'none';
  }

  public destroy(): void {
    this.hide();
    if (typeof this.root.remove === 'function') {
      this.root.remove();
    }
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
    this.clearError();
    const rawName = this.nameInput.value.trim();
    const name = rawName.length > 0 ? rawName : 'Pilot';
    this.onJoin({ name, role: this.selectedRole });
  }
}
