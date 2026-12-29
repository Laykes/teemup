import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import pg from 'pg';
import {
  defaultSeasonProgress,
  mapAccountRow,
  mapGuestRow,
  mapSeasonRow,
  normalizeGuestCutoff,
} from './mappers.js';
import type {
  AccountProfile,
  AuthDatabaseTarget,
  BatchRewardParams,
  GuestProgress,
  IStorageRepository,
  IStorageTransaction,
  ResolvedPostgresUrlConfig,
  SeasonProgress,
} from './types.js';

type Queryable = Pick<pg.PoolClient, 'query'>;

function parsePostgresUrlDetails(
  rawUrl: string,
  password: string
): {
  connectionUrl: string;
  isTransactionPooler: boolean;
  isSupabaseHost: boolean;
} {
  let urlStr = rawUrl.trim();
  if (!urlStr) {
    throw new Error(
      'Postgres connection URL missing. Set DATABASE_URL or DIRECT_URL.'
    );
  }

  if (password) {
    const encodedPw = encodeURIComponent(password);
    urlStr = urlStr
      .replace('[YOUR-PASSWORD]', encodedPw)
      .replace('[password]', encodedPw);
  }

  if (urlStr.includes('[YOUR-PASSWORD]') || urlStr.includes('[password]')) {
    throw new Error(
      'Postgres connection URL still contains a password placeholder ([YOUR-PASSWORD]). Set SUPABASE_PASSWORD or embed the password in DATABASE_URL.'
    );
  }

  let isTransactionPooler = false;
  let isSupabaseHost = false;

  try {
    const parsed = new URL(urlStr);
    isSupabaseHost =
      parsed.hostname.endsWith('.supabase.co') ||
      parsed.hostname.endsWith('.supabase.com');

    if (
      parsed.port === '6543' ||
      parsed.searchParams.get('pgbouncer') === 'true'
    ) {
      isTransactionPooler = true;
    }

    // Strip Prisma-specific ?pgbouncer=true parameter so Postgres does not reject it as a startup parameter
    if (parsed.searchParams.has('pgbouncer')) {
      parsed.searchParams.delete('pgbouncer');
      urlStr = parsed.toString();
    }
  } catch {
    isTransactionPooler =
      urlStr.includes(':6543') || urlStr.includes('pgbouncer=true');
    isSupabaseHost =
      urlStr.includes('.supabase.co') || urlStr.includes('.supabase.com');
    urlStr = urlStr
      .replace(/([?&])pgbouncer=true(&|$)/, (_m, sep, tail) =>
        tail === '&' ? sep : ''
      )
      .replace(/[?&]$/, '');
  }

  return {
    connectionUrl: urlStr,
    isTransactionPooler,
    isSupabaseHost,
  };
}

export function resolvePostgresConnectionConfig(
  rawUrl?: string,
  rawPassword?: string,
  rawDirectUrl?: string,
  env: NodeJS.ProcessEnv = process.env
): ResolvedPostgresUrlConfig {
  const password = (rawPassword ?? env.SUPABASE_PASSWORD ?? '').trim();
  const runtimeRaw = (
    rawUrl ??
    env.DATABASE_URL ??
    env.DIRECT_URL ??
    ''
  ).trim();

  const runtime = parsePostgresUrlDetails(runtimeRaw, password);

  const directRaw = (rawDirectUrl ?? env.DIRECT_URL ?? '').trim();
  let directUrl = runtime.connectionUrl;
  if (directRaw) {
    const hasDirectPlaceholder =
      directRaw.includes('[YOUR-PASSWORD]') || directRaw.includes('[password]');
    if (!hasDirectPlaceholder || password) {
      directUrl = parsePostgresUrlDetails(directRaw, password).connectionUrl;
    }
  }

  return {
    connectionUrl: runtime.connectionUrl,
    directUrl,
    isTransactionPooler: runtime.isTransactionPooler,
    isSupabaseHost: runtime.isSupabaseHost,
  };
}

