import {
  TALENT_BRANCH_META,
  TALENT_BRANCH_ORDER,
  TALENT_LIST,
  TALENT_REGISTRY,
  computeAccountProgress,
  type TalentBranch,
  type TalentDefinition,
  type TalentRanks,
} from '../../shared/talents.js';
import type { ClientMetaState, MetaStore } from '../net/metaStore.js';
import { BaseModal, StatusBanner } from './components/modal.js';

export class TalentTreeUi {
  private readonly modal: BaseModal;
  private readonly statusBanner: StatusBanner;
  private readonly levelBadgeEl: HTMLElement;
  private readonly xpTextEl: HTMLElement;
  private readonly xpBarFillEl: HTMLElement;
  private readonly pointsPillEl: HTMLElement;
  private readonly resetBtn: HTMLButtonElement;
  private readonly guestBannerEl: HTMLElement;
  private readonly branchesGridEl: HTMLElement;
  private readonly busyTalents = new Set<string>();
  private resetting = false;
  private currentState: ClientMetaState | null = null;

  constructor(
    container: HTMLElement,
    private readonly metaStore: MetaStore,
    private readonly onOpenAuthModal?: (mode?: 'login' | 'register') => void
  ) {
    this.modal = new BaseModal({
      container,
      id: 'talent-tree-overlay',
      size: 'xl',
    });
    this.statusBanner = new StatusBanner();

    const card = this.modal.getCard();
    card.className = `${card.className} ui-modal-card--talents`;

    // Header
    const headerRow = document.createElement('div');
    headerRow.className = 'ui-modal-header';
    headerRow.style.alignItems = 'flex-start';

    const titleWrap = document.createElement('div');
    const titleEl = document.createElement('h2');
    titleEl.className = 'ui-modal-title';
    titleEl.textContent = '🌟 Account Talent Tree';

    const subtitleEl = document.createElement('p');
    subtitleEl.className = 'ui-modal-subtitle';
    subtitleEl.textContent =
      'Permanent account-wide powerups unlocked with Global XP earned across every run.';

    titleWrap.appendChild(titleEl);
    titleWrap.appendChild(subtitleEl);
    headerRow.appendChild(titleWrap);
    headerRow.appendChild(this.modal.createCloseButton());
    card.appendChild(headerRow);

    // Account XP & Points summary bar
    const summaryBar = document.createElement('div');
    summaryBar.className = 'ui-talent-summary';

    const progressCol = document.createElement('div');
    progressCol.className = 'ui-talent-summary__progress';

    const progressTop = document.createElement('div');
    progressTop.className = 'ui-talent-summary__progress-top';

    this.levelBadgeEl = document.createElement('span');
    this.levelBadgeEl.className = 'ui-pill ui-pill--level';
    this.levelBadgeEl.textContent = '⭐ Account Level 1 / 30';

    this.xpTextEl = document.createElement('span');
    this.xpTextEl.className = 'ui-talent-summary__xp-text';
    this.xpTextEl.textContent = '0 / 200 Global XP';

    progressTop.appendChild(this.levelBadgeEl);
    progressTop.appendChild(this.xpTextEl);

    const xpTrack = document.createElement('div');
    xpTrack.className = 'ui-talent-xp-track';
    this.xpBarFillEl = document.createElement('div');
    this.xpBarFillEl.className = 'ui-talent-xp-fill';
    xpTrack.appendChild(this.xpBarFillEl);

    progressCol.appendChild(progressTop);
    progressCol.appendChild(xpTrack);

    const actionsCol = document.createElement('div');
    actionsCol.className = 'ui-talent-summary__actions';

    this.pointsPillEl = document.createElement('span');
    this.pointsPillEl.className = 'ui-pill ui-pill--talent-points';
    this.pointsPillEl.textContent = 'Available: 0 pts';

    this.resetBtn = document.createElement('button');
    this.resetBtn.id = 'talent-reset-btn';
    this.resetBtn.type = 'button';
    this.resetBtn.className = 'ui-btn ui-btn--secondary';
    this.resetBtn.textContent = '↺ Reset Talents (Free)';
    Object.assign(this.resetBtn.style, {
      padding: '6px 12px',
      fontSize: '12px',
    });
    this.resetBtn.addEventListener('click', () => {
      void this.handleReset();
    });

    actionsCol.appendChild(this.pointsPillEl);
    actionsCol.appendChild(this.resetBtn);

    summaryBar.appendChild(progressCol);
    summaryBar.appendChild(actionsCol);
    card.appendChild(summaryBar);

    // Guest preview banner
    this.guestBannerEl = document.createElement('div');
    this.guestBannerEl.id = 'talent-guest-banner';
    this.guestBannerEl.className = 'ui-talent-guest-banner';

    const guestTextWrap = document.createElement('div');
    guestTextWrap.className = 'ui-talent-guest-banner__text';

    const guestTitle = document.createElement('div');
    guestTitle.className = 'ui-talent-guest-banner__title';
    guestTitle.textContent = '🔒 Account Exclusive — Unlock Permanent Powerups';

    const guestDesc = document.createElement('div');
    guestDesc.className = 'ui-talent-guest-banner__desc';
    guestDesc.textContent =
      'Guests cannot earn Global XP or activate talents. Create a free account to start immediately with +1 Talent Point and keep every powerup across all runs.';

    guestTextWrap.appendChild(guestTitle);
    guestTextWrap.appendChild(guestDesc);

    const registerCtaBtn = document.createElement('button');
    registerCtaBtn.id = 'talent-guest-register-btn';
    registerCtaBtn.type = 'button';
    registerCtaBtn.className = 'ui-btn ui-btn--primary';
    registerCtaBtn.textContent = 'Create Account to Unlock';
    Object.assign(registerCtaBtn.style, {
      padding: '8px 16px',
      fontSize: '12px',
      flexShrink: '0',
    });
    registerCtaBtn.addEventListener('click', () => {
      this.hide();
      this.onOpenAuthModal?.('register');
    });

    this.guestBannerEl.appendChild(guestTextWrap);
    this.guestBannerEl.appendChild(registerCtaBtn);
    this.guestBannerEl.style.display = 'none';
    card.appendChild(this.guestBannerEl);

    card.appendChild(this.statusBanner.el);

    // 3-column branch grid
    this.branchesGridEl = document.createElement('div');
    this.branchesGridEl.className = 'ui-talent-grid';
    card.appendChild(this.branchesGridEl);
  }

