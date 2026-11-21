import {
  COSMETIC_ITEMS,
  SHOP_OFFERS,
} from '../../shared/cosmetics.js';
import { ServiceError } from './errors.js';
import type {
  IStorageRepository,
  PublicAccountProfile,
} from './storageRepository.js';
import { toPublicProfile } from './storageRepository.js';

class DuplicatePaymentEventRollback extends Error {
  constructor() {
    super('Duplicate payment event detected during commit');
    this.name = 'DuplicatePaymentEventRollback';
  }
}

export class ShopService {
  constructor(private readonly repo: IStorageRepository) {}

  public async buyItem(
    userId: string,
    offerId: string
  ): Promise<PublicAccountProfile> {
    const offer = SHOP_OFFERS.find((o) => o.offerId === offerId);
    if (!offer) {
      throw new ServiceError(
        'OFFER_NOT_FOUND',
        `Shop offer '${offerId}' was not found.`
      );
    }

    if (offer.category === 'BOOST' && offer.costCurrency === 'PREMIUM_GEMS') {
      throw new ServiceError(
        'PAY_TO_WIN_VIOLATION',
        'Gameplay boosts cannot be purchased with premium gems.'
      );
    }

    return this.repo.transaction(async (tx) => {
      const account = await tx.getAccountById(userId);
      if (!account) {
        throw new ServiceError('ACCOUNT_NOT_FOUND', 'User account not found.');
      }

      if (offer.category === 'SKIN' || offer.category === 'TRAIL') {
        if (account.ownedCosmetics.includes(offer.itemId)) {
          throw new ServiceError(
            'ALREADY_OWNED',
            'You already own this cosmetic item.'
          );
        }
      } else if (offer.category === 'BOOST') {
        if (account.activeBoosts.includes(offer.itemId)) {
          throw new ServiceError(
            'BOOST_ALREADY_ACTIVE',
            'This boost is already active for the next run.'
          );
        }
      }

      if (offer.costCurrency === 'BOSS_TOKENS') {
        if (account.bossTokens < offer.costAmount) {
          throw new ServiceError(
            'INSUFFICIENT_FUNDS',
            'Insufficient Boss Tokens.'
          );
        }
        account.bossTokens -= offer.costAmount;
      } else if (offer.costCurrency === 'PREMIUM_GEMS') {
        if (account.premiumGems < offer.costAmount) {
          throw new ServiceError(
            'INSUFFICIENT_FUNDS',
            'Insufficient Premium Gems.'
          );
        }
        account.premiumGems -= offer.costAmount;
      }

      if (offer.category === 'SKIN' || offer.category === 'TRAIL') {
        account.ownedCosmetics.push(offer.itemId);
      } else if (offer.category === 'BOOST') {
        account.activeBoosts.push(offer.itemId);
      }

      await tx.updateAccount(account);
      return toPublicProfile(account);
    });
  }

  public async equipCosmetic(
    userId: string,
    itemId: string
  ): Promise<PublicAccountProfile> {
    const item = COSMETIC_ITEMS[itemId];
    if (!item || (item.category !== 'SKIN' && item.category !== 'TRAIL')) {
      throw new ServiceError('INVALID_ITEM', 'Invalid skin or trail item.');
    }

    return this.repo.transaction(async (tx) => {
      const account = await tx.getAccountById(userId);
      if (!account) {
        throw new ServiceError('ACCOUNT_NOT_FOUND', 'User account not found.');
      }

      const isOwned =
        itemId === 'default' ||
        itemId === 'none' ||
        account.ownedCosmetics.includes(itemId);

      if (!isOwned) {
        throw new ServiceError(
          'NOT_OWNED',
          'Item must be unlocked or purchased before equipping.'
        );
      }

      if (item.category === 'SKIN') {
        account.equippedSkin = itemId;
      } else if (item.category === 'TRAIL') {
        account.equippedTrail = itemId;
      }

      await tx.updateAccount(account);
      return toPublicProfile(account);
    });
  }

  public async consumeActiveBoostsForRun(userId: string): Promise<string[]> {
    return this.repo.transaction(async (tx) => {
      const account = await tx.getAccountById(userId);
      if (
        !account ||
        !account.activeBoosts ||
        account.activeBoosts.length === 0
      ) {
        return [];
      }

      const uniqueBoosts = Array.from(new Set(account.activeBoosts));
      account.activeBoosts = [];
      await tx.updateAccount(account);
      return uniqueBoosts;
    });
  }

  public async getPlayerCosmetics(
    userId: string
  ): Promise<{ equippedSkin: string; equippedTrail: string } | null> {
    const account = await this.repo.getAccountById(userId);
    if (!account) return null;
    return {
      equippedSkin: account.equippedSkin || 'default',
      equippedTrail: account.equippedTrail || 'none',
    };
  }

  public async processPaymentWebhookStub(params: {
    userId: string;
    gemsAmount: number;
    eventId: string;
    nowMs?: number;
  }): Promise<{ profile: PublicAccountProfile; duplicate: boolean }> {
    if (
      !params.gemsAmount ||
      params.gemsAmount <= 0 ||
      !Number.isInteger(params.gemsAmount)
    ) {
      throw new ServiceError(
        'INVALID_AMOUNT',
        'Gems amount must be a positive integer.'
      );
    }

    try {
      return await this.repo.transaction(async (tx) => {
        const account = await tx.getAccountById(params.userId);
        if (!account) {
          throw new ServiceError(
            'ACCOUNT_NOT_FOUND',
            'User account for payment not found.'
          );
        }

        if (await tx.hasProcessedPaymentEvent(params.eventId)) {
          return {
            profile: toPublicProfile(account),
            duplicate: true,
          };
        }

        account.premiumGems += params.gemsAmount;
        await tx.updateAccount(account);

        const inserted = await tx.recordProcessedPaymentEvent(
          params.eventId,
          params.userId,
          params.gemsAmount,
          params.nowMs ?? Date.now()
        );
        if (!inserted) {
          // Concurrent payment event with the same eventId won the unique constraint;
          // roll back the account gem increment cleanly and return duplicate=true.
          throw new DuplicatePaymentEventRollback();
        }

        return {
          profile: toPublicProfile(account),
          duplicate: false,
        };
      });
    } catch (err) {
      if (err instanceof DuplicatePaymentEventRollback) {
        const account = await this.repo.getAccountById(params.userId);
        if (!account) {
          throw new ServiceError(
            'ACCOUNT_NOT_FOUND',
            'User account for payment not found.'
          );
        }
        return {
          profile: toPublicProfile(account),
          duplicate: true,
        };
      }
      throw err;
    }
  }
}