export function resolvePgSslConfig(
  urlStr: string,
  isSupabaseHost: boolean,
  env: NodeJS.ProcessEnv = process.env
): pg.PoolConfig['ssl'] {
  let urlSslMode: string | null = null;
  try {
    urlSslMode = new URL(urlStr).searchParams.get('sslmode')?.toLowerCase() ?? null;
  } catch {
    const match = urlStr.match(/[?&]sslmode=([^&]+)/i);
    urlSslMode = match ? match[1].toLowerCase() : null;
  }

  if (urlSslMode === 'disable') {
    return false;
  }

  const rawReject = (env.DATABASE_SSL_REJECT_UNAUTHORIZED ?? '')
    .trim()
    .toLowerCase();
  const rejectUnauthorized = rawReject !== 'false';

  const rawCa = (env.DATABASE_SSL_CA ?? '').trim();
  let ca: string | undefined;
  if (rawCa) {
    ca = rawCa.includes('-----BEGIN')
      ? rawCa.replace(/\\n/g, '\n')
      : fs.readFileSync(rawCa, 'utf-8');
  }

  if (ca || !rejectUnauthorized) {
    return {
      rejectUnauthorized,
      ...(ca ? { ca } : {}),
    };
  }

  if (isSupabaseHost || (urlSslMode !== null && urlSslMode !== 'disable')) {
    return { rejectUnauthorized: true };
  }

  return undefined;
}

export function buildPgPoolConfig(
  urlStr: string,
  isSupabaseHost: boolean,
  options: {
    max?: number;
    idleTimeoutMs?: number;
    connectTimeoutMs?: number;
    queryTimeoutMs?: number;
    env?: NodeJS.ProcessEnv;
  } = {}
): pg.PoolConfig {
  return {
    connectionString: urlStr,
    max: options.max ?? 10,
    idleTimeoutMillis: options.idleTimeoutMs ?? 20_000,
    connectionTimeoutMillis: options.connectTimeoutMs ?? 15_000,
    query_timeout: options.queryTimeoutMs ?? 30_000,
    ssl: resolvePgSslConfig(urlStr, isSupabaseHost, options.env),
  };
}

export function shouldRunRuntimeMigrations(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const skip = (env.SKIP_DB_MIGRATIONS ?? '').trim().toLowerCase();
  if (skip === 'true' || skip === '1') {
    return false;
  }
  const auto = (env.DB_AUTO_MIGRATE ?? '').trim().toLowerCase();
  if (auto === 'false' || auto === '0') {
    return false;
  }
  return true;
}

const POSTGRES_SCHEMA_DDL = `
  create table if not exists public.accounts (
    id text primary key,
    username text not null,
    username_lower text not null unique,
    boss_tokens integer not null default 0 check (boss_tokens >= 0),
    premium_gems integer not null default 0 check (premium_gems >= 0),
    total_boss_kills integer not null default 0 check (total_boss_kills >= 0),
    owned_cosmetics jsonb not null default '["default","none"]'::jsonb,
    equipped_skin text not null default 'default',
    equipped_trail text not null default 'none',
    active_boosts jsonb not null default '[]'::jsonb,
    global_xp bigint not null default 0 check (global_xp >= 0),
    talent_ranks jsonb not null default '{}'::jsonb
  );

  alter table public.accounts
    add column if not exists global_xp bigint not null default 0;

  do $$
  begin
    if not exists (
      select 1 from pg_constraint
      where conname = 'accounts_global_xp_non_negative'
        and conrelid = 'public.accounts'::regclass
    ) then
      alter table public.accounts
        add constraint accounts_global_xp_non_negative check (global_xp >= 0);
    end if;
  end $$;

  alter table public.accounts
    add column if not exists talent_ranks jsonb not null default '{}'::jsonb;

  create table if not exists public.season_progress (
    user_id text not null references public.accounts(id) on delete cascade,
    season_id text not null,
    season_xp integer not null default 0 check (season_xp >= 0),
    has_premium_pass boolean not null default false,
    claimed_pass_tiers jsonb not null default '[]'::jsonb,
    primary key (user_id, season_id)
  );

  create table if not exists public.guest_progress (
    guest_token_hash text primary key,
    boss_tokens integer not null default 0 check (boss_tokens >= 0),
    season_xp integer not null default 0 check (season_xp >= 0),
    last_seen_at bigint not null,
    claimed_by_user_id text default null references public.accounts(id) on delete set null
  );

  create index if not exists guest_progress_last_seen_at_idx
    on public.guest_progress (last_seen_at);

  create index if not exists guest_progress_claimed_by_user_id_idx
    on public.guest_progress (claimed_by_user_id)
    where claimed_by_user_id is not null;

  create table if not exists public.payment_events (
    event_id text primary key,
    user_id text not null references public.accounts(id) on delete cascade,
    gems_added integer not null check (gems_added > 0),
    created_at bigint not null
  );

  create index if not exists payment_events_user_id_idx
    on public.payment_events (user_id);

  create table if not exists public.processed_reward_batches (
    batch_id text primary key,
    season_id text not null,
    created_at bigint not null
  );

  create index if not exists processed_reward_batches_created_at_idx
    on public.processed_reward_batches (created_at);

  alter table public.accounts enable row level security;
  alter table public.season_progress enable row level security;
  alter table public.guest_progress enable row level security;
  alter table public.payment_events enable row level security;
  alter table public.processed_reward_batches enable row level security;
`;

