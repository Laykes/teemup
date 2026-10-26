import {
  COSMETIC_ITEMS,
  SHOP_OFFERS,
} from '../../shared/cosmetics.js';
import { ServiceError } from './authService.js';
import type {
  IStorageRepository,
  PublicAccountProfile,
} from './storageRepository.js';
import { toPublicProfile } from './storageRepository.js';

export class ShopService {
  constructor(private readonly repo: IStorageRepository) {}

  public buyItem(userId: string, offerId: string): PublicAccountProfile {
    return this.repo.transaction(() => {
      const offer = SHOP_OFFERS.find((o) => o.offerId === offerId);
      if (!offer) {
        throw new ServiceError('OFFER_NOT_FOUND', `Shop-Angebot '${offerId}' wurde nicht gefunden.`);
      }

      if (offer.category === 'BOOST' && offer.costCurrency === 'PREMIUM_GEMS') {
        throw new ServiceError(
          'PAY_TO_WIN_VIOLATION',
          'Gameplay-Boosts dürfen nicht für Premium-Gems erworben werden.'
        );
      }

      const account = this.repo.getAccountById(userId);
      if (!account) {
        throw new ServiceError('ACCOUNT_NOT_FOUND', 'Benutzerkonto nicht gefunden.');
      }

      if (offer.category === 'SKIN' || offer.category === 'TRAIL') {
        if (account.ownedCosmetics.includes(offer.itemId)) {
          throw new ServiceError('ALREADY_OWNED', 'Dieser kosmetische Gegenstand befindet sich bereits in deinem Besitz.');
        }
      } else if (offer.category === 'BOOST') {
        if (account.activeBoosts.includes(offer.itemId)) {
          throw new ServiceError('BOOST_ALREADY_ACTIVE', 'Dieser Boost ist bereits für den nächsten Run aktiv.');
        }
      }

      if (offer.costCurrency === 'BOSS_TOKENS') {
        if (account.bossTokens < offer.costAmount) {
          throw new ServiceError('INSUFFICIENT_FUNDS', 'Nicht genügend Boss-Tokens vorhanden.');
        }
        account.bossTokens -= offer.costAmount;
      } else if (offer.costCurrency === 'PREMIUM_GEMS') {
        if (account.premiumGems < offer.costAmount) {
          throw new ServiceError('INSUFFICIENT_FUNDS', 'Nicht genügend Premium-Gems vorhanden.');
        }
        account.premiumGems -= offer.costAmount;
      }

      if (offer.category === 'SKIN' || offer.category === 'TRAIL') {
        account.ownedCosmetics.push(offer.itemId);
      } else if (offer.category === 'BOOST') {
        account.activeBoosts.push(offer.itemId);
      }

      this.repo.updateAccount(account);
      return toPublicProfile(account);
    });
  }

  public equipCosmetic(userId: string, itemId: string): PublicAccountProfile {
    return this.repo.transaction(() => {
      const item = COSMETIC_ITEMS[itemId];
      if (!item || (item.category !== 'SKIN' && item.category !== 'TRAIL')) {
        throw new ServiceError('INVALID_ITEM', 'Ungültiger Skin- oder Trail-Gegenstand.');
      }

      const account = this.repo.getAccountById(userId);
      if (!account) {
        throw new ServiceError('ACCOUNT_NOT_FOUND', 'Benutzerkonto nicht gefunden.');
      }

      const isOwned =
        itemId === 'default' ||
        itemId === 'none' ||
        account.ownedCosmetics.includes(itemId);

      if (!isOwned) {
        throw new ServiceError('NOT_OWNED', 'Gegenstand muss vor dem Ausrüsten freigeschaltet oder gekauft werden.');
      }

      if (item.category === 'SKIN') {
        account.equippedSkin = itemId;
      } else if (item.category === 'TRAIL') {
        account.equippedTrail = itemId;
      }

      this.repo.updateAccount(account);
      return toPublicProfile(account);
    });
  }

  public consumeActiveBoostsForRun(userId: string): string[] {
    return this.repo.transaction(() => {
      const account = this.repo.getAccountById(userId);
      if (!account || !account.activeBoosts || account.activeBoosts.length === 0) {
        return [];
      }

      const uniqueBoosts = Array.from(new Set(account.activeBoosts));
      account.activeBoosts = [];
      this.repo.updateAccount(account);
      return uniqueBoosts;
    });
  }

  public getPlayerCosmetics(
    userId: string
  ): { equippedSkin: string; equippedTrail: string } | null {
    const account = this.repo.getAccountById(userId);
    if (!account) return null;
    return {
      equippedSkin: account.equippedSkin || 'default',
      equippedTrail: account.equippedTrail || 'none',
    };
  }

  public processPaymentWebhookStub(params: {
    userId: string;
    gemsAmount: number;
    eventId: string;
    nowMs?: number;
  }): { profile: PublicAccountProfile; duplicate: boolean } {
    return this.repo.transaction(() => {
      if (!params.gemsAmount || params.gemsAmount <= 0 || !Number.isInteger(params.gemsAmount)) {
        throw new ServiceError('INVALID_AMOUNT', 'Gems-Betrag muss eine positive Ganzzahl sein.');
      }

      const account = this.repo.getAccountById(params.userId);
      if (!account) {
        throw new ServiceError('ACCOUNT_NOT_FOUND', 'Benutzerkonto für Zahlung nicht gefunden.');
      }

      if (this.repo.hasProcessedPaymentEvent(params.eventId)) {
        return {
          profile: toPublicProfile(account),
          duplicate: true,
        };
      }

      account.premiumGems += params.gemsAmount;
      this.repo.updateAccount(account);

      this.repo.recordProcessedPaymentEvent(
        params.eventId,
        params.userId,
        params.gemsAmount,
        params.nowMs ?? Date.now()
      );

      return {
        profile: toPublicProfile(account),
        duplicate: false,
      };
    });
  }
}
