import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { aggregateRewardDeltas } from '../src/server/services/rewardService.js';
import {
  type AccountProfile,
  CachedWriteBehindRepository,
  InMemoryStorageRepository,
  type IPersistencePort,
  type IStorageRepository,
  mergeBatchRewardParams,
  resolveStorageConfig,
  SqlitePort,
  SqliteStorageRepository,
  SupabasePort,
  WriteBehindQueue,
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
    ownedCosmetics: ['skin_default'],
    equippedSkin: 'skin_default',
    equippedTrail: 'trail_none',
    activeBoosts: [],
    ...overrides,
  };
}

describe('Storage configuration & reward aggregation', () => {
  it('resolveStorageConfig resolves explicit drivers and auto-detection without VITEST short-circuit', () => {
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
        'postgresql://user:[YOUR-PASSWORD]@db.example.supabase.co:6543/postgres?pgbouncer=true',
      SUPABASE_PASSWORD: 'secret',
    });
    expect(autoPg.driver).toBe('postgres');
    if (autoPg.driver === 'postgres') {
      expect(autoPg.postgresConfig.isTransactionPooler).toBe(true);
      expect(autoPg.postgresConfig.isSupabaseHost).toBe(true);
      expect(autoPg.postgresConfig.connectionUrl).toContain('secret');
    }

    const autoSupa = resolveStorageConfig({
      DATABASE_URL:
        'postgresql://user:[YOUR-PASSWORD]@db.example.supabase.co:6543/postgres',
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SECRET_KEY: 'sb_secret_123',
    });
    expect(autoSupa).toEqual({
      driver: 'supabase',
      supabaseUrl: 'https://example.supabase.co',
      supabaseKey: 'sb_secret_123',
      postgresConfig: null,
    });

    expect(resolveStorageConfig({})).toEqual({
      driver: 'sqlite',
      sqlitePath: 'data/game.db',
      postgresConfig: null,
    });
  });

  it('exposes auth database targets directly without instanceof unwrapping', async () => {
    const mem = new InMemoryStorageRepository();
    expect(mem.getAuthDatabaseTarget()).toEqual({ kind: 'memory' });

    const port = new SqlitePort(':memory:');
    const repo = new CachedWriteBehindRepository(port);
    await repo.init();
    const target = repo.getAuthDatabaseTarget();
    expect(target.kind).toBe('sqlite');
    if (target.kind === 'sqlite') {
      expect(target.db).toBe(port.getSqliteDb());
    }
    await repo.close();

    const syncRepo = new SqliteStorageRepository(':memory:');
    const syncTarget = syncRepo.getAuthDatabaseTarget();
    expect(syncTarget.kind).toBe('sqlite');
    if (syncTarget.kind === 'sqlite') {
      expect(syncTarget.db).toBe(syncRepo.getSqliteDb());
    }
    syncRepo.close();
  });

  it('aggregateRewardDeltas combines duplicate users/guests and filters bots', () => {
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
      { userId: 'u1', bossTokens: 30, seasonXp: 200, bossKills: 2 },
    ]);
    expect(guests).toEqual([
      { guestTokenHash: 'g1', bossTokens: 30, seasonXp: 200 },
    ]);
  });
});

describe('WriteBehindQueue coalescing and retry semantics', () => {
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

  it('coalesces queued reward batches before executing and retries transient failures', async () => {
    const errors: unknown[] = [];
    const queue = new WriteBehindQueue({
      maxRetries: 2,
      retryBaseDelayMs: 1,
      onError: (err) => errors.push(err),
    });

    const executedBatches: Array<{ tokens: number; kills: number }> = [];
    let flakyAttempts = 0;
    const executor = async (batch: {
      users: Array<{ bossTokens: number; bossKills: number }>;
    }) => {
      flakyAttempts++;
      if (flakyAttempts === 1) {
        throw new Error('transient network blip');
      }
      executedBatches.push({
        tokens: batch.users[0].bossTokens,
        kills: batch.users[0].bossKills,
      });
    };

    queue.enqueueRewardBatch(
      {
        seasonId: 's1',
        nowMs: 100,
        users: [{ userId: 'u1', bossTokens: 10, seasonXp: 20, bossKills: 1 }],
        guests: [],
      },
      executor
    );
    queue.enqueueRewardBatch(
      {
        seasonId: 's1',
        nowMs: 200,
        users: [{ userId: 'u1', bossTokens: 15, seasonXp: 30, bossKills: 1 }],
        guests: [],
      },
      executor
    );

    const completed: string[] = [];
    queue.enqueue(async () => {
      throw new Error('permanent failure');
    });
    queue.enqueue(() => {
      completed.push('after-failure');
    });

    await queue.flush();

    expect(executedBatches).toEqual([{ tokens: 25, kills: 2 }]);
    expect(flakyAttempts).toBe(2);
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe('permanent failure');
    expect(completed).toEqual(['after-failure']);
    expect(queue.pendingCount).toBe(0);
  });
});

