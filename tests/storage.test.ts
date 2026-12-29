import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { resetArenaForNextRun } from '../src/server/boss/runState.js';
import {
  createGameServer,
  installGracefulShutdown,
} from '../src/server/index.js';
import { RoomManager } from '../src/server/roomManager.js';
import { BattlePassService } from '../src/server/services/battlePassService.js';
import { BetterAuthSetup } from '../src/server/services/betterAuth.js';
import {
  GUEST_TTL_MS,
  GuestProgressService,
  hashGuestToken,
} from '../src/server/services/guestProgressService.js';
import { aggregateRewardDeltas } from '../src/server/services/rewardService.js';
import { ShopService } from '../src/server/services/shopService.js';
import {
  AsyncMutex,
  cloneAccount,
  cloneGuestProgress,
  cloneSeasonProgress,
} from '../src/server/services/storage/mappers.js';
import {
  type AccountProfile,
  type GuestProgress,
  InMemoryStorageRepository,
  type IStorageRepository,
  mergeBatchRewardParams,
  PostgresStorageRepository,
  type ProcessedPaymentEvent,
  resolvePgSslConfig,
  resolvePostgresConnectionConfig,
  resolveStorageConfig,
  RewardBatchWriter,
  type SeasonProgress,
  shouldRunRuntimeMigrations,
  SqliteStorageRepository,
} from '../src/server/services/storageRepository.js';

function makeAccount(
  id: string,
  username: string,
  overrides: Partial<AccountProfile> = {}
): AccountProfile {
  return {
    id,
    username,
    bossTokens: 0,
    premiumGems: 0,
    totalBossKills: 0,
    ownedCosmetics: ['default', 'none'],
    equippedSkin: 'default',
    equippedTrail: 'none',
    activeBoosts: [],
    globalXp: 0,
    talentRanks: {},
    ...overrides,
  };
}

interface MockPgState {
  accounts: Map<string, AccountProfile>;
  seasons: Map<string, SeasonProgress>;
  guests: Map<string, GuestProgress>;
  payments: Map<string, ProcessedPaymentEvent>;
  rewardBatches: Set<string>;
}

function clonePgState(state: MockPgState): MockPgState {
  return {
    accounts: new Map(
      Array.from(state.accounts.entries()).map(([k, v]) => [k, cloneAccount(v)])
    ),
    seasons: new Map(
      Array.from(state.seasons.entries()).map(([k, v]) => [
        k,
        cloneSeasonProgress(v),
      ])
    ),
    guests: new Map(
      Array.from(state.guests.entries()).map(([k, v]) => [
        k,
        cloneGuestProgress(v),
      ])
    ),
    payments: new Map(
      Array.from(state.payments.entries()).map(([k, v]) => [k, { ...v }])
    ),
    rewardBatches: new Set(state.rewardBatches),
  };
}

function accountToPgRow(acc: AccountProfile) {
  return {
    id: acc.id,
    username: acc.username,
    username_lower: acc.username.toLowerCase(),
    boss_tokens: acc.bossTokens,
    premium_gems: acc.premiumGems,
    total_boss_kills: acc.totalBossKills,
    owned_cosmetics: [...acc.ownedCosmetics],
    equipped_skin: acc.equippedSkin,
    equipped_trail: acc.equippedTrail,
    active_boosts: [...acc.activeBoosts],
    global_xp: acc.globalXp ?? 0,
    talent_ranks: { ...(acc.talentRanks ?? {}) },
  };
}

function seasonToPgRow(sp: SeasonProgress) {
  return {
    user_id: sp.userId,
    season_id: sp.seasonId,
    season_xp: sp.seasonXp,
    has_premium_pass: sp.hasPremiumPass,
    claimed_pass_tiers: [...sp.claimedPassTiers],
  };
}

function guestToPgRow(gp: GuestProgress) {
  return {
    guest_token_hash: gp.guestTokenHash,
    boss_tokens: gp.bossTokens,
    season_xp: gp.seasonXp,
    last_seen_at: String(gp.lastSeenAt),
    claimed_by_user_id: gp.claimedByUserId,
  };
}

/**
 * In-process transactional pg.Pool mock matching PostgresStorageRepository SQL semantics
 * (BEGIN/COMMIT/ROLLBACK snapshots, FOR UPDATE serialization, CHECK/FK constraints,
 * ON CONFLICT, RETURNING, and unnest batch updates).
 */