  private clearElement(el: HTMLElement): void {
    if (typeof el.replaceChildren === 'function') {
      el.replaceChildren();
    } else {
      el.innerHTML = '';
    }
  }

  public update(state: ClientMetaState): void {
    this.currentState = state;
    const isAuth = state.authenticated && Boolean(state.profile);
    const talentRanks: TalentRanks = isAuth
      ? (state.profile?.talentRanks ?? {})
      : {};
    const progress =
      isAuth && state.accountProgress
        ? state.accountProgress
        : computeAccountProgress(
            isAuth ? (state.profile?.globalXp ?? 0) : 0,
            talentRanks
          );

    this.levelBadgeEl.textContent = isAuth
      ? `⭐ Account Level ${progress.level} / ${progress.maxLevel}`
      : '⭐ Guest Preview';

    if (!isAuth) {
      this.xpTextEl.textContent = 'Sign in to earn Global XP';
      this.xpBarFillEl.style.width = '0%';
      this.pointsPillEl.textContent = 'Starter: +1 pt on signup';
      this.resetBtn.disabled = true;
      this.resetBtn.style.display = 'none';
      this.guestBannerEl.style.display = 'flex';
    } else {
      const span = Math.max(1, progress.nextLevelXp - progress.currentLevelXp);
      const intoLevel = Math.max(0, progress.globalXp - progress.currentLevelXp);
      const pct =
        progress.level >= progress.maxLevel
          ? 100
          : Math.min(100, Math.max(0, Math.round((intoLevel / span) * 100)));

      this.xpTextEl.textContent =
        progress.level >= progress.maxLevel
          ? `MAX LEVEL (${progress.globalXp} Global XP)`
          : `${intoLevel} / ${span} Global XP (${progress.globalXp} total)`;
      this.xpBarFillEl.style.width = `${pct}%`;
      this.pointsPillEl.textContent = `Available: ${progress.availablePoints} pt${
        progress.availablePoints === 1 ? '' : 's'
      } (${progress.spentPoints} spent)`;
      this.resetBtn.style.display = 'inline-block';
      this.resetBtn.disabled =
        this.resetting ||
        progress.spentPoints <= 0 ||
        this.metaStore.isActionInFlight('talents:reset');
      this.guestBannerEl.style.display = 'none';
    }

    this.renderBranches(isAuth, talentRanks, progress.availablePoints);
  }

  private renderBranches(
    isAuth: boolean,
    talentRanks: TalentRanks,
    availablePoints: number
  ): void {
    this.clearElement(this.branchesGridEl);

    for (const branch of TALENT_BRANCH_ORDER) {
      this.branchesGridEl.appendChild(
        this.buildBranchColumn(branch, isAuth, talentRanks, availablePoints)
      );
    }
  }

