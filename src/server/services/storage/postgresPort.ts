import postgres from 'postgres';
import {
  mapAccountRow,
  mapGuestRow,
  mapPaymentRow,
  mapSeasonRow,
} from './mappers.js';
import type {
  AccountProfile,
  AuthDatabaseTarget,
  BatchRewardParams,
  GuestProgress,
  IPersistencePort,
  PersistenceSnapshot,
  ProcessedPaymentEvent,
  ResolvedPostgresUrlConfig,
  SeasonProgress,
} from './types.js';

export function resolvePostgresConnectionConfig(
  rawUrl?: string,
  rawPassword?: string
): ResolvedPostgresUrlConfig {
  const password = rawPassword ?? process.env.SUPABASE_PASSWORD ?? '';
  let urlStr = (
    rawUrl ??
    process.env.DATABASE_URL ??
    process.env.DIRECT_URL ??
    ''
  ).trim();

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

    // Strip Prisma-specific ?pgbouncer=true parameter so postgres.js does not send it as a startup parameter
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

export interface PostgresPortOptions {
  connectionUrl?: string;
  password?: string;
  sqlClient?: postgres.Sql;
  maxConnections?: number;
  idleTimeoutSec?: number;
  connectTimeoutSec?: number;
}

export class PostgresPort implements IPersistencePort {
  public readonly sql: postgres.Sql;
  private readonly resolvedConfig?: ResolvedPostgresUrlConfig;

  constructor(options: PostgresPortOptions = {}) {
    if (options.sqlClient) {
      this.sql = options.sqlClient;
    } else {
      const resolved = resolvePostgresConnectionConfig(
        options.connectionUrl,
        options.password
      );
      this.resolvedConfig = resolved;
      this.sql = postgres(resolved.connectionUrl, {
        max: options.maxConnections ?? 10,
        idle_timeout: options.idleTimeoutSec ?? 20,
        connect_timeout: options.connectTimeoutSec ?? 15,
        // Disable named prepared statements when using Supavisor/PgBouncer transaction pooling (port 6543)
        prepare: !resolved.isTransactionPooler,
        infer: true,
        ssl: resolved.isSupabaseHost ? 'require' : undefined,
        onnotice: false,
      });
    }
  }

  public getAuthDatabaseTarget(): AuthDatabaseTarget {
    return { kind: 'postgres', postgresConfig: this.resolvedConfig };
  }

  public async init(): Promise<void> {
    await this.sql.unsafe(`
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
        active_boosts jsonb not null default '[]'::jsonb
      );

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

      alter table public.accounts enable row level security;
      alter table public.season_progress enable row level security;
      alter table public.guest_progress enable row level security;
      alter table public.payment_events enable row level security;
    `);
  }

  public async loadAll(): Promise<PersistenceSnapshot> {
    // Avoid Promise.all: Postgres.js pipelines concurrent queries on a single connection,
    // which deadlocks/hangs when communicating with Supavisor / PgBouncer in transaction pooling mode.
    const accounts = await this.sql`select * from public.accounts`;
    const seasons = await this.sql`select * from public.season_progress`;
    const guests = await this.sql`select * from public.guest_progress`;
    const payments = await this.sql`select * from public.payment_events`;

    return {
      accounts: accounts.map(mapAccountRow),
      seasonProgress: seasons.map(mapSeasonRow),
      guestProgress: guests.map(mapGuestRow),
      paymentEvents: payments.map(mapPaymentRow),
    };
  }

  public async loadAccountById(userId: string): Promise<AccountProfile | null> {
    const rows =
      await this.sql`select * from public.accounts where id = ${userId} limit 1`;
    return rows.length > 0 ? mapAccountRow(rows[0]) : null;
  }

  public async loadAccountByUsername(
    username: string
  ): Promise<AccountProfile | null> {
    const lower = username.toLowerCase();
    const rows =
      await this.sql`select * from public.accounts where username_lower = ${lower} limit 1`;
    return rows.length > 0 ? mapAccountRow(rows[0]) : null;
  }

  public async loadSeasonProgress(
    userId: string,
    seasonId: string
  ): Promise<SeasonProgress | null> {
    const rows =
      await this.sql`select * from public.season_progress where user_id = ${userId} and season_id = ${seasonId} limit 1`;
    return rows.length > 0 ? mapSeasonRow(rows[0]) : null;
  }

  public async loadGuestProgress(
    guestTokenHash: string
  ): Promise<GuestProgress | null> {
    const rows =
      await this.sql`select * from public.guest_progress where guest_token_hash = ${guestTokenHash} limit 1`;
    return rows.length > 0 ? mapGuestRow(rows[0]) : null;
  }

  public async upsertAccount(profile: AccountProfile): Promise<void> {
    await this.sql`
      insert into public.accounts (
        id, username, username_lower,
        boss_tokens, premium_gems, total_boss_kills,
        owned_cosmetics, equipped_skin, equipped_trail, active_boosts
      ) values (
        ${profile.id},
        ${profile.username},
        ${profile.username.toLowerCase()},
        ${profile.bossTokens},
        ${profile.premiumGems},
        ${profile.totalBossKills},
        ${this.sql.json(profile.ownedCosmetics)},
        ${profile.equippedSkin},
        ${profile.equippedTrail},
        ${this.sql.json(profile.activeBoosts)}
      )
      on conflict (id) do update set
        username = excluded.username,
        username_lower = excluded.username_lower,
        boss_tokens = excluded.boss_tokens,
        premium_gems = excluded.premium_gems,
        total_boss_kills = excluded.total_boss_kills,
        owned_cosmetics = excluded.owned_cosmetics,
        equipped_skin = excluded.equipped_skin,
        equipped_trail = excluded.equipped_trail,
        active_boosts = excluded.active_boosts
    `;
  }

  public async saveSeasonProgress(progress: SeasonProgress): Promise<void> {
    await this.sql`
      insert into public.season_progress (
        user_id, season_id, season_xp, has_premium_pass, claimed_pass_tiers
      ) values (
        ${progress.userId},
        ${progress.seasonId},
        ${progress.seasonXp},
        ${progress.hasPremiumPass},
        ${this.sql.json(progress.claimedPassTiers)}
      )
      on conflict (user_id, season_id) do update set
        season_xp = excluded.season_xp,
        has_premium_pass = excluded.has_premium_pass,
        claimed_pass_tiers = excluded.claimed_pass_tiers
    `;
  }

  public async upsertGuestProgress(progress: GuestProgress): Promise<void> {
    await this.sql`
      insert into public.guest_progress (
        guest_token_hash, boss_tokens, season_xp, last_seen_at, claimed_by_user_id
      ) values (
        ${progress.guestTokenHash},
        ${progress.bossTokens},
        ${progress.seasonXp},
        ${progress.lastSeenAt},
        ${progress.claimedByUserId}
      )
      on conflict (guest_token_hash) do update set
        boss_tokens = excluded.boss_tokens,
        season_xp = excluded.season_xp,
        last_seen_at = excluded.last_seen_at,
        claimed_by_user_id = excluded.claimed_by_user_id
    `;
  }

  public async deleteExpiredGuests(cutoffMs: number): Promise<void> {
    await this.sql`
      delete from public.guest_progress where last_seen_at < ${cutoffMs}
    `;
  }

  public async recordPaymentEvent(
    event: ProcessedPaymentEvent
  ): Promise<void> {
    await this.sql`
      insert into public.payment_events (event_id, user_id, gems_added, created_at)
      values (${event.eventId}, ${event.userId}, ${event.gemsAdded}, ${event.createdAt})
      on conflict (event_id) do nothing
    `;
  }

  public async applyRewardBatch(params: BatchRewardParams): Promise<void> {
    if (params.users.length === 0 && params.guests.length === 0) return;

    await this.sql.begin(async (tx) => {
      if (params.users.length > 0) {
        const userIds = params.users.map((u) => u.userId);
        const userTokens = params.users.map((u) => u.bossTokens);
        const userXp = params.users.map((u) => u.seasonXp);
        const userKills = params.users.map((u) => u.bossKills);

        await tx`
          with input_users as (
            select *
            from unnest(
              ${userIds}::text[],
              ${userTokens}::int4[],
              ${userXp}::int4[],
              ${userKills}::int4[]
            ) as t(user_id, boss_tokens, season_xp, kills)
          ),
          updated_accounts as (
            update public.accounts a
            set boss_tokens = a.boss_tokens + u.boss_tokens,
                total_boss_kills = a.total_boss_kills + u.kills
            from input_users u
            where a.id = u.user_id
            returning a.id, u.season_xp
          )
          insert into public.season_progress (
            user_id, season_id, season_xp, has_premium_pass, claimed_pass_tiers
          )
          select ua.id, ${params.seasonId}, ua.season_xp, false, '[]'::jsonb
          from updated_accounts ua
          where ua.season_xp > 0
          on conflict (user_id, season_id) do update set
            season_xp = public.season_progress.season_xp + excluded.season_xp
        `;
      }

      if (params.guests.length > 0) {
        const guestHashes = params.guests.map((g) => g.guestTokenHash);
        const guestTokens = params.guests.map((g) => g.bossTokens);
        const guestXp = params.guests.map((g) => g.seasonXp);

        await tx`
          insert into public.guest_progress (
            guest_token_hash, boss_tokens, season_xp, last_seen_at, claimed_by_user_id
          )
          select g.guest_token_hash, g.boss_tokens, g.season_xp, ${params.nowMs}, null
          from unnest(
            ${guestHashes}::text[],
            ${guestTokens}::int4[],
            ${guestXp}::int4[]
          ) as g(guest_token_hash, boss_tokens, season_xp)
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
        `;
      }
    });
  }

  public async close(): Promise<void> {
    await this.sql.end({ timeout: 5 });
  }
}
