import {
  COSMETIC_ITEMS,
  SHOP_OFFERS,
  type CosmeticCategory,
  type CosmeticItemDefinition,
  type ShopOfferDefinition,
} from '../../shared/cosmetics.js';
import type { ClientMetaState, MetaStore } from '../net/metaStore.js';
import { BaseModal, StatusBanner } from './components/modal.js';

export class ShopUi {
  private readonly modal: BaseModal;
  private readonly itemsContainer: HTMLElement;
  private readonly tokensPill: HTMLElement;
  private readonly gemsPill: HTMLElement;
  private readonly statusBanner: StatusBanner;
  private selectedCategory: CosmeticCategory = 'SKIN';
  private currentState: ClientMetaState | null = null;
  private busyAction = false;

  constructor(
    container: HTMLElement,
    private readonly metaStore: MetaStore,
    private readonly onOpenAuthModal?: () => void
  ) {
    this.modal = new BaseModal({
      container,
      id: 'shop-overlay',
      size: 'lg',
    });
    this.statusBanner = new StatusBanner();

    const card = this.modal.getCard();

    // Header
    const header = document.createElement('div');
    header.className = 'ui-modal-header';

    const headerLeft = document.createElement('div');
    const titleEl = document.createElement('h2');
    titleEl.className = 'ui-modal-title';
    titleEl.textContent = '🛒 COSMETICS & RUN SHOP';
    const subtitleEl = document.createElement('p');
    subtitleEl.className = 'ui-modal-subtitle';
    subtitleEl.textContent =
      '100% fair cosmetics & earnable boosts with Boss Tokens';
    headerLeft.appendChild(titleEl);
    headerLeft.appendChild(subtitleEl);

    const headerRight = document.createElement('div');
    Object.assign(headerRight.style, {
      display: 'flex',
      alignItems: 'center',
      gap: '12px',
    });

    const currencyHeader = document.createElement('div');
    Object.assign(currencyHeader.style, {
      display: 'flex',
      gap: '8px',
    });

    this.tokensPill = document.createElement('span');
    this.tokensPill.className = 'ui-pill ui-pill--tokens';
    this.tokensPill.textContent = '🪙 0';

    this.gemsPill = document.createElement('span');
    this.gemsPill.className = 'ui-pill ui-pill--gems';
    this.gemsPill.textContent = '💎 0';

    currencyHeader.appendChild(this.tokensPill);
    currencyHeader.appendChild(this.gemsPill);
    headerRight.appendChild(currencyHeader);
    headerRight.appendChild(this.modal.createCloseButton());

    header.appendChild(headerLeft);
    header.appendChild(headerRight);
    card.appendChild(header);

    // Category Tabs
    const tabsRow = document.createElement('div');
    tabsRow.className = 'ui-tabs';

    const categories: Array<{ id: CosmeticCategory; label: string }> = [
      { id: 'SKIN', label: 'Blob Skins' },
      { id: 'TRAIL', label: 'Movement Trails' },
      { id: 'BOOST', label: 'Run Boosts (Free Currency)' },
    ];

    const tabButtons: HTMLButtonElement[] = [];
    for (const cat of categories) {
      const tabBtn = document.createElement('button');
      tabBtn.type = 'button';
      tabBtn.textContent = cat.label;
      tabBtn.className =
        cat.id === this.selectedCategory ? 'ui-tab ui-tab--active' : 'ui-tab';

      tabBtn.addEventListener('click', () => {
        this.selectedCategory = cat.id;
        for (let i = 0; i < tabButtons.length; i++) {
          const isActive = categories[i].id === this.selectedCategory;
          tabButtons[i].className = isActive
            ? 'ui-tab ui-tab--active'
            : 'ui-tab';
        }
        this.renderItems();
      });

      tabButtons.push(tabBtn);
      tabsRow.appendChild(tabBtn);
    }
    card.appendChild(tabsRow);

    // Status message for feedback / errors
    card.appendChild(this.statusBanner.el);

    // Items Container (scrollable)
    this.itemsContainer = document.createElement('div');
    this.itemsContainer.className = 'ui-shop-grid';
    card.appendChild(this.itemsContainer);
  }

  public update(state: ClientMetaState): void {
    this.currentState = state;
    const tokens = state.profile
      ? state.profile.bossTokens
      : state.guestProgress?.bossTokens ?? 0;
    const gems = state.profile?.premiumGems ?? 0;
    this.tokensPill.textContent = `🪙 ${tokens}`;
    this.gemsPill.textContent = `💎 ${gems}`;

    this.renderItems();
  }

  private clearContainer(el: HTMLElement): void {
    if (typeof el.replaceChildren === 'function') {
      el.replaceChildren();
    } else {
      el.innerHTML = '';
    }
  }

