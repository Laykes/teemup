import { SEASON_CONFIG } from '../../shared/cosmetics.js';
import type {
  GuestRewardDelta,
  IStorageRepository,
  UserRewardDelta,
} from './storageRepository.js';

export interface RewardParticipant {
  id: string;
  userId?: string;
  guestTokenHash?: string;
  isBot?: boolean;
}

export class RewardService {
  constructor(
    private readonly repo: IStorageRepository,
    private readonly defaultSeasonId: string = SEASON_CONFIG.id
  ) {}

  public grantBossKillRewardsBatch(
    participants: RewardParticipant[],
    reward: { bossTokens: number; seasonXp: number },
    seasonId = this.defaultSeasonId,
    nowMs = Date.now()
  ): void {
    if (!participants || participants.length === 0) return;

    if (this.repo.grantBossKillRewardsBatch) {
      const users = new Map<string, UserRewardDelta>();
      const guests = new Map<string, GuestRewardDelta>();
      for (const p of participants) {
        if (p.isBot) continue;
        if (p.userId) {
          const existing = users.get(p.userId);
          if (existing) {
            existing.bossTokens += reward.bossTokens;
            existing.seasonXp += reward.seasonXp;
            existing.bossKills += 1;
          } else {
            users.set(p.userId, {
              userId: p.userId,
              bossTokens: reward.bossTokens,
              seasonXp: reward.seasonXp,
              bossKills: 1,
            });
          }
        } else if (p.guestTokenHash) {
          const existing = guests.get(p.guestTokenHash);
          if (existing) {
            existing.bossTokens += reward.bossTokens;
            existing.seasonXp += reward.seasonXp;
          } else {
            guests.set(p.guestTokenHash, {
              guestTokenHash: p.guestTokenHash,
              bossTokens: reward.bossTokens,
              seasonXp: reward.seasonXp,
            });
          }
        }
      }
      this.repo.grantBossKillRewardsBatch({
        users: Array.from(users.values()),
        guests: Array.from(guests.values()),
        seasonId,
        nowMs,
      });
      return;
    }

    this.repo.transaction(() => {
      for (const p of participants) {
        if (p.isBot) continue;

        if (p.userId) {
          const account = this.repo.getAccountById(p.userId);
          if (account) {
            account.bossTokens += reward.bossTokens;
            account.totalBossKills += 1;
            this.repo.updateAccount(account);

            const seasonProgress = this.repo.getSeasonProgress(p.userId, seasonId);
            seasonProgress.seasonXp += reward.seasonXp;
            this.repo.saveSeasonProgress(seasonProgress);
          }
        } else if (p.guestTokenHash) {
          let guest = this.repo.getGuestProgress(p.guestTokenHash);
          if (!guest) {
            guest = {
              guestTokenHash: p.guestTokenHash,
              bossTokens: 0,
              seasonXp: 0,
              lastSeenAt: nowMs,
              claimedByUserId: null,
            };
          }

          if (!guest.claimedByUserId) {
            guest.bossTokens += reward.bossTokens;
            guest.seasonXp += reward.seasonXp;
            guest.lastSeenAt = nowMs;
            this.repo.upsertGuestProgress(guest);
          }
        }
      }
    });
  }

  public createBatchCallback(seasonId = this.defaultSeasonId) {
    return (
      qualifiedHumans: RewardParticipant[],
      reward: { bossTokens: number; seasonXp: number }
    ) => {
      this.grantBossKillRewardsBatch(qualifiedHumans, reward, seasonId);
    };
  }
}