class PostgresTransaction implements IStorageTransaction {
  constructor(
    private readonly db: Queryable,
    private readonly lockReads: boolean
  ) {}

  public async createAccount(profile: AccountProfile): Promise<AccountProfile> {
    const res = await this.db.query(
      `
        insert into public.accounts (
          id, username, username_lower,
          boss_tokens, premium_gems, total_boss_kills,
          owned_cosmetics, equipped_skin, equipped_trail, active_boosts,
          global_xp, talent_ranks
        ) values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10::jsonb, $11, $12::jsonb)
        returning *
      `,
      [
        profile.id,
        profile.username,
        profile.username.toLowerCase(),
        profile.bossTokens,
        profile.premiumGems,
        profile.totalBossKills,
        JSON.stringify(profile.ownedCosmetics),
        profile.equippedSkin,
        profile.equippedTrail,
        JSON.stringify(profile.activeBoosts),
        profile.globalXp ?? 0,
        JSON.stringify(profile.talentRanks ?? {}),
      ]
    );
    return mapAccountRow(res.rows[0]);
  }

  public async getAccountById(id: string): Promise<AccountProfile | null> {
    const lockClause = this.lockReads ? ' for update' : '';
    const res = await this.db.query(
      `select * from public.accounts where id = $1 limit 1${lockClause}`,
      [id]
    );
    return res.rows.length > 0 ? mapAccountRow(res.rows[0]) : null;
  }

  public async getAccountByUsername(
    username: string
  ): Promise<AccountProfile | null> {
    const lockClause = this.lockReads ? ' for update' : '';
    const res = await this.db.query(
      `select * from public.accounts where username_lower = $1 limit 1${lockClause}`,
      [username.toLowerCase()]
    );
    return res.rows.length > 0 ? mapAccountRow(res.rows[0]) : null;
  }

  public async updateAccount(profile: AccountProfile): Promise<void> {
    const res = await this.db.query(
      `
        update public.accounts set
          username = $2,
          username_lower = $3,
          boss_tokens = $4,
          premium_gems = $5,
          total_boss_kills = $6,
          owned_cosmetics = $7::jsonb,
          equipped_skin = $8,
          equipped_trail = $9,
          active_boosts = $10::jsonb,
          global_xp = $11,
          talent_ranks = $12::jsonb
        where id = $1
      `,
      [
        profile.id,
        profile.username,
        profile.username.toLowerCase(),
        profile.bossTokens,
        profile.premiumGems,
        profile.totalBossKills,
        JSON.stringify(profile.ownedCosmetics),
        profile.equippedSkin,
        profile.equippedTrail,
        JSON.stringify(profile.activeBoosts),
        profile.globalXp ?? 0,
        JSON.stringify(profile.talentRanks ?? {}),
      ]
    );
    if ((res.rowCount ?? 0) === 0) {
      throw new Error(`Account ${profile.id} not found.`);
    }
  }

  public async getSeasonProgress(
    userId: string,
    seasonId: string
  ): Promise<SeasonProgress> {
    const lockClause = this.lockReads ? ' for update' : '';
    const res = await this.db.query(
      `select * from public.season_progress where user_id = $1 and season_id = $2 limit 1${lockClause}`,
      [userId, seasonId]
    );
    return res.rows.length > 0
      ? mapSeasonRow(res.rows[0])
      : defaultSeasonProgress(userId, seasonId);
  }

  public async saveSeasonProgress(progress: SeasonProgress): Promise<void> {
    await this.db.query(
      `
        insert into public.season_progress (
          user_id, season_id, season_xp, has_premium_pass, claimed_pass_tiers
        ) values ($1, $2, $3, $4, $5::jsonb)
        on conflict (user_id, season_id) do update set
          season_xp = excluded.season_xp,
          has_premium_pass = excluded.has_premium_pass,
          claimed_pass_tiers = excluded.claimed_pass_tiers
      `,
      [
        progress.userId,
        progress.seasonId,
        progress.seasonXp,
        progress.hasPremiumPass,
        JSON.stringify(progress.claimedPassTiers),
      ]
    );
  }