  private renderItems(): void {
    this.clearContainer(this.itemsContainer);
    const state = this.currentState;
    const profile = state?.profile ?? null;
    const isGuest = !state?.authenticated;

    const itemsList: CosmeticItemDefinition[] = Object.values(
      COSMETIC_ITEMS
    ).filter((item) => item.category === this.selectedCategory);

    const offersByItem = new Map<string, ShopOfferDefinition[]>();
    for (const offer of SHOP_OFFERS) {
      if (!offersByItem.has(offer.itemId)) {
        offersByItem.set(offer.itemId, []);
      }
      offersByItem.get(offer.itemId)!.push(offer);
    }

    if (
      isGuest &&
      (this.selectedCategory === 'SKIN' || this.selectedCategory === 'TRAIL')
    ) {
      const guestBanner = document.createElement('div');
      guestBanner.className = 'ui-hint-box';
      Object.assign(guestBanner.style, {
        gridColumn: '1 / -1',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
      });
      const guestText = document.createElement('span');
      guestText.textContent =
        'Please log in/register to permanently unlock items.';

      const loginBtn = document.createElement('button');
      loginBtn.type = 'button';
      loginBtn.className = 'ui-btn ui-btn--primary-solid';
      loginBtn.textContent = 'Create Account / Login';
      Object.assign(loginBtn.style, {
        padding: '6px 12px',
        fontSize: '12px',
      });
      loginBtn.addEventListener('click', () => {
        this.hide();
        this.onOpenAuthModal?.();
      });
      guestBanner.appendChild(guestText);
      guestBanner.appendChild(loginBtn);
      this.itemsContainer.appendChild(guestBanner);
    }

    for (const item of itemsList) {
      const card = document.createElement('div');
      card.className = 'ui-shop-card';

      const topSection = document.createElement('div');
      Object.assign(topSection.style, {
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
      });

      const isEquippedSkin =
        item.category === 'SKIN' &&
        (profile?.equippedSkin === item.id ||
          (!profile?.equippedSkin && item.id === 'default'));
      const isEquippedTrail =
        item.category === 'TRAIL' &&
        (profile?.equippedTrail === item.id ||
          (!profile?.equippedTrail && item.id === 'none'));
      const isEquipped = isEquippedSkin || isEquippedTrail;

      const isOwned =
        item.id === 'default' ||
        item.id === 'none' ||
        (profile?.ownedCosmetics.includes(item.id) ?? false);

      const isBoostActive =
        item.category === 'BOOST' &&
        (profile?.activeBoosts.includes(item.id) ?? false);

      // Header row inside card: Title + Status
      const titleRow = document.createElement('div');
      Object.assign(titleRow.style, {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        gap: '4px',
      });

      const itemName = document.createElement('h3');
      itemName.textContent = item.name;
      Object.assign(itemName.style, {
        fontSize: '14px',
        fontWeight: '700',
        color: '#ffffff',
        margin: '0',
      });

      const badge = document.createElement('span');
      Object.assign(badge.style, {
        fontSize: '10px',
        fontWeight: '800',
        borderRadius: '4px',
        padding: '2px 6px',
        letterSpacing: '0.5px',
      });

      if (isEquipped) {
        badge.textContent = 'EQUIPPED';
        badge.style.background = 'rgba(16, 185, 129, 0.2)';
        badge.style.color = '#34d399';
        badge.style.border = '1px solid #10b981';
      } else if (isBoostActive) {
        badge.textContent = 'ACTIVE FOR RUN';
        badge.style.background = 'rgba(234, 88, 12, 0.2)';
        badge.style.color = '#fb923c';
        badge.style.border = '1px solid #ea580c';
      } else if (isOwned) {
        badge.textContent = 'OWNED';
        badge.style.background = 'rgba(56, 189, 248, 0.15)';
        badge.style.color = '#38bdf8';
        badge.style.border = '1px solid #0284c7';
      }

      titleRow.appendChild(itemName);
      if (badge.textContent) {
        titleRow.appendChild(badge);
      }
      topSection.appendChild(titleRow);

      const itemDesc = document.createElement('p');
      itemDesc.textContent = item.description;
      Object.assign(itemDesc.style, {
        fontSize: '11px',
        color: '#94a3b8',
        lineHeight: '1.4',
        margin: '0',
      });
      topSection.appendChild(itemDesc);
      card.appendChild(topSection);

      // Actions section
      const actionSection = document.createElement('div');
      Object.assign(actionSection.style, {
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
      });

      if (item.category === 'SKIN' || item.category === 'TRAIL') {
        if (isOwned) {
          const equipBtn = document.createElement('button');
          equipBtn.type = 'button';
          equipBtn.textContent = isEquipped ? '✓ Equipped' : 'Equip';
          equipBtn.disabled = isEquipped || this.busyAction;
          equipBtn.className = isEquipped
            ? 'ui-btn ui-btn--muted-disabled'
            : 'ui-btn ui-btn--info';
          Object.assign(equipBtn.style, {
            padding: '8px',
            fontSize: '12px',
          });
          if (!isEquipped) {
            equipBtn.addEventListener('click', () => {
              if (isGuest && item.id !== 'default' && item.id !== 'none') {
                this.onOpenAuthModal?.();
                return;
              }
              void this.handleEquip(item.id, equipBtn);
            });
          }
          actionSection.appendChild(equipBtn);
        } else {
          const offers = offersByItem.get(item.id) ?? [];
          if (offers.length === 0) {
            const bpBadge = document.createElement('div');
            bpBadge.textContent = 'Battle Pass Exclusive';
            Object.assign(bpBadge.style, {
              fontSize: '11px',
              color: '#facc15',
              fontStyle: 'italic',
            });
            actionSection.appendChild(bpBadge);
          } else {
            const btnGroup = document.createElement('div');
            Object.assign(btnGroup.style, {
              display: 'flex',
              gap: '6px',
            });

            for (const offer of offers) {
              const buyBtn = document.createElement('button');
              buyBtn.type = 'button';
              const currencyIcon =
                offer.costCurrency === 'BOSS_TOKENS' ? '🪙' : '💎';
              buyBtn.textContent = `${currencyIcon} ${offer.costAmount}`;
              buyBtn.disabled = this.busyAction;
              buyBtn.className =
                offer.costCurrency === 'BOSS_TOKENS'
                  ? 'ui-btn ui-btn--token'
                  : 'ui-btn ui-btn--gem';
              Object.assign(buyBtn.style, {
                flex: '1',
                padding: '8px 4px',
                fontSize: '12px',
              });

              buyBtn.addEventListener('click', () => {
                if (isGuest) {
                  this.statusBanner.setMessage(
                    'Please log in/register to purchase items.',
                    'error'
                  );
                  this.onOpenAuthModal?.();
                  return;
                }
                void this.handleBuy(offer.offerId, buyBtn);
              });

              btnGroup.appendChild(buyBtn);
            }
            actionSection.appendChild(btnGroup);
          }
        }
      } else {
        // BOOST category
        if (isBoostActive) {
          const activeLabel = document.createElement('button');
          activeLabel.type = 'button';
          activeLabel.className = 'ui-btn ui-btn--muted-disabled';
          activeLabel.textContent = 'Already active';
          activeLabel.disabled = true;
          Object.assign(activeLabel.style, {
            padding: '8px',
            fontSize: '12px',
          });
          actionSection.appendChild(activeLabel);
        } else {
          const offers = offersByItem.get(item.id) ?? [];
          for (const offer of offers) {
            const buyBtn = document.createElement('button');
            buyBtn.type = 'button';
            buyBtn.className = 'ui-btn ui-btn--token';
            buyBtn.textContent = `🪙 ${offer.costAmount} (Activate)`;
            buyBtn.disabled = this.busyAction;
            Object.assign(buyBtn.style, {
              padding: '8px',
              fontSize: '12px',
            });
            buyBtn.addEventListener('click', () => {
              if (isGuest) {
                this.statusBanner.setMessage(
                  'Please log in/register to buy boosts.',
                  'error'
                );
                this.onOpenAuthModal?.();
                return;
              }
              void this.handleBuy(offer.offerId, buyBtn);
            });
            actionSection.appendChild(buyBtn);
          }
        }
      }

      card.appendChild(actionSection);
      this.itemsContainer.appendChild(card);
    }
  }

