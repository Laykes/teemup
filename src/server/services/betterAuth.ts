import crypto from 'node:crypto';
import type http from 'node:http';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { getMigrations } from 'better-auth/db/migration';
import { toNodeHandler } from 'better-auth/node';
import { username as usernamePlugin } from 'better-auth/plugins';
import pg from 'pg';
import {
  buildResetPasswordEmail,
  buildVerificationEmail,
  sendAuthEmail,
  type EmailSender,
} from './emailService.js';
import {
  resolveStorageConfig,
  type IStorageRepository,
  type SqliteDatabaseSync,
} from './storageRepository.js';

export const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,16}$/;
export type SocialProviderId = 'discord' | 'google';

export interface BetterAuthUserRecord {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  image?: string | null;
  username?: string | null;
  displayUsername?: string | null;
}

export interface BetterAuthSetupOptions {
  repo: IStorageRepository;
  baseURL?: string;
  secret?: string;
  trustedOrigins?: string[];
  trustedProxies?: boolean | string[];
  emailSender?: EmailSender;
  onUserCreated?: (user: BetterAuthUserRecord) => void | Promise<void>;
  onUserUpdated?: (user: BetterAuthUserRecord) => void | Promise<void>;
}

const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString('hex');
let warnedMissingSecret = false;

function mapUserRecord(raw: Record<string, unknown>): BetterAuthUserRecord {
  return {
    id: String(raw.id),
    email: String(raw.email ?? ''),
    name: String(raw.name ?? ''),
    emailVerified: Boolean(raw.emailVerified),
    image: typeof raw.image === 'string' ? raw.image : null,
    username: typeof raw.username === 'string' ? raw.username : null,
    displayUsername:
      typeof raw.displayUsername === 'string' ? raw.displayUsername : null,
  };
}

function parseOriginList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function buildSocialProviders(): {
  providers: Record<string, { clientId: string; clientSecret: string }>;
  enabled: SocialProviderId[];
} {
  const providers: Record<string, { clientId: string; clientSecret: string }> =
    {};
  const enabled: SocialProviderId[] = [];

  const discordId = (process.env.DISCORD_CLIENT_ID ?? '').trim();
  const discordSecret = (process.env.DISCORD_CLIENT_SECRET ?? '').trim();
  if (discordId && discordSecret) {
    providers.discord = {
      clientId: discordId,
      clientSecret: discordSecret,
    };
    enabled.push('discord');
  }

  const googleId = (process.env.GOOGLE_CLIENT_ID ?? '').trim();
  const googleSecret = (process.env.GOOGLE_CLIENT_SECRET ?? '').trim();
  if (googleId && googleSecret) {
    providers.google = {
      clientId: googleId,
      clientSecret: googleSecret,
    };
    enabled.push('google');
  }

  return { providers, enabled };
}

function resolveSecret(explicitSecret?: string): string {
  const secret = (explicitSecret ?? process.env.BETTER_AUTH_SECRET ?? '').trim();
  const isProd = process.env.NODE_ENV === 'production';

  if (secret.length >= 32) {
    return secret;
  }

  if (isProd) {
    throw new Error(
      'BETTER_AUTH_SECRET must be set to at least 32 characters in production.'
    );
  }

  if (!warnedMissingSecret && !process.env.VITEST) {
    warnedMissingSecret = true;
    console.warn(
      '[Auth] BETTER_AUTH_SECRET is not set (or < 32 chars); using an ephemeral dev secret for this process.'
    );
  }

  return EPHEMERAL_DEV_SECRET;
}

function createAuthDatabase(repo: IStorageRepository): {
  database:
    | ReturnType<typeof memoryAdapter>
    | SqliteDatabaseSync
    | pg.Pool;
  pgPool: pg.Pool | null;
  needsMigration: boolean;
  isPostgres: boolean;
} {
  const target = repo.getAuthDatabaseTarget();
  if (target.kind === 'sqlite') {
    return {
      database: target.db,
      pgPool: null,
      needsMigration: true,
      isPostgres: false,
    };
  }

  if (target.kind === 'postgres') {
    const resolved =
      target.postgresConfig ?? resolveStorageConfig(process.env).postgresConfig;

    if (resolved) {
      const pool = new pg.Pool({
        connectionString: resolved.connectionUrl,
        max: 5,
        idleTimeoutMillis: 20_000,
        connectionTimeoutMillis: 15_000,
        ssl: resolved.isSupabaseHost
          ? { rejectUnauthorized: false }
          : undefined,
      });
      return {
        database: pool,
        pgPool: pool,
        needsMigration: true,
        isPostgres: true,
      };
    }
  }

  return {
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
    }),
    pgPool: null,
    needsMigration: false,
    isPostgres: false,
  };
}