  public async getGuestProgress(
    guestTokenHash: string
  ): Promise<GuestProgress | null> {
    const lockClause = this.lockReads ? ' for update' : '';
    const res = await this.db.query(
      `select * from public.guest_progress where guest_token_hash = $1 limit 1${lockClause}`,
      [guestTokenHash]
    );
    return res.rows.length > 0 ? mapGuestRow(res.rows[0]) : null;
  }

  public async upsertGuestProgress(progress: GuestProgress): Promise<void> {
    await this.db.query(
      `
        insert into public.guest_progress (
          guest_token_hash, boss_tokens, season_xp, last_seen_at, claimed_by_user_id
        ) values ($1, $2, $3, $4, $5)
        on conflict (guest_token_hash) do update set
          boss_tokens = excluded.boss_tokens,
          season_xp = excluded.season_xp,
          last_seen_at = excluded.last_seen_at,
          claimed_by_user_id = excluded.claimed_by_user_id
      `,
      [
        progress.guestTokenHash,
        progress.bossTokens,
        progress.seasonXp,
        progress.lastSeenAt,
        progress.claimedByUserId,
      ]
    );
  }

  public async deleteExpiredGuests(olderThanMs: number): Promise<number> {
    const cutoff = normalizeGuestCutoff(olderThanMs);
    const res = await this.db.query(
      'delete from public.guest_progress where last_seen_at < $1',
      [cutoff]
    );
    return res.rowCount ?? 0;
  }

  public async hasProcessedPaymentEvent(eventId: string): Promise<boolean> {
    const res = await this.db.query(
      'select 1 from public.payment_events where event_id = $1 limit 1',
      [eventId]
    );
    return res.rows.length > 0;
  }

  public async recordProcessedPaymentEvent(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number
  ): Promise<boolean> {
    const res = await this.db.query(
      `
        insert into public.payment_events (event_id, user_id, gems_added, created_at)
        values ($1, $2, $3, $4)
        on conflict (event_id) do nothing
        returning event_id
      `,
      [eventId, userId, gemsAdded, createdAt]
    );
    return (res.rowCount ?? res.rows.length) > 0;
  }

  public async grantBossKillRewardsBatch(
    params: BatchRewardParams
  ): Promise<boolean> {
    if (params.users.length === 0 && params.guests.length === 0) {
      return false;
    }

    if (params.batchId) {
      const batchRes = await this.db.query(
        `
          insert into public.processed_reward_batches (batch_id, season_id, created_at)
          values ($1, $2, $3)
          on conflict (batch_id) do nothing
          returning batch_id
        `,
        [params.batchId, params.seasonId, params.nowMs]
      );
      if ((batchRes.rowCount ?? batchRes.rows.length) === 0) {
        return false;
      }
    }

    if (params.users.length > 0) {
      // Canonical lock order by user_id to prevent deadlocks across concurrent batches
      const sortedUsers = [...params.users].sort((a, b) =>
        a.userId.localeCompare(b.userId)
      );
      const userIds = sortedUsers.map((u) => u.userId);
      const userTokens = sortedUsers.map((u) => u.bossTokens);
      const userXp = sortedUsers.map((u) => u.seasonXp);
      const userKills = sortedUsers.map((u) => u.bossKills);
      const userGlobalXp = sortedUsers.map((u) => u.globalXp ?? 0);

      await this.db.query(
        `
          with input_users as (
            select user_id, boss_tokens, season_xp, kills, global_xp
            from unnest(
              $1::text[],
              $2::int4[],
              $3::int4[],
              $4::int4[],
              $5::bigint[]
            ) as t(user_id, boss_tokens, season_xp, kills, global_xp)
          ),
          locked_accounts as (
            select a.id
            from public.accounts a
            join input_users u on u.user_id = a.id
            order by a.id
            for update
          ),
          updated_accounts as (
            update public.accounts a
            set boss_tokens = a.boss_tokens + u.boss_tokens,
                total_boss_kills = a.total_boss_kills + u.kills,
                global_xp = a.global_xp + u.global_xp
            from input_users u
            join locked_accounts la on la.id = u.user_id
            where a.id = u.user_id
            returning a.id, u.season_xp
          )
          insert into public.season_progress (
            user_id, season_id, season_xp, has_premium_pass, claimed_pass_tiers
          )
          select ua.id, $6, ua.season_xp, false, '[]'::jsonb
          from updated_accounts ua
          where ua.season_xp > 0
          on conflict (user_id, season_id) do update set
            season_xp = public.season_progress.season_xp + excluded.season_xp
        `,
        [userIds, userTokens, userXp, userKills, userGlobalXp, params.seasonId]
      );
    }

    if (params.guests.length > 0) {
      const sortedGuests = [...params.guests].sort((a, b) =>
        a.guestTokenHash.localeCompare(b.guestTokenHash)
      );
      const guestHashes = sortedGuests.map((g) => g.guestTokenHash);
      const guestTokens = sortedGuests.map((g) => g.bossTokens);
      const guestXp = sortedGuests.map((g) => g.seasonXp);

      await this.db.query(
        `
          insert into public.guest_progress (
            guest_token_hash, boss_tokens, season_xp, last_seen_at, claimed_by_user_id
          )
          select g.guest_token_hash, g.boss_tokens, g.season_xp, $4::bigint, null
          from unnest(
            $1::text[],
            $2::int4[],
            $3::int4[]
          ) as g(guest_token_hash, boss_tokens, season_xp)
          order by g.guest_token_hash
          on conflict (guest_token_hash) do update set
            boss_tokens = case
              when public.guest_progress.claimed_by_user_id is null
              then public.guest_progress.boss_tokens + excluded.boss_tokens
              else public.guest_progress.boss_tokens
            end,
            season_xp = case
              when public.guest_progress.claimed_by_user_id is null
              then public.guest_progress.season_xp + excluded.season_xp
              else public.guest_progress.season_xp
            end,
            last_seen_at = case
              when public.guest_progress.claimed_by_user_id is null
              then greatest(public.guest_progress.last_seen_at, excluded.last_seen_at)
              else public.guest_progress.last_seen_at
            end
        `,
        [guestHashes, guestTokens, guestXp, params.nowMs]
      );
    }

    return true;
  }
}

