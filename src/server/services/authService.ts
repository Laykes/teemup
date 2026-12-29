import crypto from 'node:crypto';
import type http from 'node:http';
import { fromNodeHeaders } from 'better-auth/node';
import {
  BetterAuthSetup,
  toBetterAuthUserRecord,
  USERNAME_REGEX,
  type BetterAuthUserRecord,
  type SocialProviderId,
} from './betterAuth.js';
import type { EmailSender } from './emailService.js';
import type {
  AccountProfile,
  IStorageRepository,
  IStorageTransaction,
} from './storageRepository.js';

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface AuthServiceOptions {
  baseURL?: string;
  secret?: string;
  trustedOrigins?: string[];
  trustedProxies?: boolean | string[];
  emailSender?: EmailSender;
  env?: NodeJS.ProcessEnv;
}

export interface ResolvedAuthSession {
  profile: AccountProfile;
  authUser: BetterAuthUserRecord;
  sessionToken: string;
}

function sanitizeUsernameBase(raw: string): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (cleaned.length >= 3) {
    return cleaned.slice(0, 16).replace(/_+$/g, '') || 'player';
  }

  const padded = cleaned ? `${cleaned}_player` : 'player';
  return padded.slice(0, 16);
}

function toHeaders(headersInit: http.IncomingHttpHeaders | Headers): Headers {
  if (headersInit instanceof Headers) {
    return headersInit;
  }
  return fromNodeHeaders(headersInit);
}

/** Coordinates Better Auth lifecycle, session lookup, and game account provisioning. */
export class AuthService {
  private readonly betterAuthSetup: BetterAuthSetup;
  private readonly provisioningByUserId = new Map<
    string,
    Promise<AccountProfile>
  >();

  constructor(
    private readonly repo: IStorageRepository,
    options: AuthServiceOptions = {}
  ) {
    this.betterAuthSetup = new BetterAuthSetup({
      repo,
      baseURL: options.baseURL,
      secret: options.secret,
      trustedOrigins: options.trustedOrigins,
      trustedProxies: options.trustedProxies,
      emailSender: options.emailSender,
      env: options.env,
      onUserCreated: async (user) => {
        await this.ensureGameAccountForAuthUser(user);
      },
      onUserUpdated: async (user) => {
        await this.syncGameAccountFromAuthUser(user);
      },
    });
  }

  public async init(): Promise<void> {
    await this.betterAuthSetup.init();
  }

  public async close(): Promise<void> {
    await this.betterAuthSetup.close();
  }

  public getEnabledSocialProviders(): SocialProviderId[] {
    return [...this.betterAuthSetup.enabledSocialProviders];
  }

  private async isUsernameAvailable(
    candidate: string,
    allowUserId?: string,
    reader: IStorageTransaction = this.repo
  ): Promise<boolean> {
    const existing = await reader.getAccountByUsername(candidate);
    return !existing || existing.id === allowUserId;
  }

  private async pickUniqueGameUsername(
    preferred: string,
    allowUserId?: string,
    reader: IStorageTransaction = this.repo
  ): Promise<string> {
    const base = sanitizeUsernameBase(preferred);
    if (await this.isUsernameAvailable(base, allowUserId, reader)) {
      return base;
    }

    for (let i = 2; i <= 50; i++) {
      const suffix = `_${i}`;
      const candidate = `${base.slice(0, Math.max(3, 16 - suffix.length))}${suffix}`;
      if (await this.isUsernameAvailable(candidate, allowUserId, reader)) {
        return candidate;
      }
    }

    const randomSuffix = `_${crypto.randomBytes(2).toString('hex')}`;
    return `${base.slice(0, Math.max(3, 16 - randomSuffix.length))}${randomSuffix}`;
  }

  public async ensureGameAccountForAuthUser(
    authUser: BetterAuthUserRecord
  ): Promise<AccountProfile> {
    const inflight = this.provisioningByUserId.get(authUser.id);
    if (inflight) {
      return inflight;
    }

    const task = (async () => {
      const existing = await this.repo.getAccountById(authUser.id);
      if (existing) {
        return existing;
      }

      return this.repo.transaction(async (tx) => {
        const txExisting = await tx.getAccountById(authUser.id);
        if (txExisting) {
          return txExisting;
        }

        const preferred =
          authUser.displayUsername ||
          authUser.username ||
          authUser.name ||
          authUser.email.split('@')[0] ||
          'player';
        const uniqueUsername = await this.pickUniqueGameUsername(
          preferred,
          authUser.id,
          tx
        );

        const newAccount: AccountProfile = {
          id: authUser.id,
          username: uniqueUsername,
          bossTokens: 0,
          premiumGems: 0,
          totalBossKills: 0,
          ownedCosmetics: ['default', 'none'],
          equippedSkin: 'default',
          equippedTrail: 'none',
          activeBoosts: [],
          globalXp: 0,
          talentRanks: {},
        };

        return tx.createAccount(newAccount);
      });
    })().finally(() => {
      this.provisioningByUserId.delete(authUser.id);
    });

    this.provisioningByUserId.set(authUser.id, task);
    return task;
  }

  private async syncGameAccountFromAuthUser(
    authUser: BetterAuthUserRecord
  ): Promise<void> {
    const account = await this.ensureGameAccountForAuthUser(authUser);
    const desiredUsername = authUser.displayUsername || authUser.username;
    if (
      !desiredUsername ||
      !USERNAME_REGEX.test(desiredUsername) ||
      desiredUsername === account.username
    ) {
      return;
    }

    await this.repo.transaction(async (tx) => {
      const current = await tx.getAccountById(authUser.id);
      if (!current || current.username === desiredUsername) {
        return;
      }
      if (await this.isUsernameAvailable(desiredUsername, current.id, tx)) {
        current.username = desiredUsername;
        await tx.updateAccount(current);
      }
    });
  }

  public async handleHttpAuthRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    await this.betterAuthSetup.init();
    await this.betterAuthSetup.nodeHandler(req, res);
  }

  public async handleWebAuthRequest(request: Request): Promise<Response> {
    await this.betterAuthSetup.init();
    return this.betterAuthSetup.auth.handler(request);
  }

  public async getSessionFromHeaders(
    headersInit: http.IncomingHttpHeaders | Headers
  ): Promise<ResolvedAuthSession | null> {
    await this.betterAuthSetup.init();
    const headers = toHeaders(headersInit);
    const sessionRes = await this.betterAuthSetup.auth.api.getSession({
      headers,
    });
    if (!sessionRes?.user || !sessionRes?.session) {
      return null;
    }

    const authUser = toBetterAuthUserRecord(
      sessionRes.user as unknown as Record<string, unknown>
    );
    const profile = await this.ensureGameAccountForAuthUser(authUser);

    return {
      profile,
      authUser,
      sessionToken: sessionRes.session.token,
    };
  }

  public async getSessionFromCookieHeader(
    cookieHeader: string
  ): Promise<ResolvedAuthSession | null> {
    if (!cookieHeader.trim()) return null;
    return this.getSessionFromHeaders(new Headers({ cookie: cookieHeader }));
  }
}
