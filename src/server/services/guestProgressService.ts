import crypto from 'node:crypto';
import { SEASON_CONFIG } from '../../shared/cosmetics.js';
import { ServiceError } from './errors.js';
import type {
  GuestProgress,
  IStorageRepository,
  PublicAccountProfile,
  SeasonProgress,
} from './storageRepository.js';
import { toPublicProfile } from './storageRepository.js';

export const GUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const HEX_64_REGEX = /^[a-fA-F0-9]{64}$/;

export function hashGuestToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function generateGuestToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Single source of truth for guest inactivity expiration: unclaimed guest
 * progress expires strictly after GUEST_TTL_MS of inactivity.
 */
export function isGuestExpired(
  guest: Pick<GuestProgress, 'lastSeenAt' | 'claimedByUserId'>,
  nowMs = Date.now()
): boolean {
  return !guest.claimedByUserId && nowMs - guest.lastSeenAt > GUEST_TTL_MS;
}

/** Manages server-side guest progress persistence, expiration, and account claiming. */
export class GuestProgressService {
  constructor(private readonly repo: IStorageRepository) {}

  /**
   * Reuses an existing, unclaimed server-issued guest token, or mints a fresh
   * server-generated token when missing, unknown, or already claimed.
   * Client-invented 64-hex tokens are never persisted as new rows.
   */
  public async ensureGuestToken(
    rawGuestToken?: string,
    nowMs = Date.now()
  ): Promise<{
    guestToken: string;
    guestTokenHash: string;
    progress: GuestProgress;
  }> {
    if (rawGuestToken && HEX_64_REGEX.test(rawGuestToken)) {
      const hash = hashGuestToken(rawGuestToken);
      const existingProgress = await this.repo.transaction(async (tx) => {
        const existing = await tx.getGuestProgress(hash);
        if (!existing || existing.claimedByUserId) {
          return null;
        }
        if (isGuestExpired(existing, nowMs)) {
          existing.bossTokens = 0;
          existing.seasonXp = 0;
        }
        existing.lastSeenAt = nowMs;
        await tx.upsertGuestProgress(existing);
        return existing;
      });

      if (existingProgress) {
        return {
          guestToken: rawGuestToken,
          guestTokenHash: hash,
          progress: existingProgress,
        };
      }
    }

    const token = generateGuestToken();
    const tokenHash = hashGuestToken(token);
    const progress: GuestProgress = {
      guestTokenHash: tokenHash,
      bossTokens: 0,
      seasonXp: 0,
      lastSeenAt: nowMs,
      claimedByUserId: null,
    };
    await this.repo.upsertGuestProgress(progress);
    return { guestToken: token, guestTokenHash: tokenHash, progress };
  }

  public async getGuestStatus(
    rawGuestToken: string,
    nowMs = Date.now()
  ): Promise<{ bossTokens: number; seasonXp: number; claimed: boolean } | null> {
    if (!HEX_64_REGEX.test(rawGuestToken)) {
      return null;
    }
    const hash = hashGuestToken(rawGuestToken);
    const existing = await this.repo.getGuestProgress(hash);
    if (!existing) return null;

    if (isGuestExpired(existing, nowMs)) {
      return { bossTokens: 0, seasonXp: 0, claimed: false };
    }

    return {
      bossTokens: existing.bossTokens,
      seasonXp: existing.seasonXp,
      claimed: Boolean(existing.claimedByUserId),
    };
  }

  public async cleanupExpiredGuests(nowMs = Date.now()): Promise<number> {
    return this.repo.deleteExpiredGuests(nowMs - GUEST_TTL_MS);
  }

  public async claimGuestProgress(
    userId: string,
    rawGuestToken: string,
    seasonId = SEASON_CONFIG.id,
    nowMs = Date.now()
  ): Promise<{
    guestTokenHash: string;
    bossTokens: number;
    seasonXp: number;
    profile: PublicAccountProfile;
    seasonProgress: SeasonProgress;
  }> {
    if (!HEX_64_REGEX.test(rawGuestToken)) {
      throw new ServiceError('GUEST_NOT_FOUND', 'Invalid guest token.', 404);
    }

    const guestHash = hashGuestToken(rawGuestToken);

    return this.repo.transaction(async (tx) => {
      // Acquire locks in canonical table order (accounts -> season_progress -> guest_progress)
      // to prevent deadlocks with concurrent reward batch writes.
      const account = await tx.getAccountById(userId);
      const guest = await tx.getGuestProgress(guestHash);

      if (!guest) {
        throw new ServiceError(
          'GUEST_NOT_FOUND',
          'Guest progress not found.',
          404
        );
      }

      if (guest.claimedByUserId) {
        throw new ServiceError(
          'GUEST_ALREADY_CLAIMED',
          'Guest progress has already been claimed.',
          409
        );
      }

      if (isGuestExpired(guest, nowMs)) {
        throw new ServiceError(
          'GUEST_EXPIRED',
          'Guest progress expired after 7 days of inactivity.',
          410
        );
      }

      if (!account) {
        throw new ServiceError(
          'ACCOUNT_NOT_FOUND',
          'User account not found.',
          404
        );
      }

      const transferredTokens = guest.bossTokens;
      const transferredXp = guest.seasonXp;

      account.bossTokens += transferredTokens;
      await tx.updateAccount(account);

      const seasonProgress = await tx.getSeasonProgress(userId, seasonId);
      seasonProgress.seasonXp += transferredXp;
      await tx.saveSeasonProgress(seasonProgress);

      guest.claimedByUserId = userId;
      guest.bossTokens = 0;
      guest.seasonXp = 0;
      guest.lastSeenAt = nowMs;
      await tx.upsertGuestProgress(guest);

      return {
        guestTokenHash: guestHash,
        bossTokens: transferredTokens,
        seasonXp: transferredXp,
        profile: toPublicProfile(account),
        seasonProgress,
      };
    });
  }
}
