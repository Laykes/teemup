import { getRoleColor } from '../../shared/config.js';
import { PERK_REGISTRY } from '../../shared/perks.js';
import type { PlayerNetState } from '../../shared/types.js';

export class PerkDraftUi {
  private readonly root: HTMLElement;
  private readonly draftPanel: HTMLElement;
  private readonly headerEl: HTMLElement;
  private readonly headerTitle: HTMLElement;
  private readonly counterBadge: HTMLElement;
  private readonly cardsContainer: HTMLElement;
  private readonly badgesBar: HTMLElement;

  private readonly onChoosePerk: (perkId: string) => void;
  private currentVisibleDraft: string[] = [];
  private lastDraftSignature = '';
  private lastActivePerksRef: Record<string, number> | null = null;
  private lastActivePerksSnapshot = new Map<string, number>();
  private lastPendingDraftsRef: string[][] | undefined = undefined;
  private lastPendingDraftCount: number | undefined = undefined;
  private lastPendingDraftEpic: boolean | undefined = undefined;
  private boundKeydownListener: (e: KeyboardEvent) => void;

  constructor(
    container: HTMLElement,
    onChoosePerk: (perkId: string) => void
  ) {
    this.onChoosePerk = onChoosePerk;

    this.root = document.createElement('div');
    this.root.id = 'perk-draft-ui';
    this.root.className = 'ui-perk-draft';
    Object.assign(this.root.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
      zIndex: '45',
      fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
      userSelect: 'none',
    });

    // 1. 3-Card Draft Panel (top center, below World Boss HUD)
    this.draftPanel = document.createElement('div');
    this.draftPanel.id = 'perk-draft-panel';
    Object.assign(this.draftPanel.style, {
      position: 'absolute',
      top: '92px',
      left: '50%',
      transform: 'translateX(-50%)',
      display: 'none',
      flexDirection: 'column',
      alignItems: 'center',
      gap: '12px',
      pointerEvents: 'none',
    });

    const header = document.createElement('div');
    this.headerEl = header;
    Object.assign(header.style, {
      display: 'flex',
      alignItems: 'center',
      gap: '10px',
      background: 'rgba(13, 19, 34, 0.92)',
      border: '1px solid rgba(255, 255, 255, 0.15)',
      borderRadius: '8px',
      padding: '8px 18px',
      backdropFilter: 'blur(8px)',
      boxShadow: '0 4px 20px rgba(0, 0, 0, 0.5)',
    });

    this.headerTitle = document.createElement('div');
    this.headerTitle.textContent = 'LEVEL UP! CHOOSE AN UPGRADE [1] [2] [3]';
    Object.assign(this.headerTitle.style, {
      fontSize: '13px',
      fontWeight: '800',
      letterSpacing: '0.08em',
      color: '#e2e8f0',
      textTransform: 'uppercase',
    });

    this.counterBadge = document.createElement('span');
    Object.assign(this.counterBadge.style, {
      display: 'none',
      background: '#f59e0b',
      color: '#000000',
      fontSize: '11px',
      fontWeight: '900',
      borderRadius: '12px',
      padding: '2px 8px',
      boxShadow: '0 0 10px rgba(245, 158, 11, 0.5)',
    });

    header.appendChild(this.headerTitle);
    header.appendChild(this.counterBadge);
    this.draftPanel.appendChild(header);

    this.cardsContainer = document.createElement('div');
    Object.assign(this.cardsContainer.style, {
      display: 'flex',
      gap: '14px',
      alignItems: 'stretch',
    });
    this.draftPanel.appendChild(this.cardsContainer);

    // 2. Active Perk Badges Bar (bottom-center directly above XP/HP HUD)
    this.badgesBar = document.createElement('div');
    this.badgesBar.id = 'active-perks-bar';
    Object.assign(this.badgesBar.style, {
      position: 'absolute',
      bottom: '148px',
      left: '50%',
      transform: 'translateX(-50%)',
      display: 'flex',
      gap: '6px',
      flexWrap: 'wrap',
      justifyContent: 'center',
      maxWidth: '700px',
      pointerEvents: 'none',
    });

    this.root.appendChild(this.draftPanel);
    this.root.appendChild(this.badgesBar);
    container.appendChild(this.root);

