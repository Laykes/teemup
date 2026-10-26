import {
  COSMETIC_ITEMS,
  SHOP_OFFERS,
  type CosmeticCategory,
  type CosmeticItemDefinition,
  type ShopOfferDefinition,
} from '../../shared/cosmetics.js';
import type { ClientMetaState } from './authUi.js';

export class ShopUi {
  private readonly overlay: HTMLElement;
  private readonly modal: HTMLElement;
  private readonly itemsContainer: HTMLElement;
  private readonly currencyHeader: HTMLElement;
  private selectedCategory: CosmeticCategory = 'SKIN';
  private currentState: ClientMetaState | null = null;
  private statusMessage: HTMLElement;

  constructor(
    container: HTMLElement,
    private readonly onStateChange: () => void,
    private readonly onOpenAuthModal?: () => void,
  ) {
    this.overlay = document.createElement('div');
    this.overlay.id = 'shop-overlay';
    Object.assign(this.overlay.style, {
      position: 'absolute',
      inset: '0',
      background: 'rgba(7, 10, 18, 0.88)',
      backdropFilter: 'blur(8px)',
      display: 'none',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: '150',
      fontFamily: "'Inter', system-ui, sans-serif",
      userSelect: 'none',
      color: '#e2e8f0',
    });

    this.modal = document.createElement('div');
    Object.assign(this.modal.style, {
      width: '780px',
      maxWidth: '94vw',
      maxHeight: '88vh',
      background: '#0f172a',
      border: '1px solid #1e293b',
      borderRadius: '16px',
      padding: '28px',
      boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.85)',
      display: 'flex',
      flexDirection: 'column',
      gap: '20px',
      overflow: 'hidden',
    });