function createTransactionalMockPgPool() {
  let committed: MockPgState = {
    accounts: new Map(),
    seasons: new Map(),
    guests: new Map(),
    payments: new Map(),
    rewardBatches: new Set(),
  };

  const txMutex = new AsyncMutex();
  const queryLog: string[] = [];
  let activeClients = 0;
  let ended = false;
  let failOnQuery: ((sql: string, params?: unknown[]) => Error | null) | null =
    null;

  function executeOnState(
    state: MockPgState,
    sql: string,
    params: unknown[] = []
  ): { rows: any[]; rowCount: number } {
    const normalized = sql.replace(/\s+/g, ' ').trim().toLowerCase();
    queryLog.push(normalized);

    if (failOnQuery) {
      const injected = failOnQuery(normalized, params);
      if (injected) throw injected;
    }

    if (normalized.startsWith('create table if not exists')) {
      return { rows: [], rowCount: 0 };
    }

    if (normalized.startsWith('insert into public.accounts')) {
      const [
        id,
        username,
        usernameLower,
        bossTokens,
        premiumGems,
        totalBossKills,
        ownedJson,
        equippedSkin,
        equippedTrail,
        activeJson,
        globalXp,
        talentRanksJson,
      ] = params as [
        string,
        string,
        string,
        number,
        number,
        number,
        string,
        string,
        string,
        string,
        number,
        string,
      ];
      if (
        bossTokens < 0 ||
        premiumGems < 0 ||
        totalBossKills < 0 ||
        (globalXp ?? 0) < 0
      ) {
        throw new Error('new row for relation "accounts" violates check constraint');
      }
      if (state.accounts.has(id)) {
        throw new Error('duplicate key value violates unique constraint "accounts_pkey"');
      }
      for (const existing of state.accounts.values()) {
        if (existing.username.toLowerCase() === usernameLower) {
          throw new Error(
            'duplicate key value violates unique constraint "accounts_username_lower_key"'
          );
        }
      }
      const acc: AccountProfile = {
        id,
        username,
        bossTokens,
        premiumGems,
        totalBossKills,
        ownedCosmetics: JSON.parse(ownedJson),
        equippedSkin,
        equippedTrail,
        activeBoosts: JSON.parse(activeJson),
        globalXp: Number(globalXp ?? 0),
        talentRanks: talentRanksJson ? JSON.parse(talentRanksJson) : {},
      };
      state.accounts.set(id, acc);
      return { rows: [accountToPgRow(acc)], rowCount: 1 };
    }

    if (normalized.startsWith('select * from public.accounts where id = $1')) {
      const acc = state.accounts.get(String(params[0]));
      return acc
        ? { rows: [accountToPgRow(acc)], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }

    if (
      normalized.startsWith(
        'select * from public.accounts where username_lower = $1'
      )
    ) {
      const target = String(params[0]).toLowerCase();
      for (const acc of state.accounts.values()) {
        if (acc.username.toLowerCase() === target) {
          return { rows: [accountToPgRow(acc)], rowCount: 1 };
        }
      }
      return { rows: [], rowCount: 0 };
    }

    if (normalized.startsWith('update public.accounts set')) {
      const [
        id,
        username,
        usernameLower,
        bossTokens,
        premiumGems,
        totalBossKills,
        ownedJson,
        equippedSkin,
        equippedTrail,
        activeJson,
        globalXp,
        talentRanksJson,
      ] = params as [
        string,
        string,
        string,
        number,
        number,
        number,
        string,
        string,
        string,
        string,
        number,
        string,
      ];
      if (!state.accounts.has(id)) {
        return { rows: [], rowCount: 0 };
      }
      if (
        bossTokens < 0 ||
        premiumGems < 0 ||
        totalBossKills < 0 ||
        (globalXp ?? 0) < 0
      ) {
        throw new Error('new row for relation "accounts" violates check constraint');
      }
      for (const existing of state.accounts.values()) {
        if (
          existing.id !== id &&
          existing.username.toLowerCase() === usernameLower
        ) {
          throw new Error(
            'duplicate key value violates unique constraint "accounts_username_lower_key"'
          );
        }
      }
      state.accounts.set(id, {
        id,
        username,
        bossTokens,
        premiumGems,
        totalBossKills,
        ownedCosmetics: JSON.parse(ownedJson),
        equippedSkin,
        equippedTrail,
        activeBoosts: JSON.parse(activeJson),
        globalXp: Number(globalXp ?? 0),
        talentRanks: talentRanksJson ? JSON.parse(talentRanksJson) : {},
      });
      return { rows: [], rowCount: 1 };
    }

    if (
      normalized.startsWith(
        'select * from public.season_progress where user_id = $1 and season_id = $2'
      )
    ) {
      const sp = state.seasons.get(`${params[0]}:${params[1]}`);
      return sp
        ? { rows: [seasonToPgRow(sp)], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }

    if (normalized.startsWith('insert into public.season_progress')) {
      const [userId, seasonId, seasonXp, hasPremiumPass, claimedJson] =
        params as [string, string, number, boolean, string];
      if (!state.accounts.has(userId)) {
        throw new Error('foreign key violation on season_progress.user_id');
      }
      if (seasonXp < 0) {
        throw new Error('check constraint violation on season_progress.season_xp');
      }
      state.seasons.set(`${userId}:${seasonId}`, {
        userId,
        seasonId,
        seasonXp,
        hasPremiumPass: Boolean(hasPremiumPass),
        claimedPassTiers: JSON.parse(claimedJson),
      });
      return { rows: [], rowCount: 1 };
    }

    if (
      normalized.startsWith(
        'select * from public.guest_progress where guest_token_hash = $1'
      )
    ) {
      const gp = state.guests.get(String(params[0]));
      return gp
        ? { rows: [guestToPgRow(gp)], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }

    if (
      normalized.startsWith('insert into public.guest_progress') &&
      normalized.includes('from unnest(')
    ) {
      const [hashes, tokens, xps, nowMs] = params as [
        string[],
        number[],
        number[],
        number,
      ];
      for (let i = 0; i < hashes.length; i++) {
        const hash = hashes[i];
        const existing = state.guests.get(hash);
        if (!existing) {
          state.guests.set(hash, {
            guestTokenHash: hash,
            bossTokens: tokens[i],
            seasonXp: xps[i],
            lastSeenAt: nowMs,
            claimedByUserId: null,
          });
        } else if (!existing.claimedByUserId) {
          existing.bossTokens += tokens[i];
          existing.seasonXp += xps[i];
          existing.lastSeenAt = Math.max(existing.lastSeenAt, nowMs);
        }
      }
      return { rows: [], rowCount: hashes.length };
    }

    if (normalized.startsWith('insert into public.guest_progress')) {
      const [hash, bossTokens, seasonXp, lastSeenAt, claimedByUserId] =
        params as [string, number, number, number, string | null];
      if (bossTokens < 0 || seasonXp < 0) {
        throw new Error('check constraint violation on guest_progress');
      }
      if (claimedByUserId && !state.accounts.has(claimedByUserId)) {
        throw new Error(
          'foreign key violation on guest_progress.claimed_by_user_id'
        );
      }
      state.guests.set(hash, {
        guestTokenHash: hash,
        bossTokens,
        seasonXp,
        lastSeenAt,
        claimedByUserId,
      });
      return { rows: [], rowCount: 1 };
    }

    if (
      normalized.startsWith(
        'delete from public.guest_progress where last_seen_at < $1'
      )
    ) {
      const cutoff = Number(params[0]);
      let removed = 0;
      for (const [hash, gp] of Array.from(state.guests.entries())) {
        if (gp.lastSeenAt < cutoff) {
          state.guests.delete(hash);
          removed++;
        }
      }
      return { rows: [], rowCount: removed };
    }

    if (
      normalized.startsWith(
        'select 1 from public.payment_events where event_id = $1'
      )
    ) {
      return state.payments.has(String(params[0]))
        ? { rows: [{ '?column?': 1 }], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }

    if (normalized.startsWith('insert into public.payment_events')) {
      const [eventId, userId, gemsAdded, createdAt] = params as [
        string,
        string,
        number,
        number,
      ];
      if (gemsAdded <= 0) {
        throw new Error('check constraint violation on payment_events.gems_added');
      }
      if (!state.accounts.has(userId)) {
        throw new Error('foreign key violation on payment_events.user_id');
      }
      if (state.payments.has(eventId)) {
        return { rows: [], rowCount: 0 };
      }
      state.payments.set(eventId, { eventId, userId, gemsAdded, createdAt });
      return { rows: [{ event_id: eventId }], rowCount: 1 };
    }

    if (normalized.startsWith('insert into public.processed_reward_batches')) {
      const [batchId] = params as [string, string, number];
      if (state.rewardBatches.has(batchId)) {
        return { rows: [], rowCount: 0 };
      }
      state.rewardBatches.add(batchId);
      return { rows: [{ batch_id: batchId }], rowCount: 1 };
    }

    if (normalized.startsWith('with input_users as (')) {
      const [userIds, userTokens, userXp, userKills, userGlobalXp, seasonId] =
        params as [
          string[],
          number[],
          number[],
          number[],
          number[],
          string,
        ];
      for (let i = 0; i < userIds.length; i++) {
        const acc = state.accounts.get(userIds[i]);
        if (!acc) continue;
        acc.bossTokens += userTokens[i];
        acc.totalBossKills += userKills[i];
        acc.globalXp = (acc.globalXp ?? 0) + Number(userGlobalXp?.[i] ?? 0);
        if (userXp[i] > 0) {
          const key = `${acc.id}:${seasonId}`;
          const sp = state.seasons.get(key);
          if (sp) {
            sp.seasonXp += userXp[i];
          } else {
            state.seasons.set(key, {
              userId: acc.id,
              seasonId,
              seasonXp: userXp[i],
              hasPremiumPass: false,
              claimedPassTiers: [],
            });
          }
        }
      }
      return { rows: [], rowCount: userIds.length };
    }

    throw new Error(`Unhandled mock Postgres SQL: ${normalized}`);
  }

  const pool = {
    on: vi.fn(),
    query: async (sql: string, params?: unknown[]) =>
      txMutex.runExclusive(() => executeOnState(committed, sql, params)),
    connect: async () => {
      activeClients++;
      let releaseMutex: (() => void) | null = null;
      let txState: MockPgState | null = null;
      let released = false;

      const client = {
        query: async (sql: string, params?: unknown[]) => {
          const normalized = sql.replace(/\s+/g, ' ').trim().toLowerCase();
          if (normalized === 'begin') {
            queryLog.push('begin');
            await new Promise<void>((resolveAcquired) => {
              void txMutex.runExclusive(
                () =>
                  new Promise<void>((resolveRelease) => {
                    releaseMutex = resolveRelease;
                    txState = clonePgState(committed);
                    resolveAcquired();
                  })
              );
            });
            return { rows: [], rowCount: 0 };
          }
          if (normalized === 'commit') {
            queryLog.push('commit');
            if (txState) {
              committed = txState;
              txState = null;
            }
            const done = releaseMutex;
            releaseMutex = null;
            done?.();
            return { rows: [], rowCount: 0 };
          }
          if (normalized === 'rollback') {
            queryLog.push('rollback');
            txState = null;
            const done = releaseMutex;
            releaseMutex = null;
            done?.();
            return { rows: [], rowCount: 0 };
          }
          return executeOnState(txState ?? committed, sql, params);
        },
        release: () => {
          if (released) return;
          released = true;
          activeClients--;
          if (releaseMutex) {
            txState = null;
            const done = releaseMutex;
            releaseMutex = null;
            done();
          }
        },
      };
      return client as unknown as pg.PoolClient;
    },
    end: vi.fn(async () => {
      ended = true;
    }),
  } as unknown as pg.Pool;

  return {
    pool,
    queryLog,
    getActiveClients: () => activeClients,
    isEnded: () => ended,
    setFailOnQuery: (
      fn: ((sql: string, params?: unknown[]) => Error | null) | null
    ) => {
      failOnQuery = fn;
    },
  };
}

describe('Storage configuration, DIRECT_URL, TLS & fail-closed guards', () => {
  it('resolveStorageConfig resolves explicit drivers, DIRECT_URL, and rejects removed/unsafe configs', () => {
    expect(resolveStorageConfig({ VITEST: 'true' })).toEqual({
      driver: 'memory',
      postgresConfig: null,
    });

    expect(
      resolveStorageConfig({
        STORAGE_DRIVER: 'sqlite',
        SQLITE_DB_PATH: '/tmp/test.db',
      })
    ).toEqual({
      driver: 'sqlite',
      sqlitePath: '/tmp/test.db',
      postgresConfig: null,
    });

    const autoPg = resolveStorageConfig({
      DATABASE_URL:
        'postgresql://user:[YOUR-PASSWORD]@aws-0-eu-west-1.pooler.supabase.com:6543/postgres?pgbouncer=true',
      DIRECT_URL:
        'postgresql://user:[YOUR-PASSWORD]@aws-0-eu-west-1.pooler.supabase.com:5432/postgres',
      SUPABASE_PASSWORD: 'secret#1',
    });
    expect(autoPg.driver).toBe('postgres');
    if (autoPg.driver === 'postgres') {
      expect(autoPg.postgresConfig.isTransactionPooler).toBe(true);
      expect(autoPg.postgresConfig.isSupabaseHost).toBe(true);
      expect(autoPg.postgresConfig.connectionUrl).toContain('secret%231');
      expect(autoPg.postgresConfig.connectionUrl).not.toContain('pgbouncer=true');
      expect(autoPg.postgresConfig.connectionUrl).toContain(':6543/');
      expect(autoPg.postgresConfig.directUrl).toContain(':5432/');
      expect(autoPg.postgresConfig.directUrl).toContain('secret%231');
    }

    // Dev fallback without Postgres URL uses sqlite
    expect(resolveStorageConfig({})).toEqual({
      driver: 'sqlite',
      sqlitePath: 'data/game.db',
      postgresConfig: null,
    });

    // Removed 'supabase' driver fails explicitly
    expect(() =>
      resolveStorageConfig({
        STORAGE_DRIVER: 'supabase',
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SECRET_KEY: 'sb_secret_123',
      })
    ).toThrow(/STORAGE_DRIVER=supabase has been removed/);

    // Explicit STORAGE_DRIVER=postgres with missing URL or unresolved placeholder throws
    expect(() =>
      resolveStorageConfig({ STORAGE_DRIVER: 'postgres' })
    ).toThrow(/Postgres connection URL missing/);
    expect(() =>
      resolveStorageConfig({
        STORAGE_DRIVER: 'postgres',
        DATABASE_URL:
          'postgresql://user:[YOUR-PASSWORD]@db.example.supabase.co:6543/postgres',
      })
    ).toThrow(/password placeholder/);

    // Production NEVER falls back silently to memory or sqlite when unconfigured
    expect(() =>
      resolveStorageConfig({ NODE_ENV: 'production' })
    ).toThrow(/Database configuration missing in production/);
    expect(() =>
      resolveStorageConfig({
        NODE_ENV: 'production',
        STORAGE_DRIVER: 'memory',
      })
    ).toThrow(/STORAGE_DRIVER=memory is not allowed in production/);
  });

  it('resolvePgSslConfig enforces standard TLS verification by default and supports explicit opt-in/CA', () => {
    expect(
      resolvePgSslConfig(
        'postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com:6543/postgres',
        true,
        {}
      )
    ).toEqual({ rejectUnauthorized: true });

    expect(
      resolvePgSslConfig(
        'postgresql://u:p@localhost:5432/app?sslmode=disable',
        false,
        {}
      )
    ).toBe(false);

    expect(
      resolvePgSslConfig('postgresql://u:p@localhost:5432/app', false, {})
    ).toBeUndefined();

    expect(
      resolvePgSslConfig(
        'postgresql://u:p@localhost:5432/app',
        false,
        { DATABASE_SSL_REJECT_UNAUTHORIZED: 'false' }
      )
    ).toEqual({ rejectUnauthorized: false });

    expect(
      resolvePgSslConfig(
        'postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com:6543/postgres',
        true,
        { DATABASE_SSL_CA: '-----BEGIN CERTIFICATE-----\\nTEST\\n-----END CERTIFICATE-----' }
      )
    ).toEqual({
      rejectUnauthorized: true,
      ca: '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----',
    });

    expect(shouldRunRuntimeMigrations({})).toBe(true);
    expect(shouldRunRuntimeMigrations({ DB_AUTO_MIGRATE: 'false' })).toBe(false);
    expect(shouldRunRuntimeMigrations({ SKIP_DB_MIGRATIONS: 'true' })).toBe(
      false
    );
  });

  it('BetterAuthSetup refuses silent memoryAdapter fallback and shares PostgresStorageRepository pool', async () => {
    // Fake repo reporting postgres without pool/config must throw (never silently fall back to memoryAdapter)
    const brokenPgRepo = {
      getAuthDatabaseTarget: () => ({ kind: 'postgres' as const }),
    } as unknown as IStorageRepository;

    expect(
      () =>
        new BetterAuthSetup({
          repo: brokenPgRepo,
          secret: '01234567890123456789012345678901',
          env: { NODE_ENV: 'development' },
        })
    ).toThrow(/Refusing to fall back to memoryAdapter/);

    // Memory repo in production must throw
    const memRepo = new InMemoryStorageRepository();
    expect(
      () =>
        new BetterAuthSetup({
          repo: memRepo,
          secret: '01234567890123456789012345678901',
          env: { NODE_ENV: 'production' },
        })
    ).toThrow(/cannot use memoryAdapter in production/);

    // PostgresStorageRepository shares its pg.Pool directly with BetterAuthSetup
    const mock = createTransactionalMockPgPool();
    const pgRepo = new PostgresStorageRepository({ pool: mock.pool });
    const setup = new BetterAuthSetup({
      repo: pgRepo,
      secret: '01234567890123456789012345678901',
      env: { NODE_ENV: 'development', DB_AUTO_MIGRATE: 'false' },
    });

    expect(setup.getDatabasePool()).toBe(mock.pool);
    await setup.init();
    // Closing BetterAuthSetup must NOT close the shared pool owned by PostgresStorageRepository
    await setup.close();
    expect(mock.isEnded()).toBe(false);
    await pgRepo.close();
  });

  it('PostgresStorageRepository.init uses migrationPool (DIRECT_URL path) without Supabase-only REVOKE', async () => {
    const runtimeMock = createTransactionalMockPgPool();
    const migrationMock = createTransactionalMockPgPool();
    const resolved = resolvePostgresConnectionConfig(
      'postgresql://u:pw@aws-0-eu-west-1.pooler.supabase.com:6543/postgres?pgbouncer=true',
      undefined,
      'postgresql://u:pw@aws-0-eu-west-1.pooler.supabase.com:5432/postgres'
    );

    const repo = new PostgresStorageRepository({
      pool: runtimeMock.pool,
      migrationPool: migrationMock.pool,
      postgresConfig: resolved,
      env: { DB_AUTO_MIGRATE: 'true' },
    });

    await repo.init();
    expect(migrationMock.queryLog.length).toBe(1);
    expect(runtimeMock.queryLog.length).toBe(0);
    expect(migrationMock.queryLog[0]).toContain('processed_reward_batches');
    expect(migrationMock.queryLog[0]).not.toContain('revoke all');
    await repo.close();
  });

  it('exposes auth database targets directly without wrapper unwrapping', async () => {
    const mem = new InMemoryStorageRepository();
    expect(mem.getAuthDatabaseTarget()).toEqual({ kind: 'memory' });

    const sqliteRepo = new SqliteStorageRepository(':memory:');
    const target = sqliteRepo.getAuthDatabaseTarget();
    expect(target.kind).toBe('sqlite');
    if (target.kind === 'sqlite') {
      expect(target.db).toBe(sqliteRepo.getSqliteDb());
    }
    await sqliteRepo.close();
  });

  it('aggregateRewardDeltas deduplicates duplicate users/guests and filters bots', () => {
    const { users, guests } = aggregateRewardDeltas(
      [
        { id: '1', userId: 'u1' },
        { id: '2', userId: 'u1' },
        { id: '3', guestTokenHash: 'g1' },
        { id: '4', guestTokenHash: 'g1' },
        { id: '5', isBot: true, userId: 'u_bot' },
      ],
      { bossTokens: 15, seasonXp: 100 }
    );

    expect(users).toEqual([
      { userId: 'u1', bossTokens: 15, seasonXp: 100, bossKills: 1 },
    ]);
    expect(guests).toEqual([
      { guestTokenHash: 'g1', bossTokens: 15, seasonXp: 100 },
    ]);
  });
});

describe('InMemoryStorageRepository O(1) username index & lightweight rollback', () => {
  it('does not deep-clone untouched records during transaction() and keeps username index accurate on rename/rollback', async () => {
    const repo = new InMemoryStorageRepository();
    for (let i = 0; i < 1_000; i++) {
      await repo.createAccount(makeAccount(`u_${i}`, `Pilot_${i}`, { bossTokens: i }));
    }

    const stringifySpy = vi.spyOn(JSON, 'stringify');
    try {
      // Successful rename updates O(1) username index
      await repo.transaction(async (tx) => {
        const acc = (await tx.getAccountByUsername('pilot_42'))!;
        expect(acc.id).toBe('u_42');
        acc.username = 'AceFortyTwo';
        acc.bossTokens = 999;
        await tx.updateAccount(acc);
      });

      expect(stringifySpy).not.toHaveBeenCalled();
      expect(await repo.getAccountByUsername('pilot_42')).toBeNull();
      expect((await repo.getAccountByUsername('acefortytwo'))?.id).toBe('u_42');

      // Rolled-back username change restores both accounts and usernameIndex cleanly
      await expect(
        repo.transaction(async (tx) => {
          const acc = (await tx.getAccountById('u_42'))!;
          acc.username = 'TempName';
          acc.bossTokens = 12345;
          await tx.updateAccount(acc);
          throw new Error('rollback rename');
        })
      ).rejects.toThrow('rollback rename');

      expect(stringifySpy).not.toHaveBeenCalled();
      expect(await repo.getAccountByUsername('tempname')).toBeNull();
      expect((await repo.getAccountByUsername('acefortytwo'))?.bossTokens).toBe(999);
    } finally {
      stringifySpy.mockRestore();
      await repo.close();
    }
  });
});

describe('SqliteStorageRepository schema parity & file persistence', () => {
  it('enforces CHECK constraints, FOREIGN KEYs, ON DELETE actions, and default owned_cosmetics', async () => {
    const repo = new SqliteStorageRepository(':memory:');
    try {
      const db = repo.getSqliteDb();

      // Default owned_cosmetics matches Postgres migration default '["default","none"]'
      db.prepare(
        'INSERT INTO accounts (id, username, username_lower) VALUES (?, ?, ?)'
      ).run('u_def', 'DefaultUser', 'defaultuser');
      expect((await repo.getAccountById('u_def'))?.ownedCosmetics).toEqual([
        'default',
        'none',
      ]);

      // CHECK constraints reject negative balances and non-positive gem payments
      await expect(
        repo.createAccount(makeAccount('u_neg', 'NegUser', { bossTokens: -1 }))
      ).rejects.toThrow();
      await expect(
        repo.updateAccount(makeAccount('u_def', 'DefaultUser', { premiumGems: -5 }))
      ).rejects.toThrow();
      await expect(
        repo.saveSeasonProgress({
          userId: 'u_def',
          seasonId: 's1',
          seasonXp: -10,
          hasPremiumPass: false,
          claimedPassTiers: [],
        })
      ).rejects.toThrow();
      await expect(
        repo.recordProcessedPaymentEvent('evt_zero', 'u_def', 0, Date.now())
      ).rejects.toThrow();

      // FOREIGN KEY constraints reject dangling references
      await expect(
        repo.recordProcessedPaymentEvent('evt_fk', 'non_existent', 100, Date.now())
      ).rejects.toThrow();
      await expect(
        repo.upsertGuestProgress({
          guestTokenHash: 'g_fk',
          bossTokens: 0,
          seasonXp: 0,
          lastSeenAt: Date.now(),
          claimedByUserId: 'non_existent',
        })
      ).rejects.toThrow();

      // ON DELETE CASCADE & ON DELETE SET NULL match Postgres migrations
      await repo.saveSeasonProgress({
        userId: 'u_def',
        seasonId: 's1',
        seasonXp: 50,
        hasPremiumPass: false,
        claimedPassTiers: [],
      });
      await repo.recordProcessedPaymentEvent('evt_ok', 'u_def', 100, Date.now());
      await repo.upsertGuestProgress({
        guestTokenHash: 'g_claimed',
        bossTokens: 0,
        seasonXp: 0,
        lastSeenAt: Date.now(),
        claimedByUserId: 'u_def',
      });

      db.prepare('DELETE FROM accounts WHERE id = ?').run('u_def');
      expect(await repo.hasProcessedPaymentEvent('evt_ok')).toBe(false);
      expect((await repo.getSeasonProgress('u_def', 's1')).seasonXp).toBe(0);
      expect((await repo.getGuestProgress('g_claimed'))?.claimedByUserId).toBeNull();
    } finally {
      await repo.close();
    }
  });

  it('persists accounts, seasons, guests, and batch rewards across SQLite file reload', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'teemup-storage-'));
    const dbFile = path.join(tmpDir, 'game.db');

    try {
      const repo1 = new SqliteStorageRepository(dbFile);
      await repo1.init();

      await repo1.createAccount(makeAccount('u1', 'Nova', { premiumGems: 50 }));
      await repo1.upsertGuestProgress({
        guestTokenHash: 'guest_hash_1',
        bossTokens: 12,
        seasonXp: 40,
        lastSeenAt: 5_000_000_000,
        claimedByUserId: null,
      });
      await repo1.grantBossKillRewardsBatch({
        batchId: 'batch_reload_1',
        seasonId: 'season_1',
        nowMs: 6_000_000_000,
        users: [{ userId: 'u1', bossTokens: 20, seasonXp: 150, bossKills: 1 }],
        guests: [
          { guestTokenHash: 'guest_hash_1', bossTokens: 8, seasonXp: 60 },
        ],
      });
      await repo1.close();

      const repo2 = new SqliteStorageRepository(dbFile);
      await repo2.init();

      expect(await repo2.getAccountById('u1')).toMatchObject({
        username: 'Nova',
        bossTokens: 20,
        premiumGems: 50,
        totalBossKills: 1,
      });
      expect((await repo2.getSeasonProgress('u1', 'season_1')).seasonXp).toBe(
        150
      );
      expect(await repo2.getGuestProgress('guest_hash_1')).toMatchObject({
        bossTokens: 20,
        seasonXp: 100,
      });

      // Replaying the same batchId after restart is a safe no-op
      const reapplied = await repo2.grantBossKillRewardsBatch({
        batchId: 'batch_reload_1',
        seasonId: 'season_1',
        nowMs: 6_000_000_000,
        users: [{ userId: 'u1', bossTokens: 20, seasonXp: 150, bossKills: 1 }],
        guests: [],
      });
      expect(reapplied).toBe(false);
      expect((await repo2.getAccountById('u1'))?.bossTokens).toBe(20);

      await repo2.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('IStorageRepository shared contract, atomicity & concurrency (InMemory, SQLite, Postgres)', () => {
  interface TestRepoHarness {
    repo: IStorageRepository;
    verifyCleanup?: () => void;
    pgMock?: ReturnType<typeof createTransactionalMockPgPool>;
  }

  const implementations: Array<{
    name: string;
    create: () => Promise<TestRepoHarness>;
  }> = [
    {
      name: 'InMemoryStorageRepository',
      create: async () => {
        const repo = new InMemoryStorageRepository();
        await repo.init();
        return { repo };
      },
    },
    {
      name: 'SqliteStorageRepository',
      create: async () => {
        const repo = new SqliteStorageRepository(':memory:');
        await repo.init();
        return { repo };
      },
    },
    {
      name: 'PostgresStorageRepository',
      create: async () => {
        const pgMock = createTransactionalMockPgPool();
        const repo = new PostgresStorageRepository({ pool: pgMock.pool });
        await repo.init();
        return {
          repo,
          pgMock,
          verifyCleanup: () => {
            expect(pgMock.getActiveClients()).toBe(0);
          },
        };
      },
    },
  ];

  for (const impl of implementations) {
    it(`${impl.name}: accounts, seasons, guests, idempotent payments, and idempotent batch rewards`, async () => {
      const { repo, verifyCleanup } = await impl.create();
      try {
        await repo.createAccount(makeAccount('u1', 'StrikEr'));
        expect((await repo.getAccountByUsername('striker'))?.id).toBe('u1');

        await repo.updateAccount(
          makeAccount('u1', 'StrikEr', {
            bossTokens: 45,
            ownedCosmetics: ['default', 'none', 'cyber_hex'],
          })
        );
        expect((await repo.getAccountById('u1'))?.ownedCosmetics).toEqual([
          'default',
          'none',
          'cyber_hex',
        ]);

        const emptySeason = await repo.getSeasonProgress('u1', 's1');
        expect(emptySeason.seasonXp).toBe(0);
        await repo.saveSeasonProgress({
          ...emptySeason,
          seasonXp: 120,
          hasPremiumPass: true,
          claimedPassTiers: ['1:FREE'],
        });
        expect(await repo.getSeasonProgress('u1', 's1')).toMatchObject({
          seasonXp: 120,
          hasPremiumPass: true,
          claimedPassTiers: ['1:FREE'],
        });

        // Guest expiry uses strict (< cutoff) comparison
        await repo.upsertGuestProgress({
          guestTokenHash: 'old_guest',
          bossTokens: 1,
          seasonXp: 2,
          lastSeenAt: 1_999_999_999,
          claimedByUserId: null,
        });
        await repo.upsertGuestProgress({
          guestTokenHash: 'boundary_guest',
          bossTokens: 3,
          seasonXp: 4,
          lastSeenAt: 2_000_000_000,
          claimedByUserId: null,
        });
        const deleted = await repo.deleteExpiredGuests(2_000_000_000);
        expect(deleted).toBe(1);
        expect(await repo.getGuestProgress('old_guest')).toBeNull();
        expect(await repo.getGuestProgress('boundary_guest')).not.toBeNull();

        // Duplicate payment event recording is idempotent
        expect(await repo.hasProcessedPaymentEvent('evt_1')).toBe(false);
        expect(
          await repo.recordProcessedPaymentEvent('evt_1', 'u1', 100, 12345)
        ).toBe(true);
        expect(
          await repo.recordProcessedPaymentEvent('evt_1', 'u1', 100, 12345)
        ).toBe(false);
        expect(await repo.hasProcessedPaymentEvent('evt_1')).toBe(true);

        // Batch rewards apply once per batchId and ignore duplicate retries
        const batchParams = {
          batchId: 'kill_batch_1',
          seasonId: 's1',
          nowMs: 2_500_000_000,
          users: [{ userId: 'u1', bossTokens: 25, seasonXp: 80, bossKills: 1 }],
          guests: [
            { guestTokenHash: 'boundary_guest', bossTokens: 10, seasonXp: 30 },
            { guestTokenHash: 'new_guest', bossTokens: 5, seasonXp: 15 },
          ],
        };
        expect(await repo.grantBossKillRewardsBatch(batchParams)).toBe(true);
        expect(await repo.grantBossKillRewardsBatch(batchParams)).toBe(false);

        expect(await repo.getAccountById('u1')).toMatchObject({
          bossTokens: 70,
          totalBossKills: 1,
        });
        expect((await repo.getSeasonProgress('u1', 's1')).seasonXp).toBe(200);
        expect(await repo.getGuestProgress('boundary_guest')).toMatchObject({
          bossTokens: 13,
          seasonXp: 34,
          lastSeenAt: 2_500_000_000,
        });
        expect(await repo.getGuestProgress('new_guest')).toMatchObject({
          bossTokens: 5,
          seasonXp: 15,
          lastSeenAt: 2_500_000_000,
        });

        verifyCleanup?.();
      } finally {
        await repo.close();
      }
    });

    it(`${impl.name}: rolls back entire DB transaction when step 2 fails (payment & guest claim atomicity)`, async () => {
      const { repo, pgMock, verifyCleanup } = await impl.create();
      try {
        await repo.createAccount(
          makeAccount('u_atom', 'AtomicUser', {
            bossTokens: 10,
            premiumGems: 50,
          })
        );

        // 1. Account gem credit followed by failing recordProcessedPaymentEvent -> full rollback
        await expect(
          repo.transaction(async (tx) => {
            const acc = (await tx.getAccountById('u_atom'))!;
            acc.premiumGems += 250;
            await tx.updateAccount(acc);
            // Fails CHECK constraint (gems_added > 0) as step 2
            await tx.recordProcessedPaymentEvent(
              'evt_fail',
              'u_atom',
              0,
              Date.now()
            );
          })
        ).rejects.toThrow();

        expect((await repo.getAccountById('u_atom'))?.premiumGems).toBe(50);
        expect(await repo.hasProcessedPaymentEvent('evt_fail')).toBe(false);

        // 2. Multi-table guest claim: account + season_progress updated, then guest write fails -> full rollback
        const rawGuestToken = 'a'.repeat(64);
        const guestHash = hashGuestToken(rawGuestToken);
        await repo.upsertGuestProgress({
          guestTokenHash: guestHash,
          bossTokens: 30,
          seasonXp: 120,
          lastSeenAt: Date.now(),
          claimedByUserId: null,
        });

        await expect(
          repo.transaction(async (tx) => {
            const acc = (await tx.getAccountById('u_atom'))!;
            acc.bossTokens += 30;
            await tx.updateAccount(acc);

            const sp = await tx.getSeasonProgress('u_atom', 'season_1');
            sp.seasonXp += 120;
            await tx.saveSeasonProgress(sp);

            // Simulate step 3 failure (FK violation on claimedByUserId)
            await tx.upsertGuestProgress({
              guestTokenHash: guestHash,
              bossTokens: 0,
              seasonXp: 0,
              lastSeenAt: Date.now(),
              claimedByUserId: 'non_existent_user',
            });
          })
        ).rejects.toThrow();

        expect((await repo.getAccountById('u_atom'))?.bossTokens).toBe(10);
        expect((await repo.getSeasonProgress('u_atom', 'season_1')).seasonXp).toBe(
          0
        );
        expect(await repo.getGuestProgress(guestHash)).toMatchObject({
          bossTokens: 30,
          seasonXp: 120,
          claimedByUserId: null,
        });

        if (pgMock) {
          expect(pgMock.queryLog).toContain('rollback');
          expect(
            pgMock.queryLog.some((q) => q.includes('for update'))
          ).toBe(true);
        }
        verifyCleanup?.();
      } finally {
        await repo.close();
      }
    });

    it(`${impl.name}: prevents negative balances and double-claims under parallel buyItem, claimTierReward, claimGuestProgress, and payments`, async () => {
      const { repo, verifyCleanup } = await impl.create();
      try {
        const shop = new ShopService(repo);
        const pass = new BattlePassService(repo);
        const guestService = new GuestProgressService(repo);

        await repo.createAccount(
          makeAccount('u_conc_1', 'ConcOne', { bossTokens: 40 })
        );
        await repo.createAccount(
          makeAccount('u_conc_2', 'ConcTwo', { bossTokens: 0 })
        );

        // 1. Parallel buyItem (balance=40, cyber_hex costs 40)
        const buyResults = await Promise.allSettled([
          shop.buyItem('u_conc_1', 'offer_skin_cyber_hex'),
          shop.buyItem('u_conc_1', 'offer_skin_cyber_hex'),
          shop.buyItem('u_conc_1', 'offer_skin_cyber_hex'),
          shop.buyItem('u_conc_1', 'offer_skin_plasma_vortex'),
        ]);
        expect(buyResults.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        const afterBuy = (await repo.getAccountById('u_conc_1'))!;
        expect(afterBuy.bossTokens).toBeGreaterThanOrEqual(0);
        expect(afterBuy.bossTokens).toBeLessThan(40);

        // 2. Parallel claimTierReward (Tier 1 FREE gives +5 bossTokens)
        await pass.addSeasonXp('u_conc_1', 100);
        const tokensBeforeClaim = (await repo.getAccountById('u_conc_1'))!
          .bossTokens;
        const tierResults = await Promise.allSettled([
          pass.claimTierReward('u_conc_1', 1, 'FREE'),
          pass.claimTierReward('u_conc_1', 1, 'FREE'),
          pass.claimTierReward('u_conc_1', 1, 'FREE'),
        ]);
        expect(tierResults.filter((r) => r.status === 'fulfilled')).toHaveLength(
          1
        );
        expect((await repo.getAccountById('u_conc_1'))!.bossTokens).toBe(
          tokensBeforeClaim + 5
        );

        // 3. Parallel claimGuestProgress across two users racing for the same guest token
        const guest = await guestService.ensureGuestToken();
        await repo.upsertGuestProgress({
          ...guest.progress,
          bossTokens: 60,
          seasonXp: 250,
        });
        const guestClaimResults = await Promise.allSettled([
          guestService.claimGuestProgress('u_conc_1', guest.guestToken),
          guestService.claimGuestProgress('u_conc_2', guest.guestToken),
          guestService.claimGuestProgress('u_conc_1', guest.guestToken),
        ]);
        expect(
          guestClaimResults.filter((r) => r.status === 'fulfilled')
        ).toHaveLength(1);
        const u1Final = (await repo.getAccountById('u_conc_1'))!;
        const u2Final = (await repo.getAccountById('u_conc_2'))!;
        // Exactly 60 tokens transferred in total across both users
        expect(u1Final.bossTokens - (tokensBeforeClaim + 5) + u2Final.bossTokens).toBe(
          60
        );

        // 4. Parallel payment webhooks with identical eventId credit gems exactly once
        const payResults = await Promise.all([
          shop.processPaymentWebhookStub({
            userId: 'u_conc_2',
            gemsAmount: 300,
            eventId: 'evt_parallel_1',
          }),
          shop.processPaymentWebhookStub({
            userId: 'u_conc_2',
            gemsAmount: 300,
            eventId: 'evt_parallel_1',
          }),
          shop.processPaymentWebhookStub({
            userId: 'u_conc_2',
            gemsAmount: 300,
            eventId: 'evt_parallel_1',
          }),
        ]);
        expect(payResults.filter((r) => !r.duplicate)).toHaveLength(1);
        expect(payResults.filter((r) => r.duplicate)).toHaveLength(2);
        expect((await repo.getAccountById('u_conc_2'))!.premiumGems).toBe(300);

        verifyCleanup?.();
      } finally {
        await repo.close();
      }
    });
  }

  it('rolls back ShopService.processPaymentWebhookStub and GuestProgressService.claimGuestProgress when second DB write fails in Postgres', async () => {
    const pgMock = createTransactionalMockPgPool();
    const repo = new PostgresStorageRepository({ pool: pgMock.pool });
    await repo.init();

    const shop = new ShopService(repo);
    const guestService = new GuestProgressService(repo);

    await repo.createAccount(
      makeAccount('u_svc_atom', 'SvcAtomic', {
        bossTokens: 10,
        premiumGems: 100,
      })
    );

    // 1. Fail payment_events INSERT inside ShopService.processPaymentWebhookStub
    pgMock.setFailOnQuery((sql) =>
      sql.startsWith('insert into public.payment_events')
        ? new Error('simulated payment_events disk error')
        : null
    );
    await expect(
      shop.processPaymentWebhookStub({
        userId: 'u_svc_atom',
        gemsAmount: 500,
        eventId: 'evt_boom',
      })
    ).rejects.toThrow('simulated payment_events disk error');
    pgMock.setFailOnQuery(null);

    expect((await repo.getAccountById('u_svc_atom'))?.premiumGems).toBe(100);
    expect(await repo.hasProcessedPaymentEvent('evt_boom')).toBe(false);

    // 2. Fail guest_progress UPDATE inside GuestProgressService.claimGuestProgress
    const guest = await guestService.ensureGuestToken();
    await repo.upsertGuestProgress({
      ...guest.progress,
      bossTokens: 75,
      seasonXp: 200,
    });

    pgMock.setFailOnQuery((sql) =>
      sql.startsWith('insert into public.guest_progress')
        ? new Error('simulated guest_progress write failure')
        : null
    );
    await expect(
      guestService.claimGuestProgress('u_svc_atom', guest.guestToken)
    ).rejects.toThrow('simulated guest_progress write failure');
    pgMock.setFailOnQuery(null);

    expect((await repo.getAccountById('u_svc_atom'))?.bossTokens).toBe(10);
    expect((await repo.getSeasonProgress('u_svc_atom', 'season_1')).seasonXp).toBe(
      0
    );
    expect(await repo.getGuestProgress(guest.guestTokenHash)).toMatchObject({
      bossTokens: 75,
      seasonXp: 200,
      claimedByUserId: null,
    });
    expect(pgMock.getActiveClients()).toBe(0);
    await repo.close();
  });
});

describe('RewardBatchWriter coalescing, idempotency, retry backoff & dead-letter recovery', () => {
  it('mergeBatchRewardParams combines deltas by season and preserves latest timestamp', () => {
    const merged = mergeBatchRewardParams([
      {
        seasonId: 's1',
        nowMs: 1000,
        users: [{ userId: 'u1', bossTokens: 10, seasonXp: 50, bossKills: 1 }],
        guests: [{ guestTokenHash: 'g1', bossTokens: 5, seasonXp: 25 }],
      },
      {
        seasonId: 's1',
        nowMs: 2500,
        users: [
          { userId: 'u1', bossTokens: 15, seasonXp: 75, bossKills: 1 },
          { userId: 'u2', bossTokens: 20, seasonXp: 100, bossKills: 2 },
        ],
        guests: [{ guestTokenHash: 'g1', bossTokens: 10, seasonXp: 40 }],
      },
      {
        seasonId: 's2',
        nowMs: 3000,
        users: [{ userId: 'u1', bossTokens: 5, seasonXp: 10, bossKills: 1 }],
        guests: [],
      },
    ]);

    expect(merged).toEqual([
      {
        seasonId: 's1',
        nowMs: 2500,
        users: [
          { userId: 'u1', bossTokens: 25, seasonXp: 125, bossKills: 2 },
          { userId: 'u2', bossTokens: 20, seasonXp: 100, bossKills: 2 },
        ],
        guests: [{ guestTokenHash: 'g1', bossTokens: 15, seasonXp: 65 }],
      },
      {
        seasonId: 's2',
        nowMs: 3000,
        users: [{ userId: 'u1', bossTokens: 5, seasonXp: 10, bossKills: 1 }],
        guests: [],
      },
    ]);
  });

  it('prevents double-crediting when a network error occurs after DB commit (stable batchId across retries)', async () => {
    const repo = new SqliteStorageRepository(':memory:');
    try {
      await repo.createAccount(makeAccount('u1', 'RetryPilot'));

      let attempts = 0;
      const seenBatchIds: string[] = [];
      const writer = new RewardBatchWriter(
        async (batch) => {
          attempts++;
          seenBatchIds.push(batch.batchId);
          await repo.grantBossKillRewardsBatch(batch);
          if (attempts === 1) {
            // Simulate connection drop AFTER the DB committed
            throw new Error('ECONNRESET after commit');
          }
        },
        { maxRetries: 3, retryBaseDelayMs: 1, retryJitter: false }
      );

      writer.enqueue({
        seasonId: 's1',
        nowMs: 100,
        users: [{ userId: 'u1', bossTokens: 10, seasonXp: 20, bossKills: 1 }],
        guests: [],
      });
      writer.enqueue({
        seasonId: 's1',
        nowMs: 200,
        users: [{ userId: 'u1', bossTokens: 15, seasonXp: 30, bossKills: 1 }],
        guests: [],
      });

      await writer.flush();

      // Both attempts reused the exact same batchId -> applied once, never doubled
      expect(attempts).toBe(2);
      expect(seenBatchIds[0]).toBe(seenBatchIds[1]);
      expect(await repo.getAccountById('u1')).toMatchObject({
        bossTokens: 25,
        totalBossKills: 2,
      });
      expect((await repo.getSeasonProgress('u1', 's1')).seasonXp).toBe(50);
      expect(writer.failedCount).toBe(0);
    } finally {
      await repo.close();
    }
  });

  it('retains permanently failed batches in dead-letter queue and replays them cleanly on retryFailedBatches()', async () => {
    const repo = new InMemoryStorageRepository();
    await repo.createAccount(makeAccount('u1', 'DeadLetterPilot'));

    let dbDown = true;
    const errors: Array<{ batchId: string; attempts: number }> = [];
    const writer = new RewardBatchWriter(
      async (batch) => {
        if (dbDown) {
          throw new Error('database unavailable');
        }
        await repo.grantBossKillRewardsBatch(batch);
      },
      {
        maxRetries: 2,
        retryBaseDelayMs: 1,
        retryJitter: false,
        onError: (_err, failed) => {
          errors.push({
            batchId: failed.batch.batchId,
            attempts: failed.attempts,
          });
        },
      }
    );

    writer.enqueue({
      seasonId: 's1',
      nowMs: 500,
      users: [{ userId: 'u1', bossTokens: 40, seasonXp: 100, bossKills: 1 }],
      guests: [],
    });

    await writer.flush();
    expect(errors).toHaveLength(1);
    expect(errors[0].attempts).toBe(3); // initial + 2 retries
    expect(writer.failedCount).toBe(1);
    expect((await repo.getAccountById('u1'))?.bossTokens).toBe(0);

    // Recover DB and replay dead-letter queue
    dbDown = false;
    await writer.retryFailedBatches();

    expect(writer.failedCount).toBe(0);
    expect((await repo.getAccountById('u1'))?.bossTokens).toBe(40);
    await repo.close();
  });
});

describe('Non-blocking run reset, periodic guest cleanup & graceful shutdown', () => {
  it('RoomManager run reset never blocks step() and applies async boosts/cosmetics out-of-band', async () => {
    const repo = new InMemoryStorageRepository();
    const shop = new ShopService(repo);
    await repo.createAccount(
      makeAccount('u_run', 'Runner', {
        bossTokens: 100,
        ownedCosmetics: ['default', 'none', 'cyber_hex'],
        equippedSkin: 'cyber_hex',
        equippedTrail: 'none',
        activeBoosts: ['boost_xp_magnet'],
      })
    );

    const manager = new RoomManager(undefined, undefined, {
      consumePlayerRunBoosts: (userId) => shop.consumeActiveBoostsForRun(userId),
      resolvePlayerCosmetics: (userId) => shop.getPlayerCosmetics(userId),
    });

    const { room, player } = manager.joinPlayer({
      id: 'p_run',
      name: 'Runner',
      role: 'DD',
      userId: 'u_run',
      equippedSkin: 'default',
      equippedTrail: 'none',
      activeRunBoosts: [],
    });

    // Synchronous run reset clears old boosts immediately without blocking
    resetArenaForNextRun(room, { preserveProgression: false });
    expect(player.activeRunBoosts).toEqual([]);

    // Out-of-band async refresh completes and applies cosmetics + consumed boost
    await manager.flushPendingTasks();
    expect(player.equippedSkin).toBe('cyber_hex');
    expect(player.activeRunBoosts).toEqual(['boost_xp_magnet']);
    expect((await repo.getAccountById('u_run'))?.activeBoosts).toEqual([]);
    await repo.close();
  });

  it('periodically deletes expired guests and flushes queued reward batches on SIGINT/SIGTERM graceful shutdown', async () => {
    const testPort = 30000 + Math.floor(Math.random() * 20000);
    const repo = new InMemoryStorageRepository();
    await repo.createAccount(makeAccount('u_sd', 'ShutdownHero'));
    await repo.upsertGuestProgress({
      guestTokenHash: 'expired_guest_hash',
      bossTokens: 5,
      seasonXp: 10,
      lastSeenAt: Date.now() - GUEST_TTL_MS - 60_000,
      claimedByUserId: null,
    });

    const app = createGameServer({
      port: testPort,
      storageRepository: repo,
      guestCleanupIntervalMs: 20,
    });
    await app.listen();

    // Wait briefly for periodic cleanup timer to run
    await new Promise((r) => setTimeout(r, 60));
    expect(await repo.getGuestProgress('expired_guest_hash')).toBeNull();

    // Enqueue a non-blocking reward batch right before SIGTERM and verify shutdown flushes it
    let persistedTokensBeforeClose = 0;
    const origClose = repo.close.bind(repo);
    vi.spyOn(repo, 'close').mockImplementation(async () => {
      persistedTokensBeforeClose =
        (await repo.getAccountById('u_sd'))?.bossTokens ?? 0;
      await origClose();
    });

    const fakeProc = new EventEmitter();
    const exitCalls: number[] = [];
    const detach = installGracefulShutdown(app, {
      timeoutMs: 5_000,
      exit: (code) => exitCalls.push(code),
      processRef: fakeProc as unknown as Pick<NodeJS.Process, 'on' | 'off'>,
    });

    app.rewardService.enqueueBossKillRewardsBatch(
      [{ id: 'p_sd', userId: 'u_sd' }],
      { bossTokens: 30, seasonXp: 150 }
    );

    // Emit SIGTERM twice -> second signal ignored, app.close() flushes rewards, exits 0
    fakeProc.emit('SIGTERM', 'SIGTERM');
    fakeProc.emit('SIGINT', 'SIGINT');

    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (exitCalls.length > 0) {
          clearInterval(check);
          resolve();
        }
      }, 10);
    });

    detach();
    expect(exitCalls).toEqual([0]);
    expect(persistedTokensBeforeClose).toBe(30);
  });

  it('installGracefulShutdown enforces timeout fallback and exits 1 if close() hangs', async () => {
    const fakeProc = new EventEmitter();
    const exitCalls: number[] = [];
    const hangingApp = {
      close: () => new Promise<void>(() => {}),
    };

    const detach = installGracefulShutdown(hangingApp, {
      timeoutMs: 25,
      exit: (code) => exitCalls.push(code),
      processRef: fakeProc as unknown as Pick<NodeJS.Process, 'on' | 'off'>,
    });

    fakeProc.emit('SIGINT', 'SIGINT');
    await new Promise((r) => setTimeout(r, 60));

    detach();
    expect(exitCalls).toEqual([1]);
  });
});
