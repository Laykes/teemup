import { SEASON_CONFIG } from '../../shared/cosmetics.js';
import {
  RewardBatchWriter,
  type GuestRewardDelta,
  type IStorageRepository,
  type RewardBatchWriterOptions,
  type UserRewardDelta,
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

export interface RewardServiceOptions {
  defaultSeasonId?: string;
  writerOptions?: RewardBatchWriterOptions;
}

export class RewardService {
  public readonly batchWriter: RewardBatchWriter;
  private readonly defaultSeasonId: string;

  constructor(
    private readonly repo: IStorageRepository,
    optionsOrSeasonId: string | RewardServiceOptions = SEASON_CONFIG.id
  ) {
    const options: RewardServiceOptions =
      typeof optionsOrSeasonId === 'string'
        ? { defaultSeasonId: optionsOrSeasonId }
        : optionsOrSeasonId;

    this.defaultSeasonId = options.defaultSeasonId ?? SEASON_CONFIG.id;
    this.batchWriter = new RewardBatchWriter(
      (batch) => this.repo.grantBossKillRewardsBatch(batch),
      options.writerOptions
    );
  }

  /**
   * Non-blocking enqueue safe to invoke from the 25-Hz simulation loop.
   * Batches are coalesced, stamped with an idempotent batchId, and persisted asynchronously.
   */
  public enqueueBossKillRewardsBatch(
    participants: RewardParticipant[],
    reward: { bossTokens: number; seasonXp: number },
    seasonId = this.defaultSeasonId,
    nowMs = Date.now(),
    batchId?: string
  ): void {
    if (!participants || participants.length === 0) return;

    const { users, guests } = aggregateRewardDeltas(participants, reward);
    if (users.length === 0 && guests.length === 0) return;

    this.batchWriter.enqueue({
      ...(batchId !== undefined ? { batchId } : {}),
      users,
      guests,
      seasonId,
      nowMs,
    });
  }

  /**
   * Enqueues and awaits persistence of a boss-kill reward batch.
   */
  public async grantBossKillRewardsBatch(
    participants: RewardParticipant[],
    reward: { bossTokens: number; seasonXp: number },
    seasonId = this.defaultSeasonId,
    nowMs = Date.now(),
    batchId?: string
  ): Promise<void> {
    this.enqueueBossKillRewardsBatch(
      participants,
      reward,
      seasonId,
      nowMs,
      batchId
    );
    await this.batchWriter.flush();
  }

  public async flush(): Promise<void> {
    await this.batchWriter.flush();
  }

  public createBatchCallback(seasonId = this.defaultSeasonId) {
    return (
      qualifiedHumans: RewardParticipant[],
      reward: { bossTokens: number; seasonXp: number }
    ) => {
      this.enqueueBossKillRewardsBatch(qualifiedHumans, reward, seasonId);
    };
  }
}