    // Header
    const header = document.createElement('div');
    Object.assign(header.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
    });

    const headerLeft = document.createElement('div');
    headerLeft.innerHTML = `
      <h2 style="font-size: 22px; font-weight: 800; color: #ffffff; display: flex; align-items: center; gap: 8px;">
        🛒 KOSMETIK- & RUN-SHOP
      </h2>
      <p style="font-size: 12px; color: #94a3b8; margin-top: 2px;">
        100% faire Kosmetika &amp; mit Boss-Tokens erspielbare Boosts
      </p>
    `;

    const headerRight = document.createElement('div');
    Object.assign(headerRight.style, {
      display: 'flex',
      alignItems: 'center',
      gap: '12px',
    });

    this.currencyHeader = document.createElement('div');
    Object.assign(this.currencyHeader.style, {
      display: 'flex',
      gap: '8px',
      fontSize: '13px',
      fontWeight: '700',
    });
    headerRight.appendChild(this.currencyHeader);

    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕';
    Object.assign(closeBtn.style, {
      background: 'transparent',
      border: 'none',
      color: '#94a3b8',
      fontSize: '20px',
      cursor: 'pointer',
      padding: '4px 8px',
    });
    closeBtn.addEventListener('click', () => this.hide());
    headerRight.appendChild(closeBtn);

    header.appendChild(headerLeft);
    header.appendChild(headerRight);
    this.modal.appendChild(header);

    // Category Tabs
    const tabsRow = document.createElement('div');
    Object.assign(tabsRow.style, {
      display: 'flex',
      gap: '8px',
      borderBottom: '1px solid #1e293b',
      paddingBottom: '12px',
    });

    const categories: Array<{ id: CosmeticCategory; label: string }> = [
      { id: 'SKIN', label: 'Blob-Skins' },
      { id: 'TRAIL', label: 'Bewegungs-Spuren' },
      { id: 'BOOST', label: 'Run-Boosts (Gratis-Währung)' },
    ];

    for (const cat of categories) {
      const tabBtn = document.createElement('button');
      tabBtn.textContent = cat.label;
      tabBtn.dataset.category = cat.id;
      Object.assign(tabBtn.style, {
        padding: '8px 16px',
        borderRadius: '8px',
        border: '1px solid #334155',
        background: cat.id === this.selectedCategory ? '#1e293b' : 'transparent',
        color: cat.id === this.selectedCategory ? '#ffffff' : '#94a3b8',
        fontWeight: cat.id === this.selectedCategory ? '700' : '500',
        fontSize: '13px',
        cursor: 'pointer',
        transition: 'all 0.15s ease',
      });

      tabBtn.addEventListener('click', () => {
        this.selectedCategory = cat.id;
        for (const child of tabsRow.children) {
          const btn = child as HTMLButtonElement;
          const active = btn.dataset.category === this.selectedCategory;
          btn.style.background = active ? '#1e293b' : 'transparent';
          btn.style.color = active ? '#ffffff' : '#94a3b8';
          btn.style.fontWeight = active ? '700' : '500';
          btn.style.borderColor = active ? '#00a8ff' : '#334155';
        }
        this.renderItems();
      });

      tabsRow.appendChild(tabBtn);
    }
    this.modal.appendChild(tabsRow);

    // Status message for feedback / errors
    this.statusMessage = document.createElement('div');
    Object.assign(this.statusMessage.style, {
      fontSize: '12px',
      fontWeight: '600',
      minHeight: '16px',
      color: '#f87171',
    });
    this.modal.appendChild(this.statusMessage);

    // Items Container (scrollable)
    this.itemsContainer = document.createElement('div');
    Object.assign(this.itemsContainer.style, {
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
      gap: '14px',
      overflowY: 'auto',
      paddingRight: '6px',
      maxHeight: '52vh',
    });
    this.modal.appendChild(this.itemsContainer);

    this.overlay.appendChild(this.modal);
    container.appendChild(this.overlay);

    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) {
        this.hide();
      }
    });
  }

  public update(state: ClientMetaState): void {
    this.currentState = state;
    const tokens = state.profile
      ? state.profile.bossTokens
      : state.guestProgress?.bossTokens ?? 0;
    const gems = state.profile?.premiumGems ?? 0;
    this.currencyHeader.innerHTML = `
      <span style="color: #fbbf24; background: rgba(245, 158, 11, 0.15); border: 1px solid rgba(245, 158, 11, 0.4); padding: 4px 10px; border-radius: 9999px;">🪙 ${tokens}</span>
      <span style="color: #38bdf8; background: rgba(56, 189, 248, 0.15); border: 1px solid rgba(56, 189, 248, 0.4); padding: 4px 10px; border-radius: 9999px;">💎 ${gems}</span>
    `;

    this.renderItems();
  }

  private renderItems(): void {
    this.itemsContainer.innerHTML = '';
    const state = this.currentState;
    const profile = state?.profile ?? null;
    const isGuest = !state?.authenticated;

    // Build items for current category
    const itemsList: CosmeticItemDefinition[] = Object.values(COSMETIC_ITEMS).filter(
      (item) => item.category === this.selectedCategory,
    );

    // Group shop offers by itemId
    const offersByItem = new Map<string, ShopOfferDefinition[]>();
    for (const offer of SHOP_OFFERS) {
      if (!offersByItem.has(offer.itemId)) {
        offersByItem.set(offer.itemId, []);
      }
      offersByItem.get(offer.itemId)!.push(offer);
    }

    if (isGuest && (this.selectedCategory === 'SKIN' || this.selectedCategory === 'TRAIL')) {
      const guestBanner = document.createElement('div');
      Object.assign(guestBanner.style, {
        gridColumn: '1 / -1',
        background: 'rgba(56, 189, 248, 0.08)',
        border: '1px solid rgba(56, 189, 248, 0.25)',
        borderRadius: '8px',
        padding: '10px 14px',
        fontSize: '12px',
        color: '#93c5fd',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
      });
      guestBanner.innerHTML = `
        <span>Bitte einloggen/registrieren, um Items dauerhaft freizuschalten.</span>
      `;
      const loginBtn = document.createElement('button');
      loginBtn.textContent = 'Account erstellen / Login';
      Object.assign(loginBtn.style, {
        background: '#00a8ff',
        color: '#ffffff',
        border: 'none',
        borderRadius: '6px',
        padding: '6px 12px',
        fontSize: '12px',
        fontWeight: '700',
        cursor: 'pointer',
      });
      loginBtn.addEventListener('click', () => {
        this.hide();
        this.onOpenAuthModal?.();
      });
      guestBanner.appendChild(loginBtn);
      this.itemsContainer.appendChild(guestBanner);
    }

    for (const item of itemsList) {
      const card = document.createElement('div');
      Object.assign(card.style, {
        background: '#131d33',
        border: '1px solid #1e293b',
        borderRadius: '12px',
        padding: '16px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: '12px',
      });

      const topSection = document.createElement('div');
      topSection.style.display = 'flex';
      topSection.style.flexDirection = 'column';
      topSection.style.gap = '6px';

      const isEquippedSkin =
        item.category === 'SKIN' &&
        (profile?.equippedSkin === item.id || (!profile?.equippedSkin && item.id === 'default'));
      const isEquippedTrail =
        item.category === 'TRAIL' &&
        (profile?.equippedTrail === item.id || (!profile?.equippedTrail && item.id === 'none'));
      const isEquipped = isEquippedSkin || isEquippedTrail;

      const isOwned =
        item.id === 'default' ||
        item.id === 'none' ||
        (profile?.ownedCosmetics.includes(item.id) ?? false);

      const isBoostActive =
        item.category === 'BOOST' && (profile?.activeBoosts.includes(item.id) ?? false);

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
        badge.textContent = 'AUSGERÜSTET';
        badge.style.background = 'rgba(16, 185, 129, 0.2)';
        badge.style.color = '#34d399';
        badge.style.border = '1px solid #10b981';
      } else if (isBoostActive) {
        badge.textContent = 'AKTIV FÜR RUN';
        badge.style.background = 'rgba(234, 88, 12, 0.2)';
        badge.style.color = '#fb923c';
        badge.style.border = '1px solid #ea580c';
      } else if (isOwned) {
        badge.textContent = 'IM BESITZ';
        badge.style.background = 'rgba(56, 189, 248, 0.15)';
        badge.style.color = '#38bdf8';
        badge.style.border = '1px solid #0284c7';
      }
      if (badge.textContent) {
        titleRow.appendChild(itemName);
        titleRow.appendChild(badge);
      } else {
        titleRow.appendChild(itemName);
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
          equipBtn.textContent = isEquipped ? '✓ Ausgerüstet' : 'Ausrüsten';
          equipBtn.disabled = isEquipped;
          Object.assign(equipBtn.style, {
            background: isEquipped ? '#1e293b' : '#0284c7',
            color: isEquipped ? '#64748b' : '#ffffff',
            border: 'none',
            borderRadius: '6px',
            padding: '8px',
            fontSize: '12px',
            fontWeight: '700',
            cursor: isEquipped ? 'default' : 'pointer',
            transition: 'background 0.15s ease',
          });
          if (!isEquipped) {
            equipBtn.addEventListener('click', async () => {
              if (isGuest && item.id !== 'default' && item.id !== 'none') {
                this.onOpenAuthModal?.();
                return;
              }
              await this.handleEquip(item.id);
            });
          }
          actionSection.appendChild(equipBtn);
        } else {
          // Not owned: show purchase offers
          const offers = offersByItem.get(item.id) ?? [];
          if (offers.length === 0) {
            const bpBadge = document.createElement('div');
            bpBadge.textContent = 'Battle-Pass Exklusiv';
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
              const currencyIcon = offer.costCurrency === 'BOSS_TOKENS' ? '🪙' : '💎';
              buyBtn.textContent = `${currencyIcon} ${offer.costAmount}`;
              Object.assign(buyBtn.style, {
                flex: '1',
                background:
                  offer.costCurrency === 'BOSS_TOKENS'
                    ? 'rgba(245, 158, 11, 0.2)'
                    : 'rgba(56, 189, 248, 0.2)',
                border:
                  offer.costCurrency === 'BOSS_TOKENS'
                    ? '1px solid #f59e0b'
                    : '1px solid #00a8ff',
                color: offer.costCurrency === 'BOSS_TOKENS' ? '#fbbf24' : '#38bdf8',
                borderRadius: '6px',
                padding: '8px 4px',
                fontSize: '12px',
                fontWeight: '700',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              });

              buyBtn.addEventListener('click', async () => {
                if (isGuest) {
                  this.statusMessage.textContent =
                    'Bitte einloggen/registrieren, um Items zu kaufen.';
                  this.onOpenAuthModal?.();
                  return;
                }
                await this.handleBuy(offer.offerId);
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
          activeLabel.textContent = 'Bereits aktiv';
          activeLabel.disabled = true;
          Object.assign(activeLabel.style, {
            background: '#1e293b',
            color: '#64748b',
            border: 'none',
            borderRadius: '6px',
            padding: '8px',
            fontSize: '12px',
            fontWeight: '700',
            cursor: 'default',
          });
          actionSection.appendChild(activeLabel);
        } else {
          const offers = offersByItem.get(item.id) ?? [];
          for (const offer of offers) {
            const buyBtn = document.createElement('button');
            buyBtn.textContent = `🪙 ${offer.costAmount} (Aktivieren)`;
            Object.assign(buyBtn.style, {
              background: 'rgba(245, 158, 11, 0.2)',
              border: '1px solid #f59e0b',
              color: '#fbbf24',
              borderRadius: '6px',
              padding: '8px',
              fontSize: '12px',
              fontWeight: '700',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            });
            buyBtn.addEventListener('click', async () => {
              if (isGuest) {
                this.statusMessage.textContent =
                  'Bitte einloggen/registrieren, um Boosts zu kaufen.';
                this.onOpenAuthModal?.();
                return;
              }
              await this.handleBuy(offer.offerId);
            });
            actionSection.appendChild(buyBtn);
          }
        }
      }

      card.appendChild(actionSection);
      this.itemsContainer.appendChild(card);
    }
  }

  private async handleBuy(offerId: string): Promise<void> {
    this.statusMessage.textContent = 'Kauf wird verarbeitet...';
    this.statusMessage.style.color = '#38bdf8';
    try {
      const res = await fetch('/api/shop/buy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ offerId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        this.statusMessage.textContent = data.error || data.message || 'Kauf fehlgeschlagen.';
        this.statusMessage.style.color = '#f87171';
        return;
      }
      this.statusMessage.textContent = 'Kauf erfolgreich!';
      this.statusMessage.style.color = '#34d399';
      this.onStateChange();
    } catch {
      this.statusMessage.textContent = 'Netzwerkfehler beim Kauf.';
      this.statusMessage.style.color = '#f87171';
    }
  }

  private async handleEquip(itemId: string): Promise<void> {
    this.statusMessage.textContent = 'Wird ausgerüstet...';
    this.statusMessage.style.color = '#38bdf8';
    try {
      const res = await fetch('/api/shop/equip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        this.statusMessage.textContent = data.error || data.message || 'Ausrüsten fehlgeschlagen.';
        this.statusMessage.style.color = '#f87171';
        return;
      }
      this.statusMessage.textContent = 'Erfolgreich ausgerüstet!';
      this.statusMessage.style.color = '#34d399';
      this.onStateChange();
    } catch {
      this.statusMessage.textContent = 'Netzwerkfehler beim Ausrüsten.';
      this.statusMessage.style.color = '#f87171';
    }
  }

  public show(): void {
    this.statusMessage.textContent = '';
    this.overlay.style.display = 'flex';
    this.renderItems();
  }

  public hide(): void {
    this.overlay.style.display = 'none';
  }

  public isOpen(): boolean {
    return this.overlay.style.display === 'flex';
  }
}
