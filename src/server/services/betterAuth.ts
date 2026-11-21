import crypto from 'node:crypto';
import type http from 'node:http';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { getMigrations } from 'better-auth/db/migration';
import { toNodeHandler } from 'better-auth/node';
import { username as usernamePlugin } from 'better-auth/plugins';
import pg from 'pg';
import { hasTrustedProxies } from '../http/clientIp.js';
import {
  buildResetPasswordEmail,
  buildVerificationEmail,
  sendAuthEmail,
  type EmailSender,
} from './emailService.js';
import {
  buildPgPoolConfig,
  resolveStorageConfig,
  shouldRunRuntimeMigrations,
  type IStorageRepository,
  type ResolvedPostgresUrlConfig,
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
  env?: NodeJS.ProcessEnv;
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

function buildSocialProviders(env: NodeJS.ProcessEnv): {
  providers: Record<string, { clientId: string; clientSecret: string }>;
  enabled: SocialProviderId[];
} {
  const providers: Record<string, { clientId: string; clientSecret: string }> =
    {};
  const enabled: SocialProviderId[] = [];

  const discordId = (env.DISCORD_CLIENT_ID ?? '').trim();
  const discordSecret = (env.DISCORD_CLIENT_SECRET ?? '').trim();
  if (discordId && discordSecret) {
    providers.discord = {
      clientId: discordId,
      clientSecret: discordSecret,
    };
    enabled.push('discord');
  }

  const googleId = (env.GOOGLE_CLIENT_ID ?? '').trim();
  const googleSecret = (env.GOOGLE_CLIENT_SECRET ?? '').trim();
  if (googleId && googleSecret) {
    providers.google = {
      clientId: googleId,
      clientSecret: googleSecret,
    };
    enabled.push('google');
  }

  return { providers, enabled };
}

const PLACEHOLDER_SECRET_REGEX = /^change_me/i;

function resolveSecret(
  env: NodeJS.ProcessEnv,
  explicitSecret?: string
): string {
  const secret = (explicitSecret ?? env.BETTER_AUTH_SECRET ?? '').trim();
  const isProd = env.NODE_ENV === 'production';

  if (secret.length >= 32 && !PLACEHOLDER_SECRET_REGEX.test(secret)) {
    return secret;
  }

  if (isProd) {
    throw new Error(
      'BETTER_AUTH_SECRET must be set to at least 32 characters in production.'
    );
  }

  if (!warnedMissingSecret && !env.VITEST) {
    warnedMissingSecret = true;
    console.warn(
      '[Auth] BETTER_AUTH_SECRET is not set (or < 32 chars); using an ephemeral dev secret for this process.'
    );
  }

  return EPHEMERAL_DEV_SECRET;
}

function createAuthDatabase(
  repo: IStorageRepository,
  env: NodeJS.ProcessEnv
): {
  database:
    | ReturnType<typeof memoryAdapter>
    | SqliteDatabaseSync
    | pg.Pool;
  pgPool: pg.Pool | null;
  ownsPgPool: boolean;
  postgresConfig: ResolvedPostgresUrlConfig | null;
  needsMigration: boolean;
  isPostgres: boolean;
} {
  const target = repo.getAuthDatabaseTarget();

  if (target.kind === 'sqlite') {
    return {
      database: target.db,
      pgPool: null,
      ownsPgPool: false,
      postgresConfig: null,
      needsMigration: true,
      isPostgres: false,
    };
  }

  if (target.kind === 'postgres') {
    if (target.pool) {
      return {
        database: target.pool,
        pgPool: target.pool,
        ownsPgPool: false,
        postgresConfig: target.postgresConfig ?? null,
        needsMigration: true,
        isPostgres: true,
      };
    }

    const resolved =
      target.postgresConfig ??
      (env.VITEST ? null : resolveStorageConfig(env).postgresConfig);

    if (!resolved) {
      throw new Error(
        'Better Auth requires a configured Postgres pool or DATABASE_URL when storage uses Postgres. Refusing to fall back to memoryAdapter.'
      );
    }

    const pool = new pg.Pool(
      buildPgPoolConfig(resolved.connectionUrl, resolved.isSupabaseHost, {
        max: 5,
        idleTimeoutMs: 20_000,
        connectTimeoutMs: 15_000,
        env,
      })
    );
    pool.on('error', (err) => {
      console.error('[BetterAuth] Unexpected idle Postgres client error:', err);
    });

    return {
      database: pool,
      pgPool: pool,
      ownsPgPool: true,
      postgresConfig: resolved,
      needsMigration: true,
      isPostgres: true,
    };
  }

  if (env.NODE_ENV === 'production') {
    throw new Error(
      'Better Auth cannot use memoryAdapter in production. Configure a persistent storage driver (postgres or sqlite).'
    );
  }

  return {
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
    }),
    pgPool: null,
    ownsPgPool: false,
    postgresConfig: null,
    needsMigration: false,
    isPostgres: false,
  };
}

