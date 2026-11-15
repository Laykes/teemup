import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import postgres from 'postgres';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');
type DatabaseSync = InstanceType<typeof DatabaseSync>;
type StatementSync = ReturnType<DatabaseSync['prepare']>;

export interface AccountProfile {
  id: string;
  username: string;
  passwordHash: string;
  bossTokens: number;
  premiumGems: number;
  totalBossKills: number;
  ownedCosmetics: string[];
  equippedSkin: string;
  equippedTrail: string;
  activeBoosts: string[];
}

export type PublicAccountProfile = Omit<AccountProfile, 'passwordHash'>;

export function toPublicProfile(account: AccountProfile): PublicAccountProfile {
  const { passwordHash: _hash, ...publicProfile } = account;
  return {
    ...publicProfile,
    ownedCosmetics: [...publicProfile.ownedCosmetics],
    activeBoosts: [...publicProfile.activeBoosts],
  };
}

export interface SeasonProgress {
  userId: string;
  seasonId: string;
  seasonXp: number;
  hasPremiumPass: boolean;
  claimedPassTiers: string[];
}

export interface GuestProgress {
  guestTokenHash: string;
  bossTokens: number;
  seasonXp: number;
  lastSeenAt: number;
  claimedByUserId: string | null;
}

export interface Session {
  tokenHash: string;
  userId: string;
  expiresAt: number;
}

export interface ProcessedPaymentEvent {
  eventId: string;
  userId: string;
  gemsAdded: number;
  createdAt: number;
}

export interface UserRewardDelta {
  userId: string;
  bossTokens: number;
  seasonXp: number;
  bossKills: number;
}

export interface GuestRewardDelta {
  guestTokenHash: string;
  bossTokens: number;
  seasonXp: number;
}

export interface BatchRewardParams {
  users: UserRewardDelta[];
  guests: GuestRewardDelta[];
  seasonId: string;
  nowMs: number;
}

export interface IStorageRepository {
  transaction<T>(fn: () => T): T;
  createAccount(profile: AccountProfile): AccountProfile;
  getAccountById(id: string): AccountProfile | null;
  getAccountByUsername(username: string): AccountProfile | null;
  updateAccount(profile: AccountProfile): void;
  getSeasonProgress(userId: string, seasonId: string): SeasonProgress;
  saveSeasonProgress(progress: SeasonProgress): void;
  getGuestProgress(guestTokenHash: string): GuestProgress | null;
  upsertGuestProgress(progress: GuestProgress): void;
  deleteExpiredGuests(olderThanMs: number): number;
  createSession(session: Session): void;
  getSession(tokenHash: string): Session | null;
  deleteSession(tokenHash: string): void;
  deleteExpiredSessions(nowMs: number): number;
  hasProcessedPaymentEvent(eventId: string): boolean;
  recordProcessedPaymentEvent(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number
  ): void;
  grantBossKillRewardsBatch?(params: BatchRewardParams): void;
  init?(): Promise<void>;
  flush?(): Promise<void>;
  syncAccountByUsernameFromRemote?(
    username: string,
    seasonId?: string
  ): Promise<AccountProfile | null>;
  syncAccountByIdFromRemote?(
    userId: string,
    seasonId?: string
  ): Promise<AccountProfile | null>;
  syncSessionFromRemote?(
    tokenHash: string,
    seasonId?: string
  ): Promise<Session | null>;
  syncGuestFromRemote?(guestTokenHash: string): Promise<GuestProgress | null>;
  close(): void | Promise<void>;
}

function cloneDeep<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function parseJsonArray(raw: unknown, fallback: string[] = []): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item));
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item));
      }
    } catch {
      return [...fallback];
    }
  }
  return [...fallback];
}

export function mergeBatchRewardParams(
  batches: BatchRewardParams[]
): BatchRewardParams[] {
  if (batches.length <= 1) return batches;

  const bySeason = new Map<
    string,
    {
      users: Map<string, UserRewardDelta>;
      guests: Map<string, GuestRewardDelta>;
      nowMs: number;
    }
  >();

  for (const batch of batches) {
    let group = bySeason.get(batch.seasonId);
    if (!group) {
      group = {
        users: new Map(),
        guests: new Map(),
        nowMs: batch.nowMs,
      };
      bySeason.set(batch.seasonId, group);
    } else if (batch.nowMs > group.nowMs) {
      group.nowMs = batch.nowMs;
    }

    for (const u of batch.users) {
      const existing = group.users.get(u.userId);
      if (existing) {
        existing.bossTokens += u.bossTokens;
        existing.seasonXp += u.seasonXp;
        existing.bossKills += u.bossKills;
      } else {
        group.users.set(u.userId, { ...u });
      }
    }

    for (const g of batch.guests) {
      const existing = group.guests.get(g.guestTokenHash);
      if (existing) {
        existing.bossTokens += g.bossTokens;
        existing.seasonXp += g.seasonXp;
      } else {
        group.guests.set(g.guestTokenHash, { ...g });
      }
    }
  }

  const merged: BatchRewardParams[] = [];
  for (const [seasonId, group] of bySeason.entries()) {
    merged.push({
      seasonId,
      nowMs: group.nowMs,
      users: Array.from(group.users.values()),
      guests: Array.from(group.guests.values()),
    });
  }
  return merged;
}

export interface WriteBehindQueueOptions {
  maxRetries?: number;
  retryBaseDelayMs?: number;
  onError?: (err: unknown) => void;
}

type QueuedEntry =
  | { kind: 'task'; execute: () => void | Promise<void> }
  | {
      kind: 'reward_batch';
      batch: BatchRewardParams;
      executor: (batch: BatchRewardParams) => void | Promise<void>;
    };

export class WriteBehindQueue {
  private queue: QueuedEntry[] = [];
  private flushing: Promise<void> | null = null;
  private scheduled = false;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly onError?: (err: unknown) => void;

  constructor(options: WriteBehindQueueOptions = {}) {
    this.maxRetries = options.maxRetries ?? 3;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 15;
    this.onError = options.onError;
  }

  public get pendingCount(): number {
    return this.queue.length + (this.flushing ? 1 : 0);
  }

  public enqueue(execute: () => void | Promise<void>): void {
    this.queue.push({ kind: 'task', execute });
    this.scheduleFlush();
  }