function createAuthInstance(options: BetterAuthSetupOptions) {
  const isProd = process.env.NODE_ENV === 'production';
  const emailSender = options.emailSender ?? sendAuthEmail;
  const { database, pgPool, needsMigration, isPostgres } = createAuthDatabase(
    options.repo
  );
  const { providers: socialProviders, enabled: enabledSocialProviders } =
    buildSocialProviders();

  const explicitBaseURL = (
    options.baseURL ??
    process.env.BETTER_AUTH_URL ??
    ''
  ).trim();

  const envOrigins = parseOriginList(process.env.ALLOWED_ORIGINS);
  const devWildcardOrigins = isProd
    ? []
    : ['http://localhost:*', 'http://127.0.0.1:*'];
  const trustedOrigins = Array.from(
    new Set([
      ...(explicitBaseURL ? [new URL(explicitBaseURL).origin] : []),
      ...envOrigins,
      ...(options.trustedOrigins ?? []),
      ...devWildcardOrigins,
    ])
  );

  const auth = betterAuth({
    appName: 'Trinity Arena',
    basePath: '/api/auth',
    baseURL: explicitBaseURL
      ? explicitBaseURL
      : {
          allowedHosts: ['localhost:*', '127.0.0.1:*'],
          protocol: isProd ? 'https' : 'auto',
          fallback: 'http://localhost:5173',
        },
    secret: resolveSecret(options.secret),
    trustedOrigins,
    database,
    plugins: [
      usernamePlugin({
        minUsernameLength: 3,
        maxUsernameLength: 16,
        usernameValidator: (value) => USERNAME_REGEX.test(value),
        usernameNormalization: (value) => value.toLowerCase(),
        displayUsername: true,
      }),
    ],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      requireEmailVerification: false,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        const display =
          (user as { displayUsername?: string | null; name?: string | null })
            .displayUsername ??
          user.name ??
          null;
        await emailSender(buildResetPasswordEmail(user.email, url, display));
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: false,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        const display =
          (user as { displayUsername?: string | null; name?: string | null })
            .displayUsername ??
          user.name ??
          null;
        await emailSender(buildVerificationEmail(user.email, url, display));
      },
    },
    socialProviders:
      Object.keys(socialProviders).length > 0 ? socialProviders : undefined,
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: ['discord', 'google'],
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 days
      updateAge: 60 * 60 * 24, // refresh daily
    },
    advanced: {
      useSecureCookies: isProd,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
      },
      trustedProxyHeaders: Boolean(options.trustedProxies),
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            await options.onUserCreated?.(
              mapUserRecord(user as unknown as Record<string, unknown>)
            );
          },
        },
        update: {
          after: async (user) => {
            await options.onUserUpdated?.(
              mapUserRecord(user as unknown as Record<string, unknown>)
            );
          },
        },
      },
    },
  });

  return {
    auth,
    pgPool,
    needsMigration,
    isPostgres,
    enabledSocialProviders,
  };
}

export type TrinityBetterAuth = ReturnType<typeof createAuthInstance>['auth'];

export class BetterAuthSetup {
  public readonly auth: TrinityBetterAuth;
  public readonly nodeHandler: (
    req: http.IncomingMessage,
    res: http.ServerResponse
  ) => Promise<void>;
  public readonly enabledSocialProviders: SocialProviderId[];

  private readonly pgPool: pg.Pool | null;
  private readonly needsMigration: boolean;
  private readonly isPostgres: boolean;
  private initPromise: Promise<void> | null = null;
  private closed = false;

  constructor(options: BetterAuthSetupOptions) {
    const created = createAuthInstance(options);
    this.auth = created.auth;
    this.pgPool = created.pgPool;
    this.needsMigration = created.needsMigration;
    this.isPostgres = created.isPostgres;
    this.enabledSocialProviders = created.enabledSocialProviders;
    this.nodeHandler = toNodeHandler(this.auth);
  }

  public async init(): Promise<void> {
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      if (this.needsMigration) {
        const migrations = await getMigrations(this.auth.options);
        await migrations.runMigrations();
      }

      if (this.isPostgres && this.pgPool) {
        await this.pgPool.query(`
          alter table public."user" enable row level security;
          alter table public."session" enable row level security;
          alter table public."account" enable row level security;
          alter table public."verification" enable row level security;
          revoke all on table
            public."user",
            public."session",
            public."account",
            public."verification"
          from anon, authenticated;
        `);
      }
    })();

    return this.initPromise;
  }

  public async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.pgPool) {
      await this.pgPool.end();
    }
  }
}

export { mapUserRecord as toBetterAuthUserRecord };
