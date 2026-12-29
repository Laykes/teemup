import { SEASON_CONFIG } from '../../shared/cosmetics.js';
import { TALENT_REGISTRY } from '../../shared/talents.js';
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
  globalXpMul?: number;
  talentRanks?: Record<string, number>;
}

function resolveParticipantGlobalXpMul(participant: RewardParticipant): number {
  if (typeof participant.globalXpMul === 'number' && Number.isFinite(participant.globalXpMul)) {
    return Math.max(0, participant.globalXpMul);
  }
  const flowRank = participant.talentRanks?.util_flow ?? 0;
  const maxRank = TALENT_REGISTRY.util_flow?.maxRank ?? 3;
  const clampedRank = Math.max(0, Math.min(maxRank, Math.floor(flowRank)));
  return 1 + 0.1 * clampedRank;
}

export function aggregateRewardDeltas(
  participants: RewardParticipant[],
  reward: { bossTokens: number; seasonXp: number; globalXp?: number }
): { users: UserRewardDelta[]; guests: GuestRewardDelta[] } {
  const users = new Map<string, UserRewardDelta>();
  const guests = new Map<string, GuestRewardDelta>();
  const baseGlobalXp = reward.globalXp ?? 0;

  for (const p of participants) {
    if (p.isBot) continue;
    if (p.userId) {
      // Defense-in-depth: grant at most once per user identity in a single boss-kill batch.
      if (!users.has(p.userId)) {
        const globalXp = Math.max(
          0,
          Math.round(baseGlobalXp * resolveParticipantGlobalXpMul(p))
        );
        users.set(p.userId, {
          userId: p.userId,
          bossTokens: reward.bossTokens,
          seasonXp: reward.seasonXp,
          bossKills: 1,
          ...(globalXp > 0 ? { globalXp } : {}),
        });
      }
    } else if (p.guestTokenHash) {
      // Defense-in-depth: grant at most once per guest identity in a single boss-kill batch.
      if (!guests.has(p.guestTokenHash)) {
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
    reward: { bossTokens: number; seasonXp: number; globalXp?: number },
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
   * Non-blocking enqueue for periodic/disconnect global account XP flushes.
   */
  public enqueueGlobalXpDeltas(
    deltas: Array<{ userId: string; globalXp: number }>,
    nowMs = Date.now()
  ): void {
    if (!deltas || deltas.length === 0) return;

    const byUser = new Map<string, number>();
    for (const d of deltas) {
      if (!d.userId || !Number.isFinite(d.globalXp) || d.globalXp <= 0) continue;
      const amount = Math.round(d.globalXp);
      if (amount <= 0) continue;
      byUser.set(d.userId, (byUser.get(d.userId) ?? 0) + amount);
    }

    if (byUser.size === 0) return;

    const users: UserRewardDelta[] = Array.from(byUser.entries()).map(
      ([userId, globalXp]) => ({
        userId,
        bossTokens: 0,
        seasonXp: 0,
        bossKills: 0,
        globalXp,
      })
    );

    this.batchWriter.enqueue({
      users,
      guests: [],
      seasonId: this.defaultSeasonId,
      nowMs,
    });
  }

  /**
   * Enqueues and awaits persistence of a boss-kill reward batch.
   */
  public async grantBossKillRewardsBatch(
    participants: RewardParticipant[],
    reward: { bossTokens: number; seasonXp: number; globalXp?: number },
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
      reward: { bossTokens: number; seasonXp: number; globalXp?: number }
    ) => {
      this.enqueueBossKillRewardsBatch(qualifiedHumans, reward, seasonId);
    };
  }
}