  public enqueueRewardBatch(
    batch: BatchRewardParams,
    executor: (mergedBatch: BatchRewardParams) => void | Promise<void>
  ): void {
    if (batch.users.length === 0 && batch.guests.length === 0) return;

    const last = this.queue[this.queue.length - 1];
    if (
      last &&
      last.kind === 'reward_batch' &&
      last.batch.seasonId === batch.seasonId &&
      last.executor === executor
    ) {
      const [merged] = mergeBatchRewardParams([last.batch, batch]);
      last.batch = merged;
    } else {
      this.queue.push({
        kind: 'reward_batch',
        batch: cloneDeep(batch),
        executor,
      });
    }
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.scheduled || this.flushing) return;
    this.scheduled = true;
    setImmediate(() => {
      this.scheduled = false;
      void this.processQueue();
    });
  }

  private async processQueue(): Promise<void> {
    if (this.flushing) {
      return this.flushing;
    }

    const run = async () => {
      while (this.queue.length > 0) {
        const entry = this.queue.shift()!;
        if (entry.kind === 'reward_batch') {
          const batchesToMerge: BatchRewardParams[] = [entry.batch];
          while (
            this.queue.length > 0 &&
            this.queue[0].kind === 'reward_batch' &&
            this.queue[0].executor === entry.executor
          ) {
            const next = this.queue.shift() as Extract<
              QueuedEntry,
              { kind: 'reward_batch' }
            >;
            batchesToMerge.push(next.batch);
          }
          const mergedBatches = mergeBatchRewardParams(batchesToMerge);
          for (const merged of mergedBatches) {
            await this.executeWithRetry(() => entry.executor(merged));
          }
        } else {
          await this.executeWithRetry(entry.execute);
        }
      }
    };

    this.flushing = run().finally(() => {
      this.flushing = null;
      if (this.queue.length > 0) {
        this.scheduleFlush();
      }
    });

    return this.flushing;
  }

  private async executeWithRetry(
    fn: () => void | Promise<void>
  ): Promise<void> {
    let attempt = 0;
    while (true) {
      try {
        await fn();
        return;
      } catch (err) {
        attempt++;
        if (attempt > this.maxRetries) {
          if (this.onError) {
            this.onError(err);
          } else {
            console.error('[WriteBehindQueue] Failed after retries:', err);
          }
          return;
        }
        const delayMs = this.retryBaseDelayMs * Math.pow(2, attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  public async flush(): Promise<void> {
    while (this.queue.length > 0 || this.flushing) {
      if (this.flushing) {
        await this.flushing;
      }
      if (this.queue.length > 0) {
        await this.processQueue();
      }
    }
  }
}

export class InMemoryStorageRepository implements IStorageRepository {
  private accounts = new Map<string, AccountProfile>();
  private seasonProgress = new Map<string, SeasonProgress>();
  private guestProgress = new Map<string, GuestProgress>();
  private sessions = new Map<string, Session>();
  private paymentEvents = new Map<string, ProcessedPaymentEvent>();

  public transaction<T>(fn: () => T): T {
    const snapAccounts = new Map(
      Array.from(this.accounts.entries()).map(([k, v]) => [k, cloneDeep(v)])
    );
    const snapSeason = new Map(
      Array.from(this.seasonProgress.entries()).map(([k, v]) => [
        k,
        cloneDeep(v),
      ])
    );
    const snapGuest = new Map(
      Array.from(this.guestProgress.entries()).map(([k, v]) => [
        k,
        cloneDeep(v),
      ])
    );
    const snapSessions = new Map(
      Array.from(this.sessions.entries()).map(([k, v]) => [k, cloneDeep(v)])
    );
    const snapPayment = new Map(
      Array.from(this.paymentEvents.entries()).map(([k, v]) => [
        k,
        cloneDeep(v),
      ])
    );

    try {
      return fn();
    } catch (err) {
      this.accounts = snapAccounts;
      this.seasonProgress = snapSeason;
      this.guestProgress = snapGuest;
      this.sessions = snapSessions;
      this.paymentEvents = snapPayment;
      throw err;
    }
  }

  public putAccountSnapshot(profile: AccountProfile): void {
    this.accounts.set(profile.id, cloneDeep(profile));
  }

  public createAccount(profile: AccountProfile): AccountProfile {
    const existing = this.getAccountByUsername(profile.username);
    if (existing) {
      throw new Error(
        `Account with username '${profile.username}' already exists.`
      );
    }
    const cloned = cloneDeep(profile);
    this.accounts.set(cloned.id, cloned);
    return cloneDeep(cloned);
  }

  public getAccountById(id: string): AccountProfile | null {
    const acc = this.accounts.get(id);
    return acc ? cloneDeep(acc) : null;
  }

  public getAccountByUsername(username: string): AccountProfile | null {
    const lower = username.toLowerCase();
    for (const acc of this.accounts.values()) {
      if (acc.username.toLowerCase() === lower) {
        return cloneDeep(acc);
      }
    }
    return null;
  }

  public updateAccount(profile: AccountProfile): void {
    if (!this.accounts.has(profile.id)) {
      throw new Error(`Account ${profile.id} not found.`);
    }
    this.accounts.set(profile.id, cloneDeep(profile));
  }

  public getSeasonProgress(userId: string, seasonId: string): SeasonProgress {
    const key = `${userId}:${seasonId}`;
    const sp = this.seasonProgress.get(key);
    if (sp) {
      return cloneDeep(sp);
    }
    return {
      userId,
      seasonId,
      seasonXp: 0,
      hasPremiumPass: false,
      claimedPassTiers: [],
    };
  }

  public saveSeasonProgress(progress: SeasonProgress): void {
    const key = `${progress.userId}:${progress.seasonId}`;
    this.seasonProgress.set(key, cloneDeep(progress));
  }

  public getGuestProgress(guestTokenHash: string): GuestProgress | null {
    const gp = this.guestProgress.get(guestTokenHash);
    return gp ? cloneDeep(gp) : null;
  }

  public upsertGuestProgress(progress: GuestProgress): void {
    this.guestProgress.set(progress.guestTokenHash, cloneDeep(progress));
  }

  public deleteExpiredGuests(olderThanMs: number): number {
    const cutoff =
      olderThanMs > 1_000_000_000 ? olderThanMs : Date.now() - olderThanMs;
    let count = 0;
    for (const [hash, gp] of Array.from(this.guestProgress.entries())) {
      if (gp.lastSeenAt < cutoff) {
        this.guestProgress.delete(hash);
        count++;
      }
    }
    return count;
  }

  public createSession(session: Session): void {
    this.sessions.set(session.tokenHash, cloneDeep(session));
  }

  public getSession(tokenHash: string): Session | null {
    const sess = this.sessions.get(tokenHash);
    return sess ? cloneDeep(sess) : null;
  }

  public deleteSession(tokenHash: string): void {
    this.sessions.delete(tokenHash);
  }

  public deleteExpiredSessions(nowMs: number): number {
    let count = 0;
    for (const [hash, sess] of Array.from(this.sessions.entries())) {
      if (sess.expiresAt <= nowMs) {
        this.sessions.delete(hash);
        count++;
      }
    }
    return count;
  }

  public hasProcessedPaymentEvent(eventId: string): boolean {
    return this.paymentEvents.has(eventId);
  }

  public recordProcessedPaymentEvent(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number
  ): void {
    this.paymentEvents.set(eventId, {
      eventId,
      userId,
      gemsAdded,
      createdAt,
    });
  }

  public grantBossKillRewardsBatch(params: BatchRewardParams): void {
    this.transaction(() => {
      for (const u of params.users) {
        const acc = this.accounts.get(u.userId);
        if (!acc) continue;
        acc.bossTokens += u.bossTokens;
        acc.totalBossKills += u.bossKills;

        const key = `${u.userId}:${params.seasonId}`;
        const existingSp = this.seasonProgress.get(key);
        if (existingSp) {
          existingSp.seasonXp += u.seasonXp;
        } else {
          this.seasonProgress.set(key, {
            userId: u.userId,
            seasonId: params.seasonId,
            seasonXp: u.seasonXp,
            hasPremiumPass: false,
            claimedPassTiers: [],
          });
        }
      }

      for (const g of params.guests) {
        const existingGuest = this.guestProgress.get(g.guestTokenHash);
        if (!existingGuest) {
          this.guestProgress.set(g.guestTokenHash, {
            guestTokenHash: g.guestTokenHash,
            bossTokens: g.bossTokens,
            seasonXp: g.seasonXp,
            lastSeenAt: params.nowMs,
            claimedByUserId: null,
          });
        } else if (!existingGuest.claimedByUserId) {
          existingGuest.bossTokens += g.bossTokens;
          existingGuest.seasonXp += g.seasonXp;
          existingGuest.lastSeenAt = Math.max(
            existingGuest.lastSeenAt,
            params.nowMs
          );
        }
      }
    });
  }

  public close(): void {
    this.accounts.clear();
    this.seasonProgress.clear();
    this.guestProgress.clear();
    this.sessions.clear();
    this.paymentEvents.clear();
  }
}

export class SqliteStorageRepository implements IStorageRepository {
  private db: DatabaseSync;
  private txDepth = 0;
  private stmtCache = new Map<string, StatementSync>();

  constructor(dbPath: string = 'data/game.db') {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);

    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');

    this.initSchema();
  }

  private prepare(sql: string): StatementSync {
    let stmt = this.stmtCache.get(sql);
    if (!stmt) {
      stmt = this.db.prepare(sql);
      this.stmtCache.set(sql, stmt);
    }
    return stmt;
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        username_lower TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        boss_tokens INTEGER NOT NULL DEFAULT 0,
        premium_gems INTEGER NOT NULL DEFAULT 0,
        total_boss_kills INTEGER NOT NULL DEFAULT 0,
        owned_cosmetics TEXT NOT NULL DEFAULT '[]',
        equipped_skin TEXT NOT NULL DEFAULT 'default',
        equipped_trail TEXT NOT NULL DEFAULT 'none',
        active_boosts TEXT NOT NULL DEFAULT '[]'
      );

      CREATE TABLE IF NOT EXISTS season_progress (
        user_id TEXT NOT NULL,
        season_id TEXT NOT NULL,
        season_xp INTEGER NOT NULL DEFAULT 0,
        has_premium_pass INTEGER NOT NULL DEFAULT 0,
        claimed_pass_tiers TEXT NOT NULL DEFAULT '[]',
        PRIMARY KEY (user_id, season_id),
        FOREIGN KEY (user_id) REFERENCES accounts(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS guest_progress (
        guest_token_hash TEXT PRIMARY KEY,
        boss_tokens INTEGER NOT NULL DEFAULT 0,
        season_xp INTEGER NOT NULL DEFAULT 0,
        last_seen_at INTEGER NOT NULL,
        claimed_by_user_id TEXT DEFAULT NULL
      );

      CREATE INDEX IF NOT EXISTS guest_progress_last_seen_at_idx
        ON guest_progress(last_seen_at);

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES accounts(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS sessions_user_id_idx
        ON sessions(user_id);

      CREATE INDEX IF NOT EXISTS sessions_expires_at_idx
        ON sessions(expires_at);

      CREATE TABLE IF NOT EXISTS payment_events (
        event_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        gems_added INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
  }

  public transaction<T>(fn: () => T): T {
    if (this.txDepth === 0) {
      this.db.exec('BEGIN IMMEDIATE');
    } else {
      this.db.exec(`SAVEPOINT sp_${this.txDepth}`);
    }
    this.txDepth++;

    try {
      const res = fn();
      this.txDepth--;
      if (this.txDepth === 0) {
        this.db.exec('COMMIT');
      } else {
        this.db.exec(`RELEASE SAVEPOINT sp_${this.txDepth}`);
      }
      return res;
    } catch (err) {
      this.txDepth--;
      if (this.txDepth === 0) {
        this.db.exec('ROLLBACK');
      } else {
        this.db.exec(`ROLLBACK TO SAVEPOINT sp_${this.txDepth}`);
      }
      throw err;
    }
  }

  public createAccount(profile: AccountProfile): AccountProfile {
    const stmt = this.prepare(`
      INSERT INTO accounts (
        id, username, username_lower, password_hash,
        boss_tokens, premium_gems, total_boss_kills,
        owned_cosmetics, equipped_skin, equipped_trail, active_boosts
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      profile.id,
      profile.username,
      profile.username.toLowerCase(),
      profile.passwordHash,
      profile.bossTokens,
      profile.premiumGems,
      profile.totalBossKills,
      JSON.stringify(profile.ownedCosmetics),
      profile.equippedSkin,
      profile.equippedTrail,
      JSON.stringify(profile.activeBoosts)
    );

    return cloneDeep(profile);
  }

  public getAccountById(id: string): AccountProfile | null {
    const stmt = this.prepare('SELECT * FROM accounts WHERE id = ?');
    const row = stmt.get(id) as Record<string, any> | undefined;
    if (!row) return null;
    return this.mapAccountRow(row);
  }

  public getAccountByUsername(username: string): AccountProfile | null {
    const stmt = this.prepare(
      'SELECT * FROM accounts WHERE username_lower = ?'
    );
    const row = stmt.get(username.toLowerCase()) as
      | Record<string, any>
      | undefined;
    if (!row) return null;
    return this.mapAccountRow(row);
  }

  public updateAccount(profile: AccountProfile): void {
    const stmt = this.prepare(`
      UPDATE accounts SET
        username = ?,
        username_lower = ?,
        password_hash = ?,
        boss_tokens = ?,
        premium_gems = ?,
        total_boss_kills = ?,
        owned_cosmetics = ?,
        equipped_skin = ?,
        equipped_trail = ?,
        active_boosts = ?
      WHERE id = ?
    `);

    stmt.run(
      profile.username,
      profile.username.toLowerCase(),
      profile.passwordHash,
      profile.bossTokens,
      profile.premiumGems,
      profile.totalBossKills,
      JSON.stringify(profile.ownedCosmetics),
      profile.equippedSkin,
      profile.equippedTrail,
      JSON.stringify(profile.activeBoosts),
      profile.id
    );
  }

  public getSeasonProgress(userId: string, seasonId: string): SeasonProgress {
    const stmt = this.prepare(
      'SELECT * FROM season_progress WHERE user_id = ? AND season_id = ?'
    );
    const row = stmt.get(userId, seasonId) as Record<string, any> | undefined;
    if (!row) {
      return {
        userId,
        seasonId,
        seasonXp: 0,
        hasPremiumPass: false,
        claimedPassTiers: [],
      };
    }

    return {
      userId: row.user_id,
      seasonId: row.season_id,
      seasonXp: Number(row.season_xp),
      hasPremiumPass: Boolean(row.has_premium_pass),
      claimedPassTiers: JSON.parse(row.claimed_pass_tiers as string),
    };
  }

  public saveSeasonProgress(progress: SeasonProgress): void {
    const stmt = this.prepare(`
      INSERT INTO season_progress (
        user_id, season_id, season_xp, has_premium_pass, claimed_pass_tiers
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, season_id) DO UPDATE SET
        season_xp = excluded.season_xp,
        has_premium_pass = excluded.has_premium_pass,
        claimed_pass_tiers = excluded.claimed_pass_tiers
    `);

    stmt.run(
      progress.userId,
      progress.seasonId,
      progress.seasonXp,
      progress.hasPremiumPass ? 1 : 0,
      JSON.stringify(progress.claimedPassTiers)
    );
  }

  public getGuestProgress(guestTokenHash: string): GuestProgress | null {
    const stmt = this.prepare(
      'SELECT * FROM guest_progress WHERE guest_token_hash = ?'
    );
    const row = stmt.get(guestTokenHash) as Record<string, any> | undefined;
    if (!row) return null;

    return {
      guestTokenHash: row.guest_token_hash,
      bossTokens: Number(row.boss_tokens),
      seasonXp: Number(row.season_xp),
      lastSeenAt: Number(row.last_seen_at),
      claimedByUserId: row.claimed_by_user_id ?? null,
    };
  }

  public upsertGuestProgress(progress: GuestProgress): void {
    const stmt = this.prepare(`
      INSERT INTO guest_progress (
        guest_token_hash, boss_tokens, season_xp, last_seen_at, claimed_by_user_id
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(guest_token_hash) DO UPDATE SET
        boss_tokens = excluded.boss_tokens,
        season_xp = excluded.season_xp,
        last_seen_at = excluded.last_seen_at,
        claimed_by_user_id = excluded.claimed_by_user_id
    `);

    stmt.run(
      progress.guestTokenHash,
      progress.bossTokens,
      progress.seasonXp,
      progress.lastSeenAt,
      progress.claimedByUserId
    );
  }

  public deleteExpiredGuests(olderThanMs: number): number {
    const cutoff =
      olderThanMs > 1_000_000_000 ? olderThanMs : Date.now() - olderThanMs;
    const stmt = this.prepare(
      'DELETE FROM guest_progress WHERE last_seen_at < ?'
    );
    const result = stmt.run(cutoff);
    return Number(result.changes);
  }

  public createSession(session: Session): void {
    const stmt = this.prepare(`
      INSERT INTO sessions (token_hash, user_id, expires_at)
      VALUES (?, ?, ?)
      ON CONFLICT(token_hash) DO UPDATE SET
        user_id = excluded.user_id,
        expires_at = excluded.expires_at
    `);

    stmt.run(session.tokenHash, session.userId, session.expiresAt);
  }

  public getSession(tokenHash: string): Session | null {
    const stmt = this.prepare('SELECT * FROM sessions WHERE token_hash = ?');
    const row = stmt.get(tokenHash) as Record<string, any> | undefined;
    if (!row) return null;

    return {
      tokenHash: row.token_hash,
      userId: row.user_id,
      expiresAt: Number(row.expires_at),
    };
  }

  public deleteSession(tokenHash: string): void {
    const stmt = this.prepare('DELETE FROM sessions WHERE token_hash = ?');
    stmt.run(tokenHash);
  }

  public deleteExpiredSessions(nowMs: number): number {
    const stmt = this.prepare('DELETE FROM sessions WHERE expires_at <= ?');
    const result = stmt.run(nowMs);
    return Number(result.changes);
  }

  public hasProcessedPaymentEvent(eventId: string): boolean {
    const stmt = this.prepare(
      'SELECT 1 FROM payment_events WHERE event_id = ?'
    );
    const row = stmt.get(eventId);
    return row !== undefined;
  }

  public recordProcessedPaymentEvent(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number
  ): void {
    const stmt = this.prepare(`
      INSERT INTO payment_events (event_id, user_id, gems_added, created_at)
      VALUES (?, ?, ?, ?)
    `);
    stmt.run(eventId, userId, gemsAdded, createdAt);
  }

  public grantBossKillRewardsBatch(params: BatchRewardParams): void {
    if (params.users.length === 0 && params.guests.length === 0) return;

    const updateAccStmt = this.prepare(`
      UPDATE accounts
      SET boss_tokens = boss_tokens + ?,
          total_boss_kills = total_boss_kills + ?
      WHERE id = ?
    `);

    const upsertSeasonStmt = this.prepare(`
      INSERT INTO season_progress (
        user_id, season_id, season_xp, has_premium_pass, claimed_pass_tiers
      ) VALUES (?, ?, ?, 0, '[]')
      ON CONFLICT(user_id, season_id) DO UPDATE SET
        season_xp = season_progress.season_xp + excluded.season_xp
    `);

    const upsertGuestStmt = this.prepare(`
      INSERT INTO guest_progress (
        guest_token_hash, boss_tokens, season_xp, last_seen_at, claimed_by_user_id
      ) VALUES (?, ?, ?, ?, NULL)
      ON CONFLICT(guest_token_hash) DO UPDATE SET
        boss_tokens = CASE
          WHEN guest_progress.claimed_by_user_id IS NULL
          THEN guest_progress.boss_tokens + excluded.boss_tokens
          ELSE guest_progress.boss_tokens
        END,
        season_xp = CASE
          WHEN guest_progress.claimed_by_user_id IS NULL
          THEN guest_progress.season_xp + excluded.season_xp
          ELSE guest_progress.season_xp
        END,
        last_seen_at = CASE
          WHEN guest_progress.claimed_by_user_id IS NULL
          THEN MAX(guest_progress.last_seen_at, excluded.last_seen_at)
          ELSE guest_progress.last_seen_at
        END
    `);

    this.transaction(() => {
      for (const u of params.users) {
        const res = updateAccStmt.run(u.bossTokens, u.bossKills, u.userId);
        if (Number(res.changes) > 0 && u.seasonXp > 0) {
          upsertSeasonStmt.run(u.userId, params.seasonId, u.seasonXp);
        }
      }

      for (const g of params.guests) {
        upsertGuestStmt.run(
          g.guestTokenHash,
          g.bossTokens,
          g.seasonXp,
          params.nowMs
        );
      }
    });
  }

  public close(): void {
    this.stmtCache.clear();
    this.db.close();
  }

  private mapAccountRow(row: Record<string, any>): AccountProfile {
    return {
      id: row.id,
      username: row.username,
      passwordHash: row.password_hash,
      bossTokens: Number(row.boss_tokens),
      premiumGems: Number(row.premium_gems),
      totalBossKills: Number(row.total_boss_kills),
      ownedCosmetics: parseJsonArray(row.owned_cosmetics),
      equippedSkin: row.equipped_skin,
      equippedTrail: row.equipped_trail,
      activeBoosts: parseJsonArray(row.active_boosts),
    };
  }
}

export abstract class BaseWriteBehindStorageRepository
  implements IStorageRepository
{
  protected readonly cache = new InMemoryStorageRepository();
  public readonly writeQueue: WriteBehindQueue;
  private txDepth = 0;
  private stagedOps: Array<() => void> = [];

  constructor(queueOptions?: WriteBehindQueueOptions) {
    this.writeQueue = new WriteBehindQueue(queueOptions);
  }

  protected enqueueOp(op: () => void | Promise<void>): void {
    if (this.txDepth > 0) {
      this.stagedOps.push(() => this.writeQueue.enqueue(op));
    } else {
      this.writeQueue.enqueue(op);
    }
  }

  protected enqueueBatchRewardOp(
    batch: BatchRewardParams,
    executor: (merged: BatchRewardParams) => void | Promise<void>
  ): void {
    if (this.txDepth > 0) {
      const cloned = cloneDeep(batch);
      this.stagedOps.push(() =>
        this.writeQueue.enqueueRewardBatch(cloned, executor)
      );
    } else {
      this.writeQueue.enqueueRewardBatch(batch, executor);
    }
  }

  public transaction<T>(fn: () => T): T {
    const prevStagedLen = this.stagedOps.length;
    this.txDepth++;
    try {
      const result = this.cache.transaction(fn);
      this.txDepth--;
      if (this.txDepth === 0 && this.stagedOps.length > 0) {
        const opsToCommit = this.stagedOps.splice(0, this.stagedOps.length);
        for (const commitOp of opsToCommit) {
          commitOp();
        }
      }
      return result;
    } catch (err) {
      this.txDepth--;
      this.stagedOps.length = prevStagedLen;
      throw err;
    }
  }

  public createAccount(profile: AccountProfile): AccountProfile {
    const created = this.cache.createAccount(profile);
    const snapshot = cloneDeep(created);
    this.enqueueOp(() => this.persistCreateAccount(snapshot));
    return created;
  }

  public getAccountById(id: string): AccountProfile | null {
    return this.cache.getAccountById(id);
  }

  public getAccountByUsername(username: string): AccountProfile | null {
    return this.cache.getAccountByUsername(username);
  }

  public updateAccount(profile: AccountProfile): void {
    this.cache.updateAccount(profile);
    const snapshot = cloneDeep(profile);
    this.enqueueOp(() => this.persistUpdateAccount(snapshot));
  }

  public getSeasonProgress(userId: string, seasonId: string): SeasonProgress {
    return this.cache.getSeasonProgress(userId, seasonId);
  }

  public saveSeasonProgress(progress: SeasonProgress): void {
    this.cache.saveSeasonProgress(progress);
    const snapshot = cloneDeep(progress);
    this.enqueueOp(() => this.persistSaveSeasonProgress(snapshot));
  }

  public getGuestProgress(guestTokenHash: string): GuestProgress | null {
    return this.cache.getGuestProgress(guestTokenHash);
  }

  public upsertGuestProgress(progress: GuestProgress): void {
    this.cache.upsertGuestProgress(progress);
    const snapshot = cloneDeep(progress);
    this.enqueueOp(() => this.persistUpsertGuestProgress(snapshot));
  }

  public deleteExpiredGuests(olderThanMs: number): number {
    const deleted = this.cache.deleteExpiredGuests(olderThanMs);
    const cutoff =
      olderThanMs > 1_000_000_000 ? olderThanMs : Date.now() - olderThanMs;
    this.enqueueOp(() => this.persistDeleteExpiredGuests(cutoff));
    return deleted;
  }

  public createSession(session: Session): void {
    this.cache.createSession(session);
    const snapshot = cloneDeep(session);
    this.enqueueOp(() => this.persistCreateSession(snapshot));
  }

  public getSession(tokenHash: string): Session | null {
    return this.cache.getSession(tokenHash);
  }

  public deleteSession(tokenHash: string): void {
    this.cache.deleteSession(tokenHash);
    this.enqueueOp(() => this.persistDeleteSession(tokenHash));
  }

  public deleteExpiredSessions(nowMs: number): number {
    const deleted = this.cache.deleteExpiredSessions(nowMs);
    this.enqueueOp(() => this.persistDeleteExpiredSessions(nowMs));
    return deleted;
  }

  public hasProcessedPaymentEvent(eventId: string): boolean {
    return this.cache.hasProcessedPaymentEvent(eventId);
  }

  public recordProcessedPaymentEvent(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number
  ): void {
    this.cache.recordProcessedPaymentEvent(
      eventId,
      userId,
      gemsAdded,
      createdAt
    );
    this.enqueueOp(() =>
      this.persistRecordPaymentEvent({ eventId, userId, gemsAdded, createdAt })
    );
  }

  public grantBossKillRewardsBatch(params: BatchRewardParams): void {
    if (params.users.length === 0 && params.guests.length === 0) return;
    this.cache.grantBossKillRewardsBatch(params);
    this.enqueueBatchRewardOp(params, (merged) =>
      this.persistGrantBossKillRewardsBatch(merged)
    );
  }

  public async flush(): Promise<void> {
    await this.writeQueue.flush();
  }

  protected abstract persistCreateAccount(
    profile: AccountProfile
  ): void | Promise<void>;
  protected abstract persistUpdateAccount(
    profile: AccountProfile
  ): void | Promise<void>;
  protected abstract persistSaveSeasonProgress(
    progress: SeasonProgress
  ): void | Promise<void>;
  protected abstract persistUpsertGuestProgress(
    progress: GuestProgress
  ): void | Promise<void>;
  protected abstract persistDeleteExpiredGuests(
    cutoffMs: number
  ): void | Promise<void>;
  protected abstract persistCreateSession(
    session: Session
  ): void | Promise<void>;
  protected abstract persistDeleteSession(
    tokenHash: string
  ): void | Promise<void>;
  protected abstract persistDeleteExpiredSessions(
    nowMs: number
  ): void | Promise<void>;
  protected abstract persistRecordPaymentEvent(
    event: ProcessedPaymentEvent
  ): void | Promise<void>;
  protected abstract persistGrantBossKillRewardsBatch(
    params: BatchRewardParams
  ): void | Promise<void>;

  public abstract close(): void | Promise<void>;
}

export class WriteBehindStorageRepository extends BaseWriteBehindStorageRepository {
  constructor(
    private readonly backingRepo: IStorageRepository,
    queueOptions?: WriteBehindQueueOptions
  ) {
    super(queueOptions);
  }

  protected persistCreateAccount(
    profile: AccountProfile
  ): void | Promise<void> {
    this.backingRepo.createAccount(profile);
  }

  protected persistUpdateAccount(
    profile: AccountProfile
  ): void | Promise<void> {
    this.backingRepo.updateAccount(profile);
  }

  protected persistSaveSeasonProgress(
    progress: SeasonProgress
  ): void | Promise<void> {
    this.backingRepo.saveSeasonProgress(progress);
  }

  protected persistUpsertGuestProgress(
    progress: GuestProgress
  ): void | Promise<void> {
    this.backingRepo.upsertGuestProgress(progress);
  }

  protected persistDeleteExpiredGuests(cutoffMs: number): void | Promise<void> {
    this.backingRepo.deleteExpiredGuests(cutoffMs);
  }

  protected persistCreateSession(session: Session): void | Promise<void> {
    this.backingRepo.createSession(session);
  }

  protected persistDeleteSession(tokenHash: string): void | Promise<void> {
    this.backingRepo.deleteSession(tokenHash);
  }

  protected persistDeleteExpiredSessions(nowMs: number): void | Promise<void> {
    this.backingRepo.deleteExpiredSessions(nowMs);
  }

  protected persistRecordPaymentEvent(
    event: ProcessedPaymentEvent
  ): void | Promise<void> {
    this.backingRepo.recordProcessedPaymentEvent(
      event.eventId,
      event.userId,
      event.gemsAdded,
      event.createdAt
    );
  }

  protected persistGrantBossKillRewardsBatch(
    params: BatchRewardParams
  ): void | Promise<void> {
    if (this.backingRepo.grantBossKillRewardsBatch) {
      this.backingRepo.grantBossKillRewardsBatch(params);
      return;
    }
    this.backingRepo.transaction(() => {
      for (const u of params.users) {
        const acc = this.backingRepo.getAccountById(u.userId);
        if (acc) {
          acc.bossTokens += u.bossTokens;
          acc.totalBossKills += u.bossKills;
          this.backingRepo.updateAccount(acc);

          const sp = this.backingRepo.getSeasonProgress(
            u.userId,
            params.seasonId
          );
          sp.seasonXp += u.seasonXp;
          this.backingRepo.saveSeasonProgress(sp);
        }
      }
      for (const g of params.guests) {
        let gp = this.backingRepo.getGuestProgress(g.guestTokenHash);
        if (!gp) {
          gp = {
            guestTokenHash: g.guestTokenHash,
            bossTokens: 0,
            seasonXp: 0,
            lastSeenAt: params.nowMs,
            claimedByUserId: null,
          };
        }
        if (!gp.claimedByUserId) {
          gp.bossTokens += g.bossTokens;
          gp.seasonXp += g.seasonXp;
          gp.lastSeenAt = Math.max(gp.lastSeenAt, params.nowMs);
          this.backingRepo.upsertGuestProgress(gp);
        }
      }
    });
  }

  public async close(): Promise<void> {
    await this.flush();
    this.cache.close();
    await this.backingRepo.close();
  }
}

export interface ResolvedPostgresUrlConfig {
  connectionUrl: string;
  isTransactionPooler: boolean;
  isSupabaseHost: boolean;
}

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

export interface PostgresStorageRepositoryOptions
  extends WriteBehindQueueOptions {
  connectionUrl?: string;
  password?: string;
  sqlClient?: postgres.Sql;
  maxConnections?: number;
  idleTimeoutSec?: number;
  connectTimeoutSec?: number;
}

export class PostgresStorageRepository extends BaseWriteBehindStorageRepository {
  public readonly sql: postgres.Sql;
  private initialized = false;

  constructor(options: PostgresStorageRepositoryOptions = {}) {
    super(options);

    if (options.sqlClient) {
      this.sql = options.sqlClient;
    } else {
      const resolved = resolvePostgresConnectionConfig(
        options.connectionUrl,
        options.password
      );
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

  public async init(): Promise<void> {
    if (this.initialized) return;
    await this.initSchema();
    await this.hydrate();
    this.initialized = true;
  }

  public async initSchema(): Promise<void> {
    await this.sql.unsafe(`
      create table if not exists public.accounts (
        id text primary key,
        username text not null,
        username_lower text not null unique,
        password_hash text not null,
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

      create table if not exists public.sessions (
        token_hash text primary key,
        user_id text not null references public.accounts(id) on delete cascade,
        expires_at bigint not null
      );

      create index if not exists sessions_user_id_idx
        on public.sessions (user_id);

      create index if not exists sessions_expires_at_idx
        on public.sessions (expires_at);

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
      alter table public.sessions enable row level security;
      alter table public.payment_events enable row level security;
    `);
  }

  public async hydrate(nowMs = Date.now()): Promise<void> {
    // Avoid Promise.all: Postgres.js pipelines concurrent queries on a single connection,
    // which deadlocks/hangs when communicating with Supavisor / PgBouncer in transaction pooling mode.
    const accounts = await this.sql`select * from public.accounts`;
    const seasons = await this.sql`select * from public.season_progress`;
    const guests = await this.sql`select * from public.guest_progress`;
    const sessions =
      await this.sql`select * from public.sessions where expires_at > ${nowMs}`;
    const payments = await this.sql`select * from public.payment_events`;

    for (const row of accounts) {
      this.cache.putAccountSnapshot(this.mapAccountRow(row));
    }
    for (const row of seasons) {
      this.cache.saveSeasonProgress(this.mapSeasonRow(row));
    }
    for (const row of guests) {
      this.cache.upsertGuestProgress(this.mapGuestRow(row));
    }
    for (const row of sessions) {
      this.cache.createSession(this.mapSessionRow(row));
    }
    for (const row of payments) {
      this.cache.recordProcessedPaymentEvent(
        String(row.event_id),
        String(row.user_id),
        Number(row.gems_added),
        Number(row.created_at)
      );
    }
  }

  public async syncAccountByUsernameFromRemote(
    username: string,
    seasonId?: string
  ): Promise<AccountProfile | null> {
    await this.flush();
    const lower = username.toLowerCase();
    const rows =
      await this.sql`select * from public.accounts where username_lower = ${lower} limit 1`;
    if (rows.length === 0) return null;

    const acc = this.mapAccountRow(rows[0]);
    this.cache.putAccountSnapshot(acc);

    if (seasonId) {
      const spRows =
        await this.sql`select * from public.season_progress where user_id = ${acc.id} and season_id = ${seasonId} limit 1`;
      if (spRows.length > 0) {
        this.cache.saveSeasonProgress(this.mapSeasonRow(spRows[0]));
      }
    }
    return acc;
  }

  public async syncAccountByIdFromRemote(
    userId: string,
    seasonId?: string
  ): Promise<AccountProfile | null> {
    await this.flush();
    const rows =
      await this.sql`select * from public.accounts where id = ${userId} limit 1`;
    if (rows.length === 0) return null;

    const acc = this.mapAccountRow(rows[0]);
    this.cache.putAccountSnapshot(acc);

    if (seasonId) {
      const spRows =
        await this.sql`select * from public.season_progress where user_id = ${userId} and season_id = ${seasonId} limit 1`;
      if (spRows.length > 0) {
        this.cache.saveSeasonProgress(this.mapSeasonRow(spRows[0]));
      }
    }
    return acc;
  }

  public async syncSessionFromRemote(
    tokenHash: string,
    seasonId?: string
  ): Promise<Session | null> {
    await this.flush();
    const rows =
      await this.sql`select * from public.sessions where token_hash = ${tokenHash} limit 1`;
    if (rows.length === 0) return null;

    const sess = this.mapSessionRow(rows[0]);
    this.cache.createSession(sess);
    await this.syncAccountByIdFromRemote(sess.userId, seasonId);
    return sess;
  }

  public async syncGuestFromRemote(
    guestTokenHash: string
  ): Promise<GuestProgress | null> {
    await this.flush();
    const rows =
      await this.sql`select * from public.guest_progress where guest_token_hash = ${guestTokenHash} limit 1`;
    if (rows.length === 0) return null;

    const gp = this.mapGuestRow(rows[0]);
    this.cache.upsertGuestProgress(gp);
    return gp;
  }

  protected async persistCreateAccount(profile: AccountProfile): Promise<void> {
    await this.persistUpsertAccount(profile);
  }

  protected async persistUpdateAccount(profile: AccountProfile): Promise<void> {
    await this.persistUpsertAccount(profile);
  }

  private async persistUpsertAccount(profile: AccountProfile): Promise<void> {
    await this.sql`
      insert into public.accounts (
        id, username, username_lower, password_hash,
        boss_tokens, premium_gems, total_boss_kills,
        owned_cosmetics, equipped_skin, equipped_trail, active_boosts
      ) values (
        ${profile.id},
        ${profile.username},
        ${profile.username.toLowerCase()},
        ${profile.passwordHash},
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
        password_hash = excluded.password_hash,
        boss_tokens = excluded.boss_tokens,
        premium_gems = excluded.premium_gems,
        total_boss_kills = excluded.total_boss_kills,
        owned_cosmetics = excluded.owned_cosmetics,
        equipped_skin = excluded.equipped_skin,
        equipped_trail = excluded.equipped_trail,
        active_boosts = excluded.active_boosts
    `;
  }

  protected async persistSaveSeasonProgress(
    progress: SeasonProgress
  ): Promise<void> {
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

  protected async persistUpsertGuestProgress(
    progress: GuestProgress
  ): Promise<void> {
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

  protected async persistDeleteExpiredGuests(cutoffMs: number): Promise<void> {
    await this.sql`
      delete from public.guest_progress where last_seen_at < ${cutoffMs}
    `;
  }

  protected async persistCreateSession(session: Session): Promise<void> {
    await this.sql`
      insert into public.sessions (token_hash, user_id, expires_at)
      values (${session.tokenHash}, ${session.userId}, ${session.expiresAt})
      on conflict (token_hash) do update set
        user_id = excluded.user_id,
        expires_at = excluded.expires_at
    `;
  }

  protected async persistDeleteSession(tokenHash: string): Promise<void> {
    await this.sql`
      delete from public.sessions where token_hash = ${tokenHash}
    `;
  }

  protected async persistDeleteExpiredSessions(nowMs: number): Promise<void> {
    await this.sql`
      delete from public.sessions where expires_at <= ${nowMs}
    `;
  }

  protected async persistRecordPaymentEvent(
    event: ProcessedPaymentEvent
  ): Promise<void> {
    await this.sql`
      insert into public.payment_events (event_id, user_id, gems_added, created_at)
      values (${event.eventId}, ${event.userId}, ${event.gemsAdded}, ${event.createdAt})
      on conflict (event_id) do nothing
    `;
  }

  public async persistGrantBossKillRewardsBatch(
    params: BatchRewardParams
  ): Promise<void> {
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
    await this.flush();
    this.cache.close();
    await this.sql.end({ timeout: 5 });
  }

  private mapAccountRow(row: Record<string, any>): AccountProfile {
    return {
      id: String(row.id),
      username: String(row.username),
      passwordHash: String(row.password_hash),
      bossTokens: Number(row.boss_tokens),
      premiumGems: Number(row.premium_gems),
      totalBossKills: Number(row.total_boss_kills),
      ownedCosmetics: parseJsonArray(row.owned_cosmetics, ['default', 'none']),
      equippedSkin: String(row.equipped_skin || 'default'),
      equippedTrail: String(row.equipped_trail || 'none'),
      activeBoosts: parseJsonArray(row.active_boosts, []),
    };
  }

  private mapSeasonRow(row: Record<string, any>): SeasonProgress {
    return {
      userId: String(row.user_id),
      seasonId: String(row.season_id),
      seasonXp: Number(row.season_xp),
      hasPremiumPass: Boolean(row.has_premium_pass),
      claimedPassTiers: parseJsonArray(row.claimed_pass_tiers, []),
    };
  }

  private mapGuestRow(row: Record<string, any>): GuestProgress {
    return {
      guestTokenHash: String(row.guest_token_hash),
      bossTokens: Number(row.boss_tokens),
      seasonXp: Number(row.season_xp),
      lastSeenAt: Number(row.last_seen_at),
      claimedByUserId: row.claimed_by_user_id
        ? String(row.claimed_by_user_id)
        : null,
    };
  }

  private mapSessionRow(row: Record<string, any>): Session {
    return {
      tokenHash: String(row.token_hash),
      userId: String(row.user_id),
      expiresAt: Number(row.expires_at),
    };
  }
}

export interface SupabaseStorageRepositoryOptions
  extends WriteBehindQueueOptions {
  supabaseUrl?: string;
  supabaseKey?: string;
  client?: SupabaseClient;
}

export class SupabaseStorageRepository extends BaseWriteBehindStorageRepository {
  public readonly client: SupabaseClient;
  private initialized = false;

  constructor(options: SupabaseStorageRepositoryOptions = {}) {
    super(options);

    if (options.client) {
      this.client = options.client;
    } else {
      const url = (options.supabaseUrl ?? process.env.SUPABASE_URL ?? '').trim();
      const key = (
        options.supabaseKey ??
        process.env.SUPABASE_SECRET_KEY ??
        process.env.SUPABASE_SERVICE_ROLE_KEY ??
        ''
      ).trim();

      if (!url || !key) {
        throw new Error(
          'Supabase credentials missing. Set SUPABASE_URL and SUPABASE_SECRET_KEY.'
        );
      }

      this.client = createClient(url, key, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });
    }
  }

  public async init(): Promise<void> {
    if (this.initialized) return;
    await this.hydrate();
    this.initialized = true;
  }

  public async hydrate(nowMs = Date.now()): Promise<void> {
    const [accRes, seasonRes, guestRes, sessRes, payRes] = await Promise.all([
      this.client.from('accounts').select('*'),
      this.client.from('season_progress').select('*'),
      this.client.from('guest_progress').select('*'),
      this.client.from('sessions').select('*').gt('expires_at', nowMs),
      this.client.from('payment_events').select('*'),
    ]);

    if (accRes.error) throw new Error(accRes.error.message);
    if (seasonRes.error) throw new Error(seasonRes.error.message);
    if (guestRes.error) throw new Error(guestRes.error.message);
    if (sessRes.error) throw new Error(sessRes.error.message);
    if (payRes.error) throw new Error(payRes.error.message);

    for (const row of accRes.data ?? []) {
      this.cache.putAccountSnapshot(this.mapAccountRow(row));
    }
    for (const row of seasonRes.data ?? []) {
      this.cache.saveSeasonProgress(this.mapSeasonRow(row));
    }
    for (const row of guestRes.data ?? []) {
      this.cache.upsertGuestProgress(this.mapGuestRow(row));
    }
    for (const row of sessRes.data ?? []) {
      this.cache.createSession(this.mapSessionRow(row));
    }
    for (const row of payRes.data ?? []) {
      this.cache.recordProcessedPaymentEvent(
        String(row.event_id),
        String(row.user_id),
        Number(row.gems_added),
        Number(row.created_at)
      );
    }
  }

  public async syncAccountByUsernameFromRemote(
    username: string,
    seasonId?: string
  ): Promise<AccountProfile | null> {
    await this.flush();
    const { data, error } = await this.client
      .from('accounts')
      .select('*')
      .eq('username_lower', username.toLowerCase())
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) return null;

    const acc = this.mapAccountRow(data);
    this.cache.putAccountSnapshot(acc);

    if (seasonId) {
      const { data: spData } = await this.client
        .from('season_progress')
        .select('*')
        .eq('user_id', acc.id)
        .eq('season_id', seasonId)
        .maybeSingle();
      if (spData) {
        this.cache.saveSeasonProgress(this.mapSeasonRow(spData));
      }
    }
    return acc;
  }

  public async syncAccountByIdFromRemote(
    userId: string,
    seasonId?: string
  ): Promise<AccountProfile | null> {
    await this.flush();
    const { data, error } = await this.client
      .from('accounts')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) return null;

    const acc = this.mapAccountRow(data);
    this.cache.putAccountSnapshot(acc);

    if (seasonId) {
      const { data: spData } = await this.client
        .from('season_progress')
        .select('*')
        .eq('user_id', userId)
        .eq('season_id', seasonId)
        .maybeSingle();
      if (spData) {
        this.cache.saveSeasonProgress(this.mapSeasonRow(spData));
      }
    }
    return acc;
  }

  public async syncSessionFromRemote(
    tokenHash: string,
    seasonId?: string
  ): Promise<Session | null> {
    await this.flush();
    const { data, error } = await this.client
      .from('sessions')
      .select('*')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) return null;

    const sess = this.mapSessionRow(data);
    this.cache.createSession(sess);
    await this.syncAccountByIdFromRemote(sess.userId, seasonId);
    return sess;
  }

  public async syncGuestFromRemote(
    guestTokenHash: string
  ): Promise<GuestProgress | null> {
    await this.flush();
    const { data, error } = await this.client
      .from('guest_progress')
      .select('*')
      .eq('guest_token_hash', guestTokenHash)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) return null;

    const gp = this.mapGuestRow(data);
    this.cache.upsertGuestProgress(gp);
    return gp;
  }

  protected async persistCreateAccount(profile: AccountProfile): Promise<void> {
    await this.persistUpsertAccount(profile);
  }

  protected async persistUpdateAccount(profile: AccountProfile): Promise<void> {
    await this.persistUpsertAccount(profile);
  }

  private async persistUpsertAccount(profile: AccountProfile): Promise<void> {
    const { error } = await this.client.from('accounts').upsert(
      {
        id: profile.id,
        username: profile.username,
        username_lower: profile.username.toLowerCase(),
        password_hash: profile.passwordHash,
        boss_tokens: profile.bossTokens,
        premium_gems: profile.premiumGems,
        total_boss_kills: profile.totalBossKills,
        owned_cosmetics: profile.ownedCosmetics,
        equipped_skin: profile.equippedSkin,
        equipped_trail: profile.equippedTrail,
        active_boosts: profile.activeBoosts,
      },
      { onConflict: 'id' }
    );
    if (error) throw new Error(error.message);
  }

  protected async persistSaveSeasonProgress(
    progress: SeasonProgress
  ): Promise<void> {
    const { error } = await this.client.from('season_progress').upsert(
      {
        user_id: progress.userId,
        season_id: progress.seasonId,
        season_xp: progress.seasonXp,
        has_premium_pass: progress.hasPremiumPass,
        claimed_pass_tiers: progress.claimedPassTiers,
      },
      { onConflict: 'user_id,season_id' }
    );
    if (error) throw new Error(error.message);
  }

  protected async persistUpsertGuestProgress(
    progress: GuestProgress
  ): Promise<void> {
    const { error } = await this.client.from('guest_progress').upsert(
      {
        guest_token_hash: progress.guestTokenHash,
        boss_tokens: progress.bossTokens,
        season_xp: progress.seasonXp,
        last_seen_at: progress.lastSeenAt,
        claimed_by_user_id: progress.claimedByUserId,
      },
      { onConflict: 'guest_token_hash' }
    );
    if (error) throw new Error(error.message);
  }

  protected async persistDeleteExpiredGuests(cutoffMs: number): Promise<void> {
    const { error } = await this.client
      .from('guest_progress')
      .delete()
      .lt('last_seen_at', cutoffMs);
    if (error) throw new Error(error.message);
  }

  protected async persistCreateSession(session: Session): Promise<void> {
    const { error } = await this.client.from('sessions').upsert(
      {
        token_hash: session.tokenHash,
        user_id: session.userId,
        expires_at: session.expiresAt,
      },
      { onConflict: 'token_hash' }
    );
    if (error) throw new Error(error.message);
  }

  protected async persistDeleteSession(tokenHash: string): Promise<void> {
    const { error } = await this.client
      .from('sessions')
      .delete()
      .eq('token_hash', tokenHash);
    if (error) throw new Error(error.message);
  }

  protected async persistDeleteExpiredSessions(nowMs: number): Promise<void> {
    const { error } = await this.client
      .from('sessions')
      .delete()
      .lte('expires_at', nowMs);
    if (error) throw new Error(error.message);
  }

  protected async persistRecordPaymentEvent(
    event: ProcessedPaymentEvent
  ): Promise<void> {
    const { error } = await this.client.from('payment_events').upsert(
      {
        event_id: event.eventId,
        user_id: event.userId,
        gems_added: event.gemsAdded,
        created_at: event.createdAt,
      },
      { onConflict: 'event_id' }
    );
    if (error) throw new Error(error.message);
  }

  public async persistGrantBossKillRewardsBatch(
    params: BatchRewardParams
  ): Promise<void> {
    if (params.users.length === 0 && params.guests.length === 0) return;

    const { error: rpcError } = await this.client.rpc(
      'grant_boss_kill_rewards_batch',
      {
        p_user_ids: params.users.map((u) => u.userId),
        p_user_tokens: params.users.map((u) => u.bossTokens),
        p_user_xp: params.users.map((u) => u.seasonXp),
        p_user_kills: params.users.map((u) => u.bossKills),
        p_guest_hashes: params.guests.map((g) => g.guestTokenHash),
        p_guest_tokens: params.guests.map((g) => g.bossTokens),
        p_guest_xp: params.guests.map((g) => g.seasonXp),
        p_season_id: params.seasonId,
        p_now_ms: params.nowMs,
      }
    );

    if (!rpcError) return;

    // Fallback to batch upserts from current state if the RPC has not been installed yet
    if (params.users.length > 0) {
      const accountRows = [];
      const seasonRows = [];

      for (const u of params.users) {
        const acc = this.cache.getAccountById(u.userId);
        if (!acc) continue;
        accountRows.push({
          id: acc.id,
          username: acc.username,
          username_lower: acc.username.toLowerCase(),
          password_hash: acc.passwordHash,
          boss_tokens: acc.bossTokens,
          premium_gems: acc.premiumGems,
          total_boss_kills: acc.totalBossKills,
          owned_cosmetics: acc.ownedCosmetics,
          equipped_skin: acc.equippedSkin,
          equipped_trail: acc.equippedTrail,
          active_boosts: acc.activeBoosts,
        });

        const sp = this.cache.getSeasonProgress(u.userId, params.seasonId);
        seasonRows.push({
          user_id: sp.userId,
          season_id: sp.seasonId,
          season_xp: sp.seasonXp,
          has_premium_pass: sp.hasPremiumPass,
          claimed_pass_tiers: sp.claimedPassTiers,
        });
      }

      if (accountRows.length > 0) {
        const { error: accErr } = await this.client
          .from('accounts')
          .upsert(accountRows, { onConflict: 'id' });
        if (accErr) throw new Error(accErr.message);
      }

      if (seasonRows.length > 0) {
        const { error: spErr } = await this.client
          .from('season_progress')
          .upsert(seasonRows, { onConflict: 'user_id,season_id' });
        if (spErr) throw new Error(spErr.message);
      }
    }

    if (params.guests.length > 0) {
      const guestRows = [];
      for (const g of params.guests) {
        const gp = this.cache.getGuestProgress(g.guestTokenHash);
        if (!gp) continue;
        guestRows.push({
          guest_token_hash: gp.guestTokenHash,
          boss_tokens: gp.bossTokens,
          season_xp: gp.seasonXp,
          last_seen_at: gp.lastSeenAt,
          claimed_by_user_id: gp.claimedByUserId,
        });
      }

      if (guestRows.length > 0) {
        const { error: gErr } = await this.client
          .from('guest_progress')
          .upsert(guestRows, { onConflict: 'guest_token_hash' });
        if (gErr) throw new Error(gErr.message);
      }
    }
  }

  public async close(): Promise<void> {
    await this.flush();
    this.cache.close();
  }

  private mapAccountRow(row: Record<string, any>): AccountProfile {
    return {
      id: String(row.id),
      username: String(row.username),
      passwordHash: String(row.password_hash),
      bossTokens: Number(row.boss_tokens),
      premiumGems: Number(row.premium_gems),
      totalBossKills: Number(row.total_boss_kills),
      ownedCosmetics: parseJsonArray(row.owned_cosmetics, ['default', 'none']),
      equippedSkin: String(row.equipped_skin || 'default'),
      equippedTrail: String(row.equipped_trail || 'none'),
      activeBoosts: parseJsonArray(row.active_boosts, []),
    };
  }

  private mapSeasonRow(row: Record<string, any>): SeasonProgress {
    return {
      userId: String(row.user_id),
      seasonId: String(row.season_id),
      seasonXp: Number(row.season_xp),
      hasPremiumPass: Boolean(row.has_premium_pass),
      claimedPassTiers: parseJsonArray(row.claimed_pass_tiers, []),
    };
  }

  private mapGuestRow(row: Record<string, any>): GuestProgress {
    return {
      guestTokenHash: String(row.guest_token_hash),
      bossTokens: Number(row.boss_tokens),
      seasonXp: Number(row.season_xp),
      lastSeenAt: Number(row.last_seen_at),
      claimedByUserId: row.claimed_by_user_id
        ? String(row.claimed_by_user_id)
        : null,
    };
  }

  private mapSessionRow(row: Record<string, any>): Session {
    return {
      tokenHash: String(row.token_hash),
      userId: String(row.user_id),
      expiresAt: Number(row.expires_at),
    };
  }
}

let dotenvLoaded = false;
export function ensureEnvLoaded(): void {
  if (dotenvLoaded || process.env.VITEST) return;
  dotenvLoaded = true;
  if (
    typeof process.loadEnvFile === 'function' &&
    fs.existsSync(path.resolve(process.cwd(), '.env'))
  ) {
    try {
      process.loadEnvFile(path.resolve(process.cwd(), '.env'));
    } catch {
      // Ignore if .env cannot be parsed
    }
  }
}

export function createStorageRepositoryFromEnv(): IStorageRepository {
  if (process.env.VITEST) {
    return new InMemoryStorageRepository();
  }

  ensureEnvLoaded();

  const driver = (process.env.STORAGE_DRIVER ?? '').trim().toLowerCase();

  if (driver === 'memory') {
    return new InMemoryStorageRepository();
  }

  if (driver === 'sqlite') {
    return new WriteBehindStorageRepository(
      new SqliteStorageRepository(process.env.SQLITE_DB_PATH ?? 'data/game.db')
    );
  }

  if (driver === 'supabase') {
    return new SupabaseStorageRepository();
  }

  if (driver === 'postgres') {
    return new PostgresStorageRepository();
  }

  // Auto-detect: prefer direct Postgres (auto-creates schema), then Supabase SDK, then SQLite.
  const supabaseUrl = (process.env.SUPABASE_URL ?? '').trim();
  const supabaseKey = (
    process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY ??
    ''
  ).trim();
  const dbUrl = (
    process.env.DATABASE_URL ??
    process.env.DIRECT_URL ??
    ''
  ).trim();
  const hasPassword =
    Boolean(process.env.SUPABASE_PASSWORD) ||
    (!dbUrl.includes('[YOUR-PASSWORD]') && !dbUrl.includes('[password]'));

  if (dbUrl && hasPassword) {
    return new PostgresStorageRepository();
  }

  if (supabaseUrl && supabaseKey) {
    return new SupabaseStorageRepository();
  }

  return new WriteBehindStorageRepository(
    new SqliteStorageRepository(process.env.SQLITE_DB_PATH ?? 'data/game.db')
  );
}
