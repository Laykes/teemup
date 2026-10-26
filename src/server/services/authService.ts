import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { SEASON_CONFIG } from '../../shared/cosmetics.js';
import type {
  AccountProfile,
  GuestProgress,
  IStorageRepository,
  PublicAccountProfile,
  SeasonProgress,
} from './storageRepository.js';
import { toPublicProfile } from './storageRepository.js';

const scryptAsync = promisify(crypto.scrypt);

export const GUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export class ServiceError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: number = 400
  ) {
    super(message);
    this.name = 'ServiceError';
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt}:${derivedKey.toString('hex')}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<boolean> {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const keyBuffer = Buffer.from(keyHex, 'hex');
  const derivedKey = (await scryptAsync(password, salt, keyBuffer.length)) as Buffer;
  if (keyBuffer.length !== derivedKey.length) return false;
  return crypto.timingSafeEqual(keyBuffer, derivedKey);
}

const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,16}$/;
const HEX_64_REGEX = /^[a-fA-F0-9]{64}$/;

export class AuthService {
  constructor(private readonly repo: IStorageRepository) {}

  public hashToken(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
  }

  public generateToken(): string {
    return crypto.randomBytes(32).toString('hex');
  }

  public ensureGuestToken(
    rawGuestToken?: string,
    nowMs = Date.now()
  ): { guestToken: string; guestTokenHash: string; progress: GuestProgress } {
    if (rawGuestToken && HEX_64_REGEX.test(rawGuestToken)) {
      const hash = this.hashToken(rawGuestToken);
      const existing = this.repo.getGuestProgress(hash);
      if (existing) {
        if (nowMs - existing.lastSeenAt > GUEST_TTL_MS && !existing.claimedByUserId) {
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

    const token = this.generateToken();
    const tokenHash = this.hashToken(token);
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

  public getGuestStatus(
    rawGuestToken: string,
    nowMs = Date.now()
  ): { bossTokens: number; seasonXp: number; claimed: boolean } | null {
    if (!HEX_64_REGEX.test(rawGuestToken)) {
      return null;
    }
    const hash = this.hashToken(rawGuestToken);
    const existing = this.repo.getGuestProgress(hash);
    if (!existing) return null;

    if (nowMs - existing.lastSeenAt > GUEST_TTL_MS && !existing.claimedByUserId) {
      return { bossTokens: 0, seasonXp: 0, claimed: false };
    }

    return {
      bossTokens: existing.bossTokens,
      seasonXp: existing.seasonXp,
      claimed: Boolean(existing.claimedByUserId),
    };
  }

  public async register(params: {
    username: string;
    password: string;
    guestToken?: string;
    seasonId?: string;
    nowMs?: number;
  }): Promise<{
    profile: PublicAccountProfile;
    seasonProgress: SeasonProgress;
    sessionToken: string;
    claimedGuest: { bossTokens: number; seasonXp: number } | null;
  }> {
    const nowMs = params.nowMs ?? Date.now();
    const seasonId = params.seasonId ?? SEASON_CONFIG.id;

    if (!USERNAME_REGEX.test(params.username)) {
      throw new ServiceError(
        'INVALID_USERNAME',
        'Benutzername muss 3 bis 16 Zeichen lang sein (Buchstaben, Ziffern, Unterstrich).'
      );
    }
    if (typeof params.password !== 'string' || params.password.length < 8) {
      throw new ServiceError(
        'INVALID_PASSWORD',
        'Passwort muss mindestens 8 Zeichen lang sein.'
      );
    }

    const passwordHash = await hashPassword(params.password);

    return this.repo.transaction(() => {
      const existing = this.repo.getAccountByUsername(params.username);
      if (existing) {
        throw new ServiceError(
          'USERNAME_TAKEN',
          'Dieser Benutzername ist bereits vergeben.'
        );
      }

      const userId = `u_${crypto.randomUUID()}`;
      const newAccount: AccountProfile = {
        id: userId,
        username: params.username,
        passwordHash,
        bossTokens: 0,
        premiumGems: 0,
        totalBossKills: 0,
        ownedCosmetics: ['default', 'none'],
        equippedSkin: 'default',
        equippedTrail: 'none',
        activeBoosts: [],
      };

      this.repo.createAccount(newAccount);

      let claimedGuest: { bossTokens: number; seasonXp: number } | null = null;
      if (params.guestToken && HEX_64_REGEX.test(params.guestToken)) {
        try {
          const claimRes = this.claimGuestProgressInternal(
            userId,
            params.guestToken,
            seasonId,
            nowMs
          );
          if (claimRes.bossTokens > 0 || claimRes.seasonXp > 0) {
            claimedGuest = {
              bossTokens: claimRes.bossTokens,
              seasonXp: claimRes.seasonXp,
            };
          }
        } catch {
          // If guest token is invalid, expired or claimed, registration still succeeds
        }
      }

      const sessionToken = this.generateToken();
      const tokenHash = this.hashToken(sessionToken);
      this.repo.createSession({
        tokenHash,
        userId,
        expiresAt: nowMs + SESSION_TTL_MS,
      });

      const updatedAccount = this.repo.getAccountById(userId)!;
      const seasonProgress = this.repo.getSeasonProgress(userId, seasonId);

      return {
        profile: toPublicProfile(updatedAccount),
        seasonProgress,
        sessionToken,
        claimedGuest,
      };
    });
  }

  public async login(params: {
    username: string;
    password: string;
    guestToken?: string;
    seasonId?: string;
    nowMs?: number;
  }): Promise<{
    profile: PublicAccountProfile;
    seasonProgress: SeasonProgress;
    sessionToken: string;
    claimedGuest: { bossTokens: number; seasonXp: number } | null;
  }> {
    const nowMs = params.nowMs ?? Date.now();
    const seasonId = params.seasonId ?? SEASON_CONFIG.id;

    const account = this.repo.getAccountByUsername(params.username);
    if (!account) {
      throw new ServiceError(
        'INVALID_CREDENTIALS',
        'Ungültiger Benutzername oder Passwort.'
      );
    }

    const isValid = await verifyPassword(params.password, account.passwordHash);
    if (!isValid) {
      throw new ServiceError(
        'INVALID_CREDENTIALS',
        'Ungültiger Benutzername oder Passwort.'
      );
    }

    return this.repo.transaction(() => {
      let claimedGuest: { bossTokens: number; seasonXp: number } | null = null;
      if (params.guestToken && HEX_64_REGEX.test(params.guestToken)) {
        const guestHash = this.hashToken(params.guestToken);
        const guest = this.repo.getGuestProgress(guestHash);
        if (
          guest &&
          !guest.claimedByUserId &&
          nowMs - guest.lastSeenAt <= GUEST_TTL_MS &&
          (guest.bossTokens > 0 || guest.seasonXp > 0)
        ) {
          try {
            const claimRes = this.claimGuestProgressInternal(
              account.id,
              params.guestToken,
              seasonId,
              nowMs
            );
            claimedGuest = {
              bossTokens: claimRes.bossTokens,
              seasonXp: claimRes.seasonXp,
            };
          } catch {
            // Ignore claim errors during login
          }
        }
      }

      const sessionToken = this.generateToken();
      const tokenHash = this.hashToken(sessionToken);
      this.repo.createSession({
        tokenHash,
        userId: account.id,
        expiresAt: nowMs + SESSION_TTL_MS,
      });

      const updatedAccount = this.repo.getAccountById(account.id)!;
      const seasonProgress = this.repo.getSeasonProgress(account.id, seasonId);

      return {
        profile: toPublicProfile(updatedAccount),
        seasonProgress,
        sessionToken,
        claimedGuest,
      };
    });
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
      throw new ServiceError('GUEST_NOT_FOUND', 'Ungültiges Gast-Token.');
    }

    const guestHash = this.hashToken(rawGuestToken);
    const guest = this.repo.getGuestProgress(guestHash);
    if (!guest) {
      throw new ServiceError(
        'GUEST_NOT_FOUND',
        'Gast-Fortschritt wurde nicht gefunden.'
      );
    }

    if (guest.claimedByUserId) {
      throw new ServiceError(
        'GUEST_ALREADY_CLAIMED',
        'Gast-Fortschritt wurde bereits übernommen.'
      );
    }

    if (nowMs - guest.lastSeenAt > GUEST_TTL_MS) {
      throw new ServiceError(
        'GUEST_EXPIRED',
        'Gast-Fortschritt ist nach 7 Tagen Inaktivität abgelaufen.'
      );
    }

    const account = this.repo.getAccountById(userId);
    if (!account) {
      throw new ServiceError('ACCOUNT_NOT_FOUND', 'Benutzerkonto nicht gefunden.');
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

  public verifySession(
    rawSessionToken: string,
    nowMs = Date.now()
  ): AccountProfile | null {
    if (!rawSessionToken || !HEX_64_REGEX.test(rawSessionToken)) {
      return null;
    }
    const tokenHash = this.hashToken(rawSessionToken);
    const session = this.repo.getSession(tokenHash);
    if (!session || session.expiresAt <= nowMs) {
      if (session) {
        this.repo.deleteSession(tokenHash);
      }
      return null;
    }
    return this.repo.getAccountById(session.userId);
  }

  public logout(rawSessionToken: string): void {
    if (rawSessionToken && HEX_64_REGEX.test(rawSessionToken)) {
      const tokenHash = this.hashToken(rawSessionToken);
      this.repo.deleteSession(tokenHash);
    }
  }
}
