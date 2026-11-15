import crypto from 'node:crypto';
import { SEASON_CONFIG } from '../../shared/cosmetics.js';
import type { AuthService } from './authService.js';
import { ServiceError } from './errors.js';
import type { ShopService } from './shopService.js';
import type {
  GuestProgress,
  IStorageRepository,
  PublicAccountProfile,
  SeasonProgress,
} from './storageRepository.js';
import { toPublicProfile } from './storageRepository.js';

export const GUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const GUEST_COOKIE_NAME = 'ta_guest';
export const HEX_64_REGEX = /^[a-fA-F0-9]{64}$/;

export type GuestTokenSource = 'cookie' | 'query' | 'header' | 'body';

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

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const list: Record<string, string> = {};
  if (!cookieHeader) return list;

  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx < 0) continue;
    const key = pair.substring(0, idx).trim();
    const val = pair.substring(idx + 1).trim();
    try {
      list[key] = decodeURIComponent(val);
    } catch {
      list[key] = val;
    }
  }
  return list;
}

export function buildGuestCookie(
  token: string,
  maxAgeSec = Math.floor(GUEST_TTL_MS / 1000)
): string {
  const isProd = process.env.NODE_ENV === 'production';
  const secure = isProd ? '; Secure' : '';
  return `${GUEST_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
}

export function clearGuestCookie(): string {
  const isProd = process.env.NODE_ENV === 'production';
  const secure = isProd ? '; Secure' : '';
  return `${GUEST_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

/** Resolves the first non-empty guest token across HTTP/WS inputs in precedence order. */
export function extractGuestToken(
  sources: {
    cookieHeader?: string;
    headerToken?: string | string[];
    queryToken?: string | null;
    bodyToken?: unknown;
  },
  order: readonly GuestTokenSource[]
): { token: string; fromCookie: boolean } {
  const cookies = parseCookies(sources.cookieHeader);
  const rawHeader = Array.isArray(sources.headerToken)
    ? sources.headerToken[0]
    : sources.headerToken;

  const values: Record<GuestTokenSource, string> = {
    cookie: (cookies[GUEST_COOKIE_NAME] ?? '').trim(),
    header: typeof rawHeader === 'string' ? rawHeader.trim() : '',
    query: (sources.queryToken ?? '').trim(),
    body: sources.bodyToken != null ? String(sources.bodyToken).trim() : '',
  };

  for (const source of order) {
    const token = values[source];
    if (token) {
      return { token, fromCookie: source === 'cookie' };
    }
  }

  return { token: '', fromCookie: false };
}

/** Manages server-side guest progress persistence, expiration, and account claiming. */
export class GuestProgressService {
  constructor(private readonly repo: IStorageRepository) {}

  public ensureGuestToken(
    rawGuestToken?: string,
    nowMs = Date.now()
  ): { guestToken: string; guestTokenHash: string; progress: GuestProgress } {
    if (rawGuestToken && HEX_64_REGEX.test(rawGuestToken)) {
      const hash = hashGuestToken(rawGuestToken);
      const existing = this.repo.getGuestProgress(hash);
      if (existing) {
        if (isGuestExpired(existing, nowMs)) {
          existing.bossTokens = 0;
          existing.seasonXp = 0;
        }
        existing.lastSeenAt = nowMs;
        this.repo.upsertGuestProgress(existing);
        return {
          guestToken: rawGuestToken,
          guestTokenHash: hash,
          progress: existing,
        };
      }

      const fresh: GuestProgress = {
        guestTokenHash: hash,
        bossTokens: 0,
        seasonXp: 0,
        lastSeenAt: nowMs,
        claimedByUserId: null,
      };
      this.repo.upsertGuestProgress(fresh);
      return {
        guestToken: rawGuestToken,
        guestTokenHash: hash,
        progress: fresh,
      };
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
    this.repo.upsertGuestProgress(progress);
    return { guestToken: token, guestTokenHash: tokenHash, progress };
  }

  public async refreshGuestIfValid(rawGuestToken: string): Promise<void> {
    if (rawGuestToken && HEX_64_REGEX.test(rawGuestToken)) {
      await this.repo.refreshGuest(hashGuestToken(rawGuestToken));
    }
  }

  public getGuestStatus(
    rawGuestToken: string,
    nowMs = Date.now()
  ): { bossTokens: number; seasonXp: number; claimed: boolean } | null {
    if (!HEX_64_REGEX.test(rawGuestToken)) {
      return null;
    }
    const hash = hashGuestToken(rawGuestToken);
    const existing = this.repo.getGuestProgress(hash);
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

  public async claimGuestProgressAsync(
    userId: string,
    rawGuestToken: string,
    seasonId = SEASON_CONFIG.id,
    nowMs = Date.now()
  ): Promise<{
    bossTokens: number;
    seasonXp: number;
    profile: PublicAccountProfile;
    seasonProgress: SeasonProgress;
  }> {
    await this.repo.refreshAccountById(userId, seasonId);
    await this.refreshGuestIfValid(rawGuestToken);

    const result = this.claimGuestProgress(userId, rawGuestToken, seasonId, nowMs);
    await this.repo.flush();
    return result;
  }

  public claimGuestProgress(
    userId: string,
    rawGuestToken: string,
    seasonId = SEASON_CONFIG.id,
    nowMs = Date.now()
  ): {
    bossTokens: number;
    seasonXp: number;
    profile: PublicAccountProfile;
    seasonProgress: SeasonProgress;
  } {
    return this.repo.transaction(() => {
      const res = this.claimGuestProgressInternal(
        userId,
        rawGuestToken,
        seasonId,
        nowMs
      );
      const account = this.repo.getAccountById(userId)!;
      const seasonProgress = this.repo.getSeasonProgress(userId, seasonId);
      return {
        bossTokens: res.bossTokens,
        seasonXp: res.seasonXp,
        profile: toPublicProfile(account),
        seasonProgress,
      };
    });
  }

  private claimGuestProgressInternal(
    userId: string,
    rawGuestToken: string,
    seasonId: string,
    nowMs: number
  ): { bossTokens: number; seasonXp: number } {
    if (!HEX_64_REGEX.test(rawGuestToken)) {
      throw new ServiceError('GUEST_NOT_FOUND', 'Invalid guest token.', 404);
    }

    const guestHash = hashGuestToken(rawGuestToken);
    const guest = this.repo.getGuestProgress(guestHash);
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

    const account = this.repo.getAccountById(userId);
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
    this.repo.updateAccount(account);

    const seasonProgress = this.repo.getSeasonProgress(userId, seasonId);
    seasonProgress.seasonXp += transferredXp;
    this.repo.saveSeasonProgress(seasonProgress);

    guest.claimedByUserId = userId;
    guest.bossTokens = 0;
    guest.seasonXp = 0;
    guest.lastSeenAt = nowMs;
    this.repo.upsertGuestProgress(guest);

    return {
      bossTokens: transferredTokens,
      seasonXp: transferredXp,
    };
  }
}

export interface JoinIdentityResult {
  userId?: string;
  guestTokenOut?: string;
  guestTokenHash?: string;
  equippedSkin: string;
  equippedTrail: string;
  activeRunBoosts: string[];
}

export interface JoinIdentityDeps {
  authService: Pick<AuthService, 'getSessionFromCookieHeader'>;
  guestProgressService: GuestProgressService;
  shopService: Pick<ShopService, 'getPlayerCosmetics' | 'consumeActiveBoostsForRun'>;
}

/**
 * Resolves a joining socket's player identity (authenticated profile + cosmetics +
 * consumed boosts, or guest token + default loadout) without leaking boosts if
 * the socket closes during async session verification.
 */
export async function resolveJoinIdentity(
  deps: JoinIdentityDeps,
  params: {
    cookieHeader?: string;
    guestToken?: string;
    isAborted?: () => boolean;
  }
): Promise<JoinIdentityResult | null> {
  const resolvedSession = params.cookieHeader
    ? await deps.authService.getSessionFromCookieHeader(params.cookieHeader)
    : null;

  if (params.isAborted?.()) {
    return null;
  }

  if (resolvedSession) {
    const userId = resolvedSession.profile.id;
    const cosmetics = deps.shopService.getPlayerCosmetics(userId);
    const activeRunBoosts = deps.shopService.consumeActiveBoostsForRun(userId);
    return {
      userId,
      equippedSkin: cosmetics?.equippedSkin ?? 'default',
      equippedTrail: cosmetics?.equippedTrail ?? 'none',
      activeRunBoosts,
    };
  }

  const { token } = extractGuestToken(
    { cookieHeader: params.cookieHeader, bodyToken: params.guestToken },
    ['cookie', 'body']
  );
  const guest = deps.guestProgressService.ensureGuestToken(token || undefined);
  return {
    guestTokenOut: guest.guestToken,
    guestTokenHash: guest.guestTokenHash,
    equippedSkin: 'default',
    equippedTrail: 'none',
    activeRunBoosts: [],
  };
}
