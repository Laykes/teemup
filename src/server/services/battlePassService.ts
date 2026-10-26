import {
  BATTLE_PASS_TIERS,
  SEASON_CONFIG,
  type BattlePassReward,
  type BattlePassTrack,
  type SeasonConfig,
} from '../../shared/cosmetics.js';
import { ServiceError } from './authService.js';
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

  public getSeasonProgress(
    userId: string,
    seasonId = this.seasonConfig.id
  ): SeasonProgress {
    return this.repo.getSeasonProgress(userId, seasonId);
  }

  public addSeasonXp(
    userId: string,
    xp: number,
    seasonId = this.seasonConfig.id
  ): SeasonProgress {
    return this.repo.transaction(() => {
      const sp = this.repo.getSeasonProgress(userId, seasonId);
      const gain = Math.max(0, Math.floor(xp));
      sp.seasonXp += gain;
      this.repo.saveSeasonProgress(sp);
      return sp;
    });
  }

  public upgradeToPremiumPass(
    userId: string,
    seasonId = this.seasonConfig.id
  ): { profile: PublicAccountProfile; seasonProgress: SeasonProgress } {
    return this.repo.transaction(() => {
      const account = this.repo.getAccountById(userId);
      if (!account) {
        throw new ServiceError('ACCOUNT_NOT_FOUND', 'Benutzerkonto nicht gefunden.');
      }

      const seasonProgress = this.repo.getSeasonProgress(userId, seasonId);
      if (seasonProgress.hasPremiumPass) {
        throw new ServiceError(
          'ALREADY_PREMIUM_PASS',
          'Du besitzt den Premium Battle Pass für diese Saison bereits.'
        );
      }

      if (account.premiumGems < this.seasonConfig.premiumPassGemCost) {
        throw new ServiceError(
          'INSUFFICIENT_FUNDS',
          `Nicht genügend Premium-Gems vorhanden (${this.seasonConfig.premiumPassGemCost} benötigt).`
        );
      }

      account.premiumGems -= this.seasonConfig.premiumPassGemCost;
      seasonProgress.hasPremiumPass = true;

      this.repo.updateAccount(account);
      this.repo.saveSeasonProgress(seasonProgress);

      return {
        profile: toPublicProfile(account),
        seasonProgress,
      };
    });
  }

  public claimTierReward(
    userId: string,
    tier: number,
    track: BattlePassTrack,
    seasonId = this.seasonConfig.id
  ): {
    profile: PublicAccountProfile;
    seasonProgress: SeasonProgress;
    reward: BattlePassReward;
  } {
    return this.repo.transaction(() => {
      const tierDef = BATTLE_PASS_TIERS.find((t) => t.tier === tier);
      if (!tierDef) {
        throw new ServiceError('INVALID_TIER', `Battle-Pass-Stufe ${tier} existiert nicht.`);
      }

      const account = this.repo.getAccountById(userId);
      if (!account) {
        throw new ServiceError('ACCOUNT_NOT_FOUND', 'Benutzerkonto nicht gefunden.');
      }

      const seasonProgress = this.repo.getSeasonProgress(userId, seasonId);
      if (seasonProgress.seasonXp < tierDef.requiredXp) {
        throw new ServiceError(
          'TIER_NOT_REACHED',
          `Stufe ${tier} wurde noch nicht erreicht (${seasonProgress.seasonXp}/${tierDef.requiredXp} Season-XP).`
        );
      }

      if (track === 'PREMIUM' && !seasonProgress.hasPremiumPass) {
        throw new ServiceError(
          'PREMIUM_PASS_REQUIRED',
          'Für diesen Belohnungs-Zweig wird der Premium Battle Pass benötigt.'
        );
      }

      const claimKey = `${tier}:${track}`;
      if (seasonProgress.claimedPassTiers.includes(claimKey)) {
        throw new ServiceError(
          'TIER_ALREADY_CLAIMED',
          `Die Belohnung für Stufe ${tier} (${track}) wurde bereits eingelöst.`
        );
      }

      const reward = track === 'FREE' ? tierDef.freeReward : tierDef.premiumReward;

      switch (reward.type) {
        case 'BOSS_TOKENS':
          account.bossTokens += reward.amount ?? 0;
          break;
        case 'PREMIUM_GEMS':
          account.premiumGems += reward.amount ?? 0;
          break;
        case 'COSMETIC':
          if (reward.itemId && !account.ownedCosmetics.includes(reward.itemId)) {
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

      this.repo.updateAccount(account);
      this.repo.saveSeasonProgress(seasonProgress);

      return {
        profile: toPublicProfile(account),
        seasonProgress,
        reward,
      };
    });
  }
}
