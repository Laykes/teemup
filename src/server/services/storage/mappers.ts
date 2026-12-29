import { sanitizeTalentRanks } from '../../../shared/talents.js';
import type {
  AccountProfile,
  BatchRewardParams,
  GuestProgress,
  ProcessedPaymentEvent,
  SeasonProgress,
} from './types.js';

export function cloneAccount(profile: AccountProfile): AccountProfile {
  return {
    id: profile.id,
    username: profile.username,
    bossTokens: profile.bossTokens,
    premiumGems: profile.premiumGems,
    totalBossKills: profile.totalBossKills,
    ownedCosmetics: [...profile.ownedCosmetics],
    equippedSkin: profile.equippedSkin,
    equippedTrail: profile.equippedTrail,
    activeBoosts: [...profile.activeBoosts],
    globalXp: profile.globalXp ?? 0,
    talentRanks: { ...(profile.talentRanks ?? {}) },
  };
}

export function cloneSeasonProgress(progress: SeasonProgress): SeasonProgress {
  return {
    userId: progress.userId,
    seasonId: progress.seasonId,
    seasonXp: progress.seasonXp,
    hasPremiumPass: progress.hasPremiumPass,
    claimedPassTiers: [...progress.claimedPassTiers],
  };
}

export function cloneGuestProgress(progress: GuestProgress): GuestProgress {
  return {
    guestTokenHash: progress.guestTokenHash,
    bossTokens: progress.bossTokens,
    seasonXp: progress.seasonXp,
    lastSeenAt: progress.lastSeenAt,
    claimedByUserId: progress.claimedByUserId,
  };
}

export function clonePaymentEvent(
  event: ProcessedPaymentEvent
): ProcessedPaymentEvent {
  return {
    eventId: event.eventId,
    userId: event.userId,
    gemsAdded: event.gemsAdded,
    createdAt: event.createdAt,
  };
}

export function cloneBatchRewardParams(
  params: BatchRewardParams
): BatchRewardParams {
  return {
    ...(params.batchId !== undefined ? { batchId: params.batchId } : {}),
    seasonId: params.seasonId,
    nowMs: params.nowMs,
    users: params.users.map((u) => ({ ...u })),
    guests: params.guests.map((g) => ({ ...g })),
  };
}

export function defaultSeasonProgress(
  userId: string,
  seasonId: string
): SeasonProgress {
  return {
    userId,
    seasonId,
    seasonXp: 0,
    hasPremiumPass: false,
    claimedPassTiers: [],
  };
}

export class AsyncMutex {
  private tail: Promise<void> = Promise.resolve();

  public async runExclusive<T>(fn: () => Promise<T> | T): Promise<T> {
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prev = this.tail;
    this.tail = prev.then(() => next);
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

export function parseJsonArray(raw: unknown, fallback: string[] = []): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item));
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item));
      }
    } catch {
      return [...fallback];
    }
  }
  return [...fallback];
}

export function parseJsonRecord(raw: unknown): Record<string, number> {
  if (typeof raw === 'string') {
    try {
      return sanitizeTalentRanks(JSON.parse(raw));
    } catch {
      return {};
    }
  }
  return sanitizeTalentRanks(raw);
}

/**
 * Supports either an absolute epoch timestamp cutoff or a relative age in ms.
 */
export function normalizeGuestCutoff(
  olderThanMs: number,
  nowMs = Date.now()
): number {
  return olderThanMs > 1_000_000_000 ? olderThanMs : nowMs - olderThanMs;
}

export function mapAccountRow(row: Record<string, any>): AccountProfile {
  return {
    id: String(row.id),
    username: String(row.username),
    bossTokens: Number(row.boss_tokens),
    premiumGems: Number(row.premium_gems),
    totalBossKills: Number(row.total_boss_kills),
    ownedCosmetics: parseJsonArray(row.owned_cosmetics, ['default', 'none']),
    equippedSkin: String(row.equipped_skin || 'default'),
    equippedTrail: String(row.equipped_trail || 'none'),
    activeBoosts: parseJsonArray(row.active_boosts, []),
    globalXp: Number(row.global_xp ?? 0),
    talentRanks: parseJsonRecord(row.talent_ranks),
  };
}

export function mapSeasonRow(row: Record<string, any>): SeasonProgress {
  return {
    userId: String(row.user_id),
    seasonId: String(row.season_id),
    seasonXp: Number(row.season_xp),
    hasPremiumPass: Boolean(row.has_premium_pass),
    claimedPassTiers: parseJsonArray(row.claimed_pass_tiers, []),
  };
}

export function mapGuestRow(row: Record<string, any>): GuestProgress {
  return {
    guestTokenHash: String(row.guest_token_hash),
    bossTokens: Number(row.boss_tokens),
    seasonXp: Number(row.season_xp),
    lastSeenAt: Number(row.last_seen_at),
    claimedByUserId: row.claimed_by_user_id
      ? String(row.claimed_by_user_id)
      : null,
  };
}

export function mapPaymentRow(row: Record<string, any>): ProcessedPaymentEvent {
  return {
    eventId: String(row.event_id),
    userId: String(row.user_id),
    gemsAdded: Number(row.gems_added),
    createdAt: Number(row.created_at),
  };
}