export interface PostgresStorageRepositoryOptions {
  connectionUrl?: string;
  directUrl?: string;
  password?: string;
  pool?: pg.Pool;
  migrationPool?: pg.Pool;
  postgresConfig?: ResolvedPostgresUrlConfig;
  maxConnections?: number;
  idleTimeoutMs?: number;
  connectTimeoutMs?: number;
  queryTimeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

export class PostgresStorageRepository implements IStorageRepository {
  public readonly pool: pg.Pool;
  public readonly resolvedConfig?: ResolvedPostgresUrlConfig;
  private readonly ownsPool: boolean;
  private readonly injectedMigrationPool?: pg.Pool;
  private readonly env: NodeJS.ProcessEnv;
  private readonly directRunner: PostgresTransaction;
  private readonly txContext = new AsyncLocalStorage<boolean>();
  private initPromise: Promise<void> | null = null;
  private closed = false;

  constructor(options: PostgresStorageRepositoryOptions = {}) {
    this.env = options.env ?? process.env;
    this.injectedMigrationPool = options.migrationPool;

    if (options.pool) {
      this.pool = options.pool;
      this.ownsPool = false;
      this.resolvedConfig = options.postgresConfig;
    } else {
      const resolved =
        options.postgresConfig ??
        resolvePostgresConnectionConfig(
          options.connectionUrl,
          options.password,
          options.directUrl,
          this.env
        );
      this.resolvedConfig = resolved;
      this.pool = new pg.Pool(
        buildPgPoolConfig(resolved.connectionUrl, resolved.isSupabaseHost, {
          max: options.maxConnections ?? 10,
          idleTimeoutMs: options.idleTimeoutMs ?? 20_000,
          connectTimeoutMs: options.connectTimeoutMs ?? 15_000,
          queryTimeoutMs: options.queryTimeoutMs ?? 30_000,
          env: this.env,
        })
      );
      this.pool.on('error', (err) => {
        console.error(
          '[PostgresStorageRepository] Unexpected idle client error:',
          err
        );
      });
      this.ownsPool = true;
    }

    this.directRunner = new PostgresTransaction(this.pool, false);
  }

  public getAuthDatabaseTarget(): AuthDatabaseTarget {
    return {
      kind: 'postgres',
      pool: this.pool,
      postgresConfig: this.resolvedConfig,
    };
  }