function createAuthInstance(options: BetterAuthSetupOptions) {
  const env = options.env ?? process.env;
  const isProd = env.NODE_ENV === 'production';
  const emailSender = options.emailSender ?? sendAuthEmail;
  const {
    database,
    pgPool,
    ownsPgPool,
    postgresConfig,
    needsMigration,
    isPostgres,
  } = createAuthDatabase(options.repo, env);
  const { providers: socialProviders, enabled: enabledSocialProviders } =
    buildSocialProviders(env);

  const explicitBaseURL = (options.baseURL ?? env.BETTER_AUTH_URL ?? '').trim();

  const envOrigins = parseOriginList(env.ALLOWED_ORIGINS);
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
    secret: resolveSecret(env, options.secret),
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
      trustedProxyHeaders: hasTrustedProxies(options.trustedProxies, env),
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
    ownsPgPool,
    postgresConfig,
    needsMigration,
    isPostgres,
    env,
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
  private readonly ownsPgPool: boolean;
  private readonly postgresConfig: ResolvedPostgresUrlConfig | null;
  private readonly needsMigration: boolean;
  private readonly isPostgres: boolean;
  private readonly env: NodeJS.ProcessEnv;
  private initPromise: Promise<void> | null = null;
  private closed = false;

  constructor(options: BetterAuthSetupOptions) {
    const created = createAuthInstance(options);
    this.auth = created.auth;
    this.pgPool = created.pgPool;
    this.ownsPgPool = created.ownsPgPool;
    this.postgresConfig = created.postgresConfig;
    this.needsMigration = created.needsMigration;
    this.isPostgres = created.isPostgres;
    this.env = created.env;
    this.enabledSocialProviders = created.enabledSocialProviders;
    this.nodeHandler = toNodeHandler(this.auth);
  }

  public getDatabasePool(): pg.Pool | null {
    return this.pgPool;
  }

  public async init(): Promise<void> {
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      if (!this.needsMigration || !shouldRunRuntimeMigrations(this.env)) {
        return;
      }

      if (
        this.isPostgres &&
        this.postgresConfig &&
        this.postgresConfig.directUrl !== this.postgresConfig.connectionUrl
      ) {
        const migrationPool = new pg.Pool(
          buildPgPoolConfig(
            this.postgresConfig.directUrl,
            this.postgresConfig.isSupabaseHost,
            {
              max: 1,
              idleTimeoutMs: 5_000,
              connectTimeoutMs: 15_000,
              queryTimeoutMs: 60_000,
              env: this.env,
            }
          )
        );
        migrationPool.on('error', (err) => {
          console.error('[BetterAuth] Migration pool error:', err);
        });
        try {
          const migrations = await getMigrations({
            ...this.auth.options,
            database: migrationPool,
          });
          await migrations.runMigrations();
        } finally {
          await migrationPool.end();
        }
        return;
      }

      const migrations = await getMigrations(this.auth.options);
      await migrations.runMigrations();
    })().catch((err) => {
      this.initPromise = null;
      throw err;
    });

    return this.initPromise;
  }

  public async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.ownsPgPool && this.pgPool) {
      await this.pgPool.end();
    }
  }
}

export { mapUserRecord as toBetterAuthUserRecord };
