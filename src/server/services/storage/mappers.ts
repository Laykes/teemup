import type {
  AccountProfile,
  GuestProgress,
  ProcessedPaymentEvent,
  SeasonProgress,
} from './types.js';

export function cloneDeep<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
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

export function accountToDbRow(profile: AccountProfile) {
  return {
    id: profile.id,
    username: profile.username,
    username_lower: profile.username.toLowerCase(),
    boss_tokens: profile.bossTokens,
    premium_gems: profile.premiumGems,
    total_boss_kills: profile.totalBossKills,
    owned_cosmetics: profile.ownedCosmetics,
    equipped_skin: profile.equippedSkin,
    equipped_trail: profile.equippedTrail,
    active_boosts: profile.activeBoosts,
  };
}

export function seasonToDbRow(progress: SeasonProgress) {
  return {
    user_id: progress.userId,
    season_id: progress.seasonId,
    season_xp: progress.seasonXp,
    has_premium_pass: progress.hasPremiumPass,
    claimed_pass_tiers: progress.claimedPassTiers,
  };
}

export function guestToDbRow(progress: GuestProgress) {
  return {
    guest_token_hash: progress.guestTokenHash,
    boss_tokens: progress.bossTokens,
    season_xp: progress.seasonXp,
    last_seen_at: progress.lastSeenAt,
    claimed_by_user_id: progress.claimedByUserId,
  };
}