  private async handleBuy(
    offerId: string,
    triggerBtn: HTMLButtonElement
  ): Promise<void> {
    if (this.busyAction || this.metaStore.isActionInFlight('shop:buy')) {
      return;
    }
    this.busyAction = true;
    triggerBtn.disabled = true;
    this.statusBanner.setMessage('Processing purchase...', 'info');
    try {
      const result = await this.metaStore.buyShopItem(offerId);
      if (result.ignored) return;
      if (!result.ok) {
        this.statusBanner.setMessage(
          result.error || 'Purchase failed.',
          'error'
        );
        return;
      }
      this.statusBanner.setMessage('Purchase successful!', 'success');
    } finally {
      this.busyAction = false;
      triggerBtn.disabled = false;
    }
  }

  private async handleEquip(
    itemId: string,
    triggerBtn: HTMLButtonElement
  ): Promise<void> {
    if (this.busyAction || this.metaStore.isActionInFlight('shop:equip')) {
      return;
    }
    this.busyAction = true;
    triggerBtn.disabled = true;
    this.statusBanner.setMessage('Equipping...', 'info');
    try {
      const result = await this.metaStore.equipCosmetic(itemId);
      if (result.ignored) return;
      if (!result.ok) {
        this.statusBanner.setMessage(
          result.error || 'Equipping failed.',
          'error'
        );
        return;
      }
      this.statusBanner.setMessage('Successfully equipped!', 'success');
    } finally {
      this.busyAction = false;
      triggerBtn.disabled = false;
    }
  }

  public show(): void {
    this.statusBanner.clear();
    this.modal.open();
    this.renderItems();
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