  private buildBranchColumn(
    branch: TalentBranch,
    isAuth: boolean,
    talentRanks: TalentRanks,
    availablePoints: number
  ): HTMLElement {
    const meta = TALENT_BRANCH_META[branch];
    const col = document.createElement('div');
    col.className = 'ui-talent-branch';
    col.style.borderColor = meta.borderColor;

    const header = document.createElement('div');
    header.className = 'ui-talent-branch__header';
    header.style.background = meta.accentBg;
    header.style.borderBottomColor = meta.borderColor;

    const title = document.createElement('div');
    title.className = 'ui-talent-branch__title';
    title.style.color = meta.color;
    title.textContent = meta.label.toUpperCase();

    const subtitle = document.createElement('div');
    subtitle.className = 'ui-talent-branch__subtitle';
    subtitle.textContent = meta.subtitle;

    header.appendChild(title);
    header.appendChild(subtitle);
    col.appendChild(header);

    const branchTalents = TALENT_LIST.filter((t) => t.branch === branch);
    const tier1 = branchTalents.filter((t) => t.tier === 1);
    const tier2 = branchTalents
      .filter((t) => t.tier === 2)
      .sort((a, b) => a.column - b.column);
    const tier3 = branchTalents
      .filter((t) => t.tier === 3)
      .sort((a, b) => a.column - b.column);

    const body = document.createElement('div');
    body.className = 'ui-talent-branch__body';

    // Tier 1 root
    const t1Row = document.createElement('div');
    t1Row.className = 'ui-talent-tier-row ui-talent-tier-row--single';
    for (const def of tier1) {
      t1Row.appendChild(
        this.buildTalentNode(def, meta.color, isAuth, talentRanks, availablePoints)
      );
    }
    body.appendChild(t1Row);

    // Connector T1 -> T2
    const conn1 = document.createElement('div');
    conn1.className = 'ui-talent-connector';
    conn1.style.borderColor = meta.borderColor;
    body.appendChild(conn1);

    // Tier 2
    const t2Row = document.createElement('div');
    t2Row.className = 'ui-talent-tier-row ui-talent-tier-row--double';
    for (const def of tier2) {
      t2Row.appendChild(
        this.buildTalentNode(def, meta.color, isAuth, talentRanks, availablePoints)
      );
    }
    body.appendChild(t2Row);

    // Connector T2 -> T3
    const conn2 = document.createElement('div');
    conn2.className = 'ui-talent-connector ui-talent-connector--split';
    const leftLine = document.createElement('div');
    leftLine.className = 'ui-talent-connector__stem';
    leftLine.style.background = meta.borderColor;
    const rightLine = document.createElement('div');
    rightLine.className = 'ui-talent-connector__stem';
    rightLine.style.background = meta.borderColor;
    conn2.appendChild(leftLine);
    conn2.appendChild(rightLine);
    body.appendChild(conn2);

    // Tier 3 Keystones
    const t3Row = document.createElement('div');
    t3Row.className = 'ui-talent-tier-row ui-talent-tier-row--double';
    for (const def of tier3) {
      t3Row.appendChild(
        this.buildTalentNode(def, meta.color, isAuth, talentRanks, availablePoints)
      );
    }
    body.appendChild(t3Row);

    col.appendChild(body);
    return col;
  }