  public async init(): Promise<void> {
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      if (!shouldRunRuntimeMigrations(this.env)) {
        return;
      }

      if (this.injectedMigrationPool) {
        await this.injectedMigrationPool.query(POSTGRES_SCHEMA_DDL);
        return;
      }

      if (
        this.resolvedConfig &&
        this.resolvedConfig.directUrl !== this.resolvedConfig.connectionUrl
      ) {
        const migrationPool = new pg.Pool(
          buildPgPoolConfig(
            this.resolvedConfig.directUrl,
            this.resolvedConfig.isSupabaseHost,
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
          console.error(
            '[PostgresStorageRepository] Migration pool error:',
            err
          );
        });
        try {
          await migrationPool.query(POSTGRES_SCHEMA_DDL);
        } finally {
          await migrationPool.end();
        }
        return;
      }

      await this.pool.query(POSTGRES_SCHEMA_DDL);
    })().catch((err) => {
      this.initPromise = null;
      throw err;
    });

    return this.initPromise;
  }

  public async flush(): Promise<void> {}

  private assertNotInActiveTx(methodName: string): void {
    if (this.txContext.getStore()) {
      throw new Error(
        `PostgresStorageRepository.${methodName}() called directly inside an active transaction; use the tx parameter instead.`
      );
    }
  }

  public async transaction<T>(
    fn: (tx: IStorageTransaction) => Promise<T>
  ): Promise<T> {
    this.assertNotInActiveTx('transaction');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const tx = new PostgresTransaction(client, true);
      const result = await this.txContext.run(true, () => fn(tx));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        console.error(
          '[PostgresStorageRepository] ROLLBACK failed:',
          rollbackErr
        );
      }
      throw err;
    } finally {
      client.release();
    }
  }

  public async createAccount(profile: AccountProfile): Promise<AccountProfile> {
    this.assertNotInActiveTx('createAccount');
    return this.directRunner.createAccount(profile);
  }

  public async getAccountById(id: string): Promise<AccountProfile | null> {
    this.assertNotInActiveTx('getAccountById');
    return this.directRunner.getAccountById(id);
  }

  public async getAccountByUsername(
    username: string
  ): Promise<AccountProfile | null> {
    this.assertNotInActiveTx('getAccountByUsername');
    return this.directRunner.getAccountByUsername(username);
  }

  public async updateAccount(profile: AccountProfile): Promise<void> {
    this.assertNotInActiveTx('updateAccount');
    return this.directRunner.updateAccount(profile);
  }

  public async getSeasonProgress(
    userId: string,
    seasonId: string
  ): Promise<SeasonProgress> {
    this.assertNotInActiveTx('getSeasonProgress');
    return this.directRunner.getSeasonProgress(userId, seasonId);
  }

  public async saveSeasonProgress(progress: SeasonProgress): Promise<void> {
    this.assertNotInActiveTx('saveSeasonProgress');
    return this.directRunner.saveSeasonProgress(progress);
  }

  public async getGuestProgress(
    guestTokenHash: string
  ): Promise<GuestProgress | null> {
    this.assertNotInActiveTx('getGuestProgress');
    return this.directRunner.getGuestProgress(guestTokenHash);
  }

  public async upsertGuestProgress(progress: GuestProgress): Promise<void> {
    this.assertNotInActiveTx('upsertGuestProgress');
    return this.directRunner.upsertGuestProgress(progress);
  }

  public async deleteExpiredGuests(olderThanMs: number): Promise<number> {
    this.assertNotInActiveTx('deleteExpiredGuests');
    return this.directRunner.deleteExpiredGuests(olderThanMs);
  }

  public async hasProcessedPaymentEvent(eventId: string): Promise<boolean> {
    this.assertNotInActiveTx('hasProcessedPaymentEvent');
    return this.directRunner.hasProcessedPaymentEvent(eventId);
  }

  public async recordProcessedPaymentEvent(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number
  ): Promise<boolean> {
    this.assertNotInActiveTx('recordProcessedPaymentEvent');
    return this.directRunner.recordProcessedPaymentEvent(
      eventId,
      userId,
      gemsAdded,
      createdAt
    );
  }

  public async grantBossKillRewardsBatch(
    params: BatchRewardParams
  ): Promise<boolean> {
    this.assertNotInActiveTx('grantBossKillRewardsBatch');
    return this.transaction((tx) => tx.grantBossKillRewardsBatch(params));
  }

  public async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.ownsPool) {
      await this.pool.end();
    }
  }
}
