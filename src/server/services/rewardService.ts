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

export function aggregateRewardDeltas(
  participants: RewardParticipant[],
  reward: { bossTokens: number; seasonXp: number }
): { users: UserRewardDelta[]; guests: GuestRewardDelta[] } {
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

  return {
    users: Array.from(users.values()),
    guests: Array.from(guests.values()),
  };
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

    const { users, guests } = aggregateRewardDeltas(participants, reward);
    this.repo.grantBossKillRewardsBatch({
      users,
      guests,
      seasonId,
      nowMs,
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