  private buildTalentNode(
    def: TalentDefinition,
    branchColor: string,
    isAuth: boolean,
    talentRanks: TalentRanks,
    availablePoints: number
  ): HTMLElement {
    const rank = Math.max(0, Math.floor(talentRanks[def.id] ?? 0));
    const isMaxed = rank >= def.maxRank;
    const missingReq = def.requires.find(
      (req) => (talentRanks[req.talentId] ?? 0) < req.minRank
    );
    const reqMet = !missingReq;
    const canUnlock = isAuth && reqMet && !isMaxed && availablePoints > 0;

    const node = document.createElement('div');
    node.dataset.talentId = def.id;
    const classes = ['ui-talent-node'];
    if (def.isKeystone) classes.push('ui-talent-node--keystone');
    if (isMaxed) {
      classes.push('ui-talent-node--maxed');
    } else if (canUnlock) {
      classes.push('ui-talent-node--available');
    } else {
      classes.push('ui-talent-node--locked');
    }
    node.className = classes.join(' ');
    if (isMaxed || canUnlock || rank > 0) {
      node.style.borderColor = branchColor;
    }

    // Node header: icon, title, rank
    const top = document.createElement('div');
    top.className = 'ui-talent-node__top';

    const nameWrap = document.createElement('div');
    nameWrap.className = 'ui-talent-node__title-wrap';
    const iconEl = document.createElement('span');
    iconEl.textContent = def.icon;
    const nameEl = document.createElement('span');
    nameEl.className = 'ui-talent-node__name';
    nameEl.textContent = def.name;
    nameWrap.appendChild(iconEl);
    nameWrap.appendChild(nameEl);

    const rankEl = document.createElement('span');
    rankEl.className = 'ui-talent-node__rank';
    rankEl.textContent = `${rank} / ${def.maxRank}`;
    if (isMaxed) {
      rankEl.style.color = branchColor;
    }

    top.appendChild(nameWrap);
    top.appendChild(rankEl);
    node.appendChild(top);

    if (def.isKeystone) {
      const keystoneTag = document.createElement('div');
      keystoneTag.className = 'ui-talent-node__keystone-badge';
      keystoneTag.textContent = '★ KEYSTONE';
      keystoneTag.style.color = branchColor;
      node.appendChild(keystoneTag);
    }

    const descEl = document.createElement('div');
    descEl.className = 'ui-talent-node__desc';
    descEl.textContent = def.description;
    node.appendChild(descEl);

    // Footer action or requirement
    if (!isAuth) {
      const lockLabel = document.createElement('div');
      lockLabel.className = 'ui-talent-node__req';
      lockLabel.textContent = '🔒 Account required';
      node.appendChild(lockLabel);
    } else if (isMaxed) {
      const maxBadge = document.createElement('div');
      maxBadge.className = 'ui-talent-node__maxed-label';
      maxBadge.style.color = branchColor;
      maxBadge.textContent = '✓ MAXED';
      node.appendChild(maxBadge);
    } else if (!reqMet && missingReq) {
      const reqName = TALENT_REGISTRY[missingReq.talentId]?.name ?? missingReq.talentId;
      const reqLabel = document.createElement('div');
      reqLabel.className = 'ui-talent-node__req';
      reqLabel.textContent = `🔒 Requires ${reqName} (${missingReq.minRank})`;
      node.appendChild(reqLabel);
    } else if (canUnlock) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ui-btn ui-btn--talent-upgrade';
      btn.dataset.talentId = def.id;
      btn.textContent = rank === 0 ? 'Unlock (1 pt)' : 'Upgrade (1 pt)';
      btn.disabled =
        this.busyTalents.has(def.id) ||
        this.metaStore.isActionInFlight(`talents:allocate:${def.id}`);
      btn.addEventListener('click', () => {
        void this.handleAllocate(def.id, btn);
      });
      node.appendChild(btn);
    } else {
      const noPts = document.createElement('div');
      noPts.className = 'ui-talent-node__req';
      noPts.textContent = 'Need 1 Talent Point';
      node.appendChild(noPts);
    }

    return node;
  }

  private async handleAllocate(
    talentId: string,
    triggerBtn: HTMLButtonElement
  ): Promise<void> {
    if (
      this.busyTalents.has(talentId) ||
      this.metaStore.isActionInFlight(`talents:allocate:${talentId}`)
    ) {
      return;
    }
    this.busyTalents.add(talentId);
    triggerBtn.disabled = true;
    this.statusBanner.setMessage('Allocating talent...', 'info');
    try {
      const result = await this.metaStore.allocateTalent(talentId);
      if (result.ignored) return;
      if (!result.ok) {
        this.statusBanner.setMessage(
          result.error || 'Could not allocate talent.',
          'error'
        );
        return;
      }
      const name = TALENT_REGISTRY[talentId]?.name ?? talentId;
      this.statusBanner.setMessage(`${name} upgraded!`, 'success');
    } finally {
      this.busyTalents.delete(talentId);
      triggerBtn.disabled = false;
    }
  }

  private async handleReset(): Promise<void> {
    if (
      this.resetting ||
      this.metaStore.isActionInFlight('talents:reset')
    ) {
      return;
    }
    this.resetting = true;
    this.resetBtn.disabled = true;
    this.statusBanner.setMessage('Resetting talents...', 'info');
    try {
      const result = await this.metaStore.resetTalents();
      if (result.ignored) return;
      if (!result.ok) {
        this.statusBanner.setMessage(
          result.error || 'Could not reset talents.',
          'error'
        );
        return;
      }
      this.statusBanner.setMessage(
        'All Talent Points refunded for free!',
        'success'
      );
    } finally {
      this.resetting = false;
      this.resetBtn.disabled = false;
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