    // Keyboard Hotkeys
    this.boundKeydownListener = (e: KeyboardEvent) => {
      if (
        e.repeat ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }

      if (this.currentVisibleDraft.length === 0) return;

      if (e.code === 'Digit1' || e.code === 'Numpad1' || e.key === '1') {
        if (this.currentVisibleDraft[0]) {
          this.onChoosePerk(this.currentVisibleDraft[0]);
        }
      } else if (e.code === 'Digit2' || e.code === 'Numpad2' || e.key === '2') {
        if (this.currentVisibleDraft[1]) {
          this.onChoosePerk(this.currentVisibleDraft[1]);
        }
      } else if (e.code === 'Digit3' || e.code === 'Numpad3' || e.key === '3') {
        if (this.currentVisibleDraft[2]) {
          this.onChoosePerk(this.currentVisibleDraft[2]);
        }
      }
    };
    window.addEventListener('keydown', this.boundKeydownListener);
  }

  public show(): void {
    this.root.style.display = 'block';
  }

  public hide(): void {
    this.root.style.display = 'none';
    this.currentVisibleDraft = [];
    this.lastDraftSignature = '';
    this.lastActivePerksRef = null;
    this.lastActivePerksSnapshot.clear();
    this.lastPendingDraftsRef = undefined;
    this.lastPendingDraftCount = undefined;
    this.lastPendingDraftEpic = undefined;
    this.draftPanel.style.display = 'none';
    this.clearContainer(this.badgesBar);
  }

  private clearContainer(el: HTMLElement): void {
    if (typeof el.replaceChildren === 'function') {
      el.replaceChildren();
    } else {
      el.innerHTML = '';
    }
  }

  private syncActivePerks(activePerks: Record<string, number>): boolean {
    if (activePerks === this.lastActivePerksRef) {
      return false;
    }

    let positiveCount = 0;
    let changed = false;
    for (const perkId in activePerks) {
      const stacks = activePerks[perkId];
      if (stacks > 0) {
        positiveCount++;
        if (this.lastActivePerksSnapshot.get(perkId) !== stacks) {
          changed = true;
        }
      }
    }
    if (!changed && positiveCount !== this.lastActivePerksSnapshot.size) {
      changed = true;
    }

    this.lastActivePerksRef = activePerks;
    if (!changed) {
      return false;
    }

    this.lastActivePerksSnapshot.clear();
    const activeEntries: [string, number][] = [];
    for (const perkId in activePerks) {
      const stacks = activePerks[perkId];
      if (stacks > 0) {
        this.lastActivePerksSnapshot.set(perkId, stacks);
        activeEntries.push([perkId, stacks]);
      }
    }
    this.renderActiveBadges(activeEntries);
    return true;
  }

  public update(self: PlayerNetState | null): void {
    if (!self || self.dead) {
      if (this.draftPanel.style.display !== 'none') {
        this.draftPanel.style.display = 'none';
      }
      this.currentVisibleDraft = [];
      this.lastDraftSignature = '';
      this.lastPendingDraftsRef = undefined;
      return;
    }

    const activePerks = self.activePerks ?? {};
    const perksChanged = this.syncActivePerks(activePerks);

    const pendingCount =
      self.pendingDraftCount ??
      (self.pendingDrafts ? self.pendingDrafts.length : 0);
    const isEpicDraft = Boolean(self.pendingDraftEpic);

    if (
      !perksChanged &&
      self.pendingDrafts === this.lastPendingDraftsRef &&
      pendingCount === this.lastPendingDraftCount &&
      isEpicDraft === this.lastPendingDraftEpic
    ) {
      return;
    }
    this.lastPendingDraftsRef = self.pendingDrafts;
    this.lastPendingDraftCount = pendingCount;
    this.lastPendingDraftEpic = isEpicDraft;

    const rawDraft =
      self.pendingDrafts && self.pendingDrafts.length > 0
        ? self.pendingDrafts[0]
        : [];
    const currentDraft = rawDraft.filter((perkId) => {
      const def = PERK_REGISTRY[perkId];
      return Boolean(def && (activePerks[perkId] ?? 0) < def.maxStacks);
    });
    const draftSig =
      currentDraft.join(',') + ':' + pendingCount + ':' + (isEpicDraft ? '1' : '0');

    if (currentDraft.length === 0) {
      if (this.draftPanel.style.display !== 'none') {
        this.draftPanel.style.display = 'none';
      }
      this.currentVisibleDraft = [];
      this.lastDraftSignature = '';
    } else {
      this.currentVisibleDraft = currentDraft;
      if (this.draftPanel.style.display !== 'flex') {
        this.draftPanel.style.display = 'flex';
      }

      if (draftSig !== this.lastDraftSignature) {
        this.lastDraftSignature = draftSig;
        this.renderDraftCards(currentDraft, pendingCount, activePerks, isEpicDraft);
      }
    }
  }

  private renderDraftCards(
    draft: string[],
    pendingCount: number,
    activePerks: Record<string, number>,
    isEpicDraft = false
  ): void {
    if (isEpicDraft) {
      this.headerTitle.textContent = '★ EPIC PERK DRAFT! CHOOSE AN UPGRADE [1] [2] [3]';
      this.headerTitle.style.color = '#fde047';
      this.headerEl.style.borderColor = '#fbbf24';
      this.headerEl.style.boxShadow =
        '0 0 24px rgba(251, 191, 36, 0.45), 0 4px 20px rgba(0, 0, 0, 0.55)';
    } else {
      this.headerTitle.textContent = 'LEVEL UP! CHOOSE AN UPGRADE [1] [2] [3]';
      this.headerTitle.style.color = '#e2e8f0';
      this.headerEl.style.borderColor = 'rgba(255, 255, 255, 0.15)';
      this.headerEl.style.boxShadow = '0 4px 20px rgba(0, 0, 0, 0.5)';
    }

    if (pendingCount > 1) {
      this.counterBadge.style.display = 'inline-block';
      this.counterBadge.textContent = `+${pendingCount - 1} more`;
    } else {
      this.counterBadge.style.display = 'none';
    }

    this.clearContainer(this.cardsContainer);

    draft.forEach((perkId, index) => {
      const def = PERK_REGISTRY[perkId];
      if (!def) return;

      const roleColor = getRoleColor(def.role);
      const cardBorderColor =
        isEpicDraft && def.rarity === 'EPIC' ? '#fbbf24' : roleColor;
      const currentStacks = activePerks[perkId] ?? 0;
      const nextStack = currentStacks + 1;

      const card = document.createElement('div');
      card.className = 'ui-perk-card';
      Object.assign(card.style, {
        border: `1.5px solid ${cardBorderColor}`,
        boxShadow: `0 6px 24px rgba(0, 0, 0, 0.6), inset 0 0 16px ${cardBorderColor}22`,
      });

      card.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onChoosePerk(perkId);
      });

      // Top row: Keybind badge + Role + Stacks
      const topRow = document.createElement('div');
      Object.assign(topRow.style, {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
      });

      const keyBadge = document.createElement('span');
      keyBadge.textContent = `[${index + 1}]`;
      Object.assign(keyBadge.style, {
        background: 'rgba(255, 255, 255, 0.12)',
        color: '#ffffff',
        fontSize: '11px',
        fontWeight: '900',
        borderRadius: '4px',
        padding: '2px 5px',
      });

      const roleBadge = document.createElement('span');
      roleBadge.textContent =
        isEpicDraft && def.rarity === 'EPIC' ? `★ ${def.role} EPIC` : def.role;
      Object.assign(roleBadge.style, {
        fontSize: '10px',
        fontWeight: '800',
        color: isEpicDraft && def.rarity === 'EPIC' ? '#fde047' : roleColor,
        letterSpacing: '0.06em',
      });

      const stackBadge = document.createElement('span');
      stackBadge.textContent = `Stack ${nextStack}/${def.maxStacks}`;
      Object.assign(stackBadge.style, {
        fontSize: '10px',
        fontWeight: '700',
        color: '#94a3b8',
      });

      topRow.appendChild(keyBadge);
      topRow.appendChild(roleBadge);
      topRow.appendChild(stackBadge);
      card.appendChild(topRow);

      // Name
      const nameEl = document.createElement('div');
      nameEl.textContent = def.name;
      Object.assign(nameEl.style, {
        fontSize: '14px',
        fontWeight: '800',
        color: '#ffffff',
        lineHeight: '1.2',
      });
      card.appendChild(nameEl);

      // Description
      const descEl = document.createElement('div');
      descEl.textContent = def.description;
      Object.assign(descEl.style, {
        fontSize: '11px',
        fontWeight: '500',
        color: '#cbd5e1',
        lineHeight: '1.35',
        flexGrow: '1',
      });
      card.appendChild(descEl);

      // Tags row
      if (def.tags && def.tags.length > 0) {
        const tagsRow = document.createElement('div');
        Object.assign(tagsRow.style, {
          display: 'flex',
          gap: '4px',
          flexWrap: 'wrap',
          marginTop: '4px',
        });
        for (const tag of def.tags) {
          const tagPill = document.createElement('span');
          tagPill.textContent = `#${tag}`;
          Object.assign(tagPill.style, {
            fontSize: '9px',
            color: '#94a3b8',
            background: 'rgba(255, 255, 255, 0.05)',
            borderRadius: '3px',
            padding: '1px 4px',
          });
          tagsRow.appendChild(tagPill);
        }
        card.appendChild(tagsRow);
      }

      this.cardsContainer.appendChild(card);
    });
  }

  private renderActiveBadges(entries: [string, number][]): void {
    this.clearContainer(this.badgesBar);

    for (const [perkId, stacks] of entries) {
      const def = PERK_REGISTRY[perkId];
      if (!def) continue;

      const roleColor = getRoleColor(def.role);

      const badge = document.createElement('div');
      badge.title = `${def.name} (Stack ${stacks}/${def.maxStacks}): ${def.description}`;
      Object.assign(badge.style, {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        background: 'rgba(15, 23, 42, 0.85)',
        border: `1px solid ${roleColor}`,
        borderRadius: '6px',
        padding: '3px 7px',
        fontSize: '11px',
        fontWeight: '700',
        color: '#f8fafc',
        boxShadow: `0 2px 8px rgba(0, 0, 0, 0.5), inset 0 0 6px ${roleColor}22`,
        backdropFilter: 'blur(4px)',
      });

      const nameSpan = document.createElement('span');
      nameSpan.textContent = def.name;

      const countSpan = document.createElement('span');
      countSpan.textContent = `x${stacks}`;
      Object.assign(countSpan.style, {
        color: roleColor,
        fontWeight: '900',
      });

      badge.appendChild(nameSpan);
      badge.appendChild(countSpan);
      this.badgesBar.appendChild(badge);
    }
  }

  public destroy(): void {
    window.removeEventListener('keydown', this.boundKeydownListener);
    this.root.remove();
  }
}
