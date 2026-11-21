import {
  BATTLE_PASS_TIERS,
  SEASON_CONFIG,
  type BattlePassReward,
  type BattlePassTrack,
  type SeasonConfig,
} from '../../shared/cosmetics.js';
import { ServiceError } from './errors.js';
import type {
  IStorageRepository,
  PublicAccountProfile,
  SeasonProgress,
} from './storageRepository.js';
import { toPublicProfile } from './storageRepository.js';

export class BattlePassService {
  constructor(
    private readonly repo: IStorageRepository,
    private seasonConfig: SeasonConfig = SEASON_CONFIG
  ) {}

  public setSeasonConfig(config: SeasonConfig): void {
    this.seasonConfig = config;
  }

  public getSeasonConfig(): SeasonConfig {
    return this.seasonConfig;
  }

  public async getSeasonProgress(
    userId: string,
    seasonId = this.seasonConfig.id
  ): Promise<SeasonProgress> {
    return this.repo.getSeasonProgress(userId, seasonId);
  }

  public async addSeasonXp(
    userId: string,
    xp: number,
    seasonId = this.seasonConfig.id
  ): Promise<SeasonProgress> {
    return this.repo.transaction(async (tx) => {
      const sp = await tx.getSeasonProgress(userId, seasonId);
      const gain = Math.max(0, Math.floor(xp));
      sp.seasonXp += gain;
      await tx.saveSeasonProgress(sp);
      return sp;
    });
  }

  public async upgradeToPremiumPass(
    userId: string,
    seasonId = this.seasonConfig.id
  ): Promise<{ profile: PublicAccountProfile; seasonProgress: SeasonProgress }> {
    return this.repo.transaction(async (tx) => {
      const account = await tx.getAccountById(userId);
      if (!account) {
        throw new ServiceError('ACCOUNT_NOT_FOUND', 'User account not found.');
      }

      const seasonProgress = await tx.getSeasonProgress(userId, seasonId);
      if (seasonProgress.hasPremiumPass) {
        throw new ServiceError(
          'ALREADY_PREMIUM_PASS',
          'You already own the Premium Battle Pass for this season.'
        );
      }

      if (account.premiumGems < this.seasonConfig.premiumPassGemCost) {
        throw new ServiceError(
          'INSUFFICIENT_FUNDS',
          `Insufficient Premium Gems (${this.seasonConfig.premiumPassGemCost} required).`
        );
      }

      account.premiumGems -= this.seasonConfig.premiumPassGemCost;
      seasonProgress.hasPremiumPass = true;

      await tx.updateAccount(account);
      await tx.saveSeasonProgress(seasonProgress);

      return {
        profile: toPublicProfile(account),
        seasonProgress,
      };
    });
  }

  public async claimTierReward(
    userId: string,
    tier: number,
    track: BattlePassTrack,
    seasonId = this.seasonConfig.id
  ): Promise<{
    profile: PublicAccountProfile;
    seasonProgress: SeasonProgress;
    reward: BattlePassReward;
  }> {
    const tierDef = BATTLE_PASS_TIERS.find((t) => t.tier === tier);
    if (!tierDef) {
      throw new ServiceError(
        'INVALID_TIER',
        `Battle Pass tier ${tier} does not exist.`
      );
    }

    return this.repo.transaction(async (tx) => {
      const account = await tx.getAccountById(userId);
      if (!account) {
        throw new ServiceError('ACCOUNT_NOT_FOUND', 'User account not found.');
      }

      const seasonProgress = await tx.getSeasonProgress(userId, seasonId);
      if (seasonProgress.seasonXp < tierDef.requiredXp) {
        throw new ServiceError(
          'TIER_NOT_REACHED',
          `Tier ${tier} has not been reached yet (${seasonProgress.seasonXp}/${tierDef.requiredXp} Season XP).`
        );
      }

      if (track === 'PREMIUM' && !seasonProgress.hasPremiumPass) {
        throw new ServiceError(
          'PREMIUM_PASS_REQUIRED',
          'The Premium Battle Pass is required for this reward track.'
        );
      }

      const claimKey = `${tier}:${track}`;
      if (seasonProgress.claimedPassTiers.includes(claimKey)) {
        throw new ServiceError(
          'TIER_ALREADY_CLAIMED',
          `Reward for tier ${tier} (${track}) has already been claimed.`
        );
      }

      const reward =
        track === 'FREE' ? tierDef.freeReward : tierDef.premiumReward;

      switch (reward.type) {
        case 'BOSS_TOKENS':
          account.bossTokens += reward.amount ?? 0;
          break;
        case 'PREMIUM_GEMS':
          account.premiumGems += reward.amount ?? 0;
          break;
        case 'COSMETIC':
          if (
            reward.itemId &&
            !account.ownedCosmetics.includes(reward.itemId)
          ) {
            account.ownedCosmetics.push(reward.itemId);
          }
          break;
        case 'BOOST':
          if (reward.itemId && !account.activeBoosts.includes(reward.itemId)) {
            account.activeBoosts.push(reward.itemId);
          }
          break;
      }

      seasonProgress.claimedPassTiers.push(claimKey);

      await tx.updateAccount(account);
      await tx.saveSeasonProgress(seasonProgress);

      return {
        profile: toPublicProfile(account),
        seasonProgress,
        reward,
      };
    });
  }
}