describe('CachedWriteBehindRepository transaction & persistence lifecycle', () => {
  it('rolls back cache state and drops staged port writes when a transaction throws', async () => {
    const port = new SqlitePort(':memory:');
    const upsertSpy = vi.spyOn(port, 'upsertAccount');
    const saveSeasonSpy = vi.spyOn(port, 'saveSeasonProgress');
    const repo = new CachedWriteBehindRepository(port);
    await repo.init();

    const initial = makeAccount('u1', 'Alice', { bossTokens: 10 });
    repo.createAccount(initial);
    await repo.flush();
    upsertSpy.mockClear();
    saveSeasonSpy.mockClear();

    expect(() =>
      repo.transaction(() => {
        repo.updateAccount({ ...initial, bossTokens: 999 });
        repo.saveSeasonProgress({
          userId: 'u1',
          seasonId: 's1',
          seasonXp: 500,
          hasPremiumPass: true,
          claimedPassTiers: ['tier_1'],
        });
        throw new Error('abort tx');
      })
    ).toThrow('abort tx');

    await repo.flush();

    expect(repo.getAccountById('u1')?.bossTokens).toBe(10);
    expect(repo.getSeasonProgress('u1', 's1').seasonXp).toBe(0);
    expect(upsertSpy).not.toHaveBeenCalled();
    expect(saveSeasonSpy).not.toHaveBeenCalled();
    expect(port.loadAccountById('u1')?.bossTokens).toBe(10);

    await repo.close();
  });

  it('persists across reload and refreshes out-of-band DB changes via refresh helpers', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'teemup-storage-'));
    const dbFile = path.join(tmpDir, 'game.db');

    try {
      const repo1 = new CachedWriteBehindRepository(new SqlitePort(dbFile));
      await repo1.init();

      repo1.createAccount(makeAccount('u1', 'Nova', { premiumGems: 50 }));
      repo1.upsertGuestProgress({
        guestTokenHash: 'guest_hash_1',
        bossTokens: 12,
        seasonXp: 40,
        lastSeenAt: 5_000_000_000,
        claimedByUserId: null,
      });
      repo1.grantBossKillRewardsBatch({
        seasonId: 'season_1',
        nowMs: 6_000_000_000,
        users: [{ userId: 'u1', bossTokens: 20, seasonXp: 150, bossKills: 1 }],
        guests: [
          { guestTokenHash: 'guest_hash_1', bossTokens: 8, seasonXp: 60 },
        ],
      });
      await repo1.close();

      // Reload a fresh CachedWriteBehindRepository over the same SQLite file
      const port2 = new SqlitePort(dbFile);
      const repo2 = new CachedWriteBehindRepository(port2);
      await repo2.init();

      expect(repo2.getAccountById('u1')).toMatchObject({
        username: 'Nova',
        bossTokens: 20,
        premiumGems: 50,
        totalBossKills: 1,
      });
      expect(repo2.getSeasonProgress('u1', 'season_1').seasonXp).toBe(150);
      expect(repo2.getGuestProgress('guest_hash_1')).toMatchObject({
        bossTokens: 20,
        seasonXp: 100,
      });

      // Simulate another server instance writing directly to SQLite
      const externalAcc = port2.loadAccountById('u1')!;
      externalAcc.premiumGems = 275;
      port2.upsertAccount(externalAcc);
      port2.upsertGuestProgress({
        guestTokenHash: 'guest_hash_1',
        bossTokens: 99,
        seasonXp: 100,
        lastSeenAt: 6_500_000_000,
        claimedByUserId: 'u1',
      });

      const refreshedAcc = await repo2.refreshAccountById('u1', 'season_1');
      expect(refreshedAcc?.premiumGems).toBe(275);
      expect(repo2.getAccountByUsername('nova')?.premiumGems).toBe(275);

      const refreshedGuest = await repo2.refreshGuest('guest_hash_1');
      expect(refreshedGuest?.bossTokens).toBe(99);
      expect(refreshedGuest?.claimedByUserId).toBe('u1');

      await repo2.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('IStorageRepository shared contract', () => {
  const implementations: Array<{
    name: string;
    create: () => Promise<IStorageRepository>;
  }> = [
    {
      name: 'InMemoryStorageRepository',
      create: async () => {
        const repo = new InMemoryStorageRepository();
        await repo.init();
        return repo;
      },
    },
    {
      name: 'SqliteStorageRepository',
      create: async () => {
        const repo = new SqliteStorageRepository(':memory:');
        await repo.init();
        return repo;
      },
    },
    {
      name: 'CachedWriteBehindRepository(SqlitePort)',
      create: async () => {
        const repo = new CachedWriteBehindRepository(new SqlitePort(':memory:'));
        await repo.init();
        return repo;
      },
    },
  ];

  for (const impl of implementations) {
    it(`${impl.name}: accounts, seasons, guests, idempotent payments, and batch rewards`, async () => {
      const repo = await impl.create();
      try {
        // Account create, case-insensitive lookup, and update
        repo.createAccount(makeAccount('u1', 'StrikEr'));
        expect(repo.getAccountByUsername('striker')?.id).toBe('u1');
        repo.updateAccount(
          makeAccount('u1', 'StrikEr', {
            bossTokens: 45,
            ownedCosmetics: ['skin_default', 'skin_neon'],
          })
        );
        expect(repo.getAccountById('u1')?.ownedCosmetics).toEqual([
          'skin_default',
          'skin_neon',
        ]);

        // Season progress default & save
        const emptySeason = repo.getSeasonProgress('u1', 's1');
        expect(emptySeason.seasonXp).toBe(0);
        repo.saveSeasonProgress({
          ...emptySeason,
          seasonXp: 120,
          hasPremiumPass: true,
          claimedPassTiers: ['t1'],
        });
        expect(repo.getSeasonProgress('u1', 's1')).toMatchObject({
          seasonXp: 120,
          hasPremiumPass: true,
          claimedPassTiers: ['t1'],
        });

        // Guest expiry uses strict (< cutoff) comparison
        repo.upsertGuestProgress({
          guestTokenHash: 'old_guest',
          bossTokens: 1,
          seasonXp: 2,
          lastSeenAt: 1_999_999_999,
          claimedByUserId: null,
        });
        repo.upsertGuestProgress({
          guestTokenHash: 'boundary_guest',
          bossTokens: 3,
          seasonXp: 4,
          lastSeenAt: 2_000_000_000,
          claimedByUserId: null,
        });
        const deleted = repo.deleteExpiredGuests(2_000_000_000);
        expect(deleted).toBe(1);
        expect(repo.getGuestProgress('old_guest')).toBeNull();
        expect(repo.getGuestProgress('boundary_guest')).not.toBeNull();

        // Duplicate payment event recording must be idempotent
        expect(repo.hasProcessedPaymentEvent('evt_1')).toBe(false);
        repo.recordProcessedPaymentEvent('evt_1', 'u1', 100, 12345);
        expect(() =>
          repo.recordProcessedPaymentEvent('evt_1', 'u1', 100, 12345)
        ).not.toThrow();
        expect(repo.hasProcessedPaymentEvent('evt_1')).toBe(true);

        // Batch rewards apply to existing user, existing guest, and new guest
        repo.grantBossKillRewardsBatch({
          seasonId: 's1',
          nowMs: 2_500_000_000,
          users: [
            { userId: 'u1', bossTokens: 25, seasonXp: 80, bossKills: 1 },
          ],
          guests: [
            { guestTokenHash: 'boundary_guest', bossTokens: 10, seasonXp: 30 },
            { guestTokenHash: 'new_guest', bossTokens: 5, seasonXp: 15 },
          ],
        });

        await repo.flush();

        expect(repo.getAccountById('u1')).toMatchObject({
          bossTokens: 70,
          totalBossKills: 1,
        });
        expect(repo.getSeasonProgress('u1', 's1').seasonXp).toBe(200);
        expect(repo.getGuestProgress('boundary_guest')).toMatchObject({
          bossTokens: 13,
          seasonXp: 34,
          lastSeenAt: 2_500_000_000,
        });
        expect(repo.getGuestProgress('new_guest')).toMatchObject({
          bossTokens: 5,
          seasonXp: 15,
          lastSeenAt: 2_500_000_000,
        });
      } finally {
        await repo.close();
      }
    });
  }
});

describe('SupabasePort.applyRewardBatch', () => {
  function createStubSupabaseClient(rpcError: { message: string } | null) {
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const upserts: Array<{
      table: string;
      rows: unknown;
      options: unknown;
    }> = [];

    const client = {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        return { error: rpcError };
      },
      from: (table: string) => ({
        upsert: async (rows: unknown, options: unknown) => {
          upserts.push({ table, rows, options });
          return { error: null };
        },
      }),
    } as unknown as SupabaseClient;

    return { client, rpcCalls, upserts };
  }

  it('calls grant_boss_kill_rewards_batch RPC directly when available', async () => {
    const { client, rpcCalls, upserts } = createStubSupabaseClient(null);
    const port = new SupabasePort({ client });

    await port.applyRewardBatch({
      seasonId: 's1',
      nowMs: 9000,
      users: [{ userId: 'u1', bossTokens: 10, seasonXp: 50, bossKills: 1 }],
      guests: [{ guestTokenHash: 'g1', bossTokens: 5, seasonXp: 25 }],
    });

    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].fn).toBe('grant_boss_kill_rewards_batch');
    expect(rpcCalls[0].args.p_user_ids).toEqual(['u1']);
    expect(rpcCalls[0].args.p_guest_hashes).toEqual(['g1']);
    expect(upserts).toHaveLength(0);
  });

  it('falls back to batched table upserts via fallbackReader when RPC fails', async () => {
    const { client, rpcCalls, upserts } = createStubSupabaseClient({
      message: 'function not found',
    });
    const port = new SupabasePort({ client });
    const cache = new InMemoryStorageRepository();
    cache.createAccount(makeAccount('u1', 'Nova', { bossTokens: 30 }));
    cache.saveSeasonProgress({
      userId: 'u1',
      seasonId: 's1',
      seasonXp: 180,
      hasPremiumPass: false,
      claimedPassTiers: [],
    });
    cache.upsertGuestProgress({
      guestTokenHash: 'g1',
      bossTokens: 12,
      seasonXp: 45,
      lastSeenAt: 9000,
      claimedByUserId: null,
    });

    await port.applyRewardBatch(
      {
        seasonId: 's1',
        nowMs: 9000,
        users: [{ userId: 'u1', bossTokens: 10, seasonXp: 50, bossKills: 1 }],
        guests: [{ guestTokenHash: 'g1', bossTokens: 5, seasonXp: 25 }],
      },
      cache
    );

    expect(rpcCalls).toHaveLength(1);
    expect(upserts.map((u) => u.table)).toEqual([
      'accounts',
      'season_progress',
      'guest_progress',
    ]);
    expect(upserts[0].rows).toEqual([
      expect.objectContaining({ id: 'u1', boss_tokens: 30 }),
    ]);
    expect(upserts[1].rows).toEqual([
      expect.objectContaining({
        user_id: 'u1',
        season_id: 's1',
        season_xp: 180,
      }),
    ]);
    expect(upserts[2].rows).toEqual([
      expect.objectContaining({
        guest_token_hash: 'g1',
        boss_tokens: 12,
      }),
    ]);
  });
});
