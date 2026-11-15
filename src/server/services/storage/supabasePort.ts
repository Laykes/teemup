import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  accountToDbRow,
  guestToDbRow,
  mapAccountRow,
  mapGuestRow,
  mapPaymentRow,
  mapSeasonRow,
  seasonToDbRow,
} from './mappers.js';
import type {
  AccountProfile,
  AuthDatabaseTarget,
  BatchRewardParams,
  GuestProgress,
  IPersistencePort,
  PersistenceSnapshot,
  ProcessedPaymentEvent,
  RewardFallbackReader,
  SeasonProgress,
} from './types.js';

export interface SupabasePortOptions {
  supabaseUrl?: string;
  supabaseKey?: string;
  client?: SupabaseClient;
}

export class SupabasePort implements IPersistencePort {
  public readonly client: SupabaseClient;

  constructor(options: SupabasePortOptions = {}) {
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

  public getAuthDatabaseTarget(): AuthDatabaseTarget {
    return { kind: 'postgres' };
  }

  public init(): void {}

  public async loadAll(): Promise<PersistenceSnapshot> {
    const [accRes, seasonRes, guestRes, payRes] = await Promise.all([
      this.client.from('accounts').select('*'),
      this.client.from('season_progress').select('*'),
      this.client.from('guest_progress').select('*'),
      this.client.from('payment_events').select('*'),
    ]);

    if (accRes.error) throw new Error(accRes.error.message);
    if (seasonRes.error) throw new Error(seasonRes.error.message);
    if (guestRes.error) throw new Error(guestRes.error.message);
    if (payRes.error) throw new Error(payRes.error.message);

    return {
      accounts: (accRes.data ?? []).map(mapAccountRow),
      seasonProgress: (seasonRes.data ?? []).map(mapSeasonRow),
      guestProgress: (guestRes.data ?? []).map(mapGuestRow),
      paymentEvents: (payRes.data ?? []).map(mapPaymentRow),
    };
  }

  public async loadAccountById(userId: string): Promise<AccountProfile | null> {
    const { data, error } = await this.client
      .from('accounts')
      .select('*')
      .eq('id', userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? mapAccountRow(data) : null;
  }

  public async loadAccountByUsername(
    username: string
  ): Promise<AccountProfile | null> {
    const { data, error } = await this.client
      .from('accounts')
      .select('*')
      .eq('username_lower', username.toLowerCase())
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? mapAccountRow(data) : null;
  }

  public async loadSeasonProgress(
    userId: string,
    seasonId: string
  ): Promise<SeasonProgress | null> {
    const { data, error } = await this.client
      .from('season_progress')
      .select('*')
      .eq('user_id', userId)
      .eq('season_id', seasonId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? mapSeasonRow(data) : null;
  }

  public async loadGuestProgress(
    guestTokenHash: string
  ): Promise<GuestProgress | null> {
    const { data, error } = await this.client
      .from('guest_progress')
      .select('*')
      .eq('guest_token_hash', guestTokenHash)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? mapGuestRow(data) : null;
  }

  public async upsertAccount(profile: AccountProfile): Promise<void> {
    const { error } = await this.client
      .from('accounts')
      .upsert(accountToDbRow(profile), { onConflict: 'id' });
    if (error) throw new Error(error.message);
  }

  public async saveSeasonProgress(progress: SeasonProgress): Promise<void> {
    const { error } = await this.client
      .from('season_progress')
      .upsert(seasonToDbRow(progress), { onConflict: 'user_id,season_id' });
    if (error) throw new Error(error.message);
  }

  public async upsertGuestProgress(progress: GuestProgress): Promise<void> {
    const { error } = await this.client
      .from('guest_progress')
      .upsert(guestToDbRow(progress), { onConflict: 'guest_token_hash' });
    if (error) throw new Error(error.message);
  }

  public async deleteExpiredGuests(cutoffMs: number): Promise<void> {
    const { error } = await this.client
      .from('guest_progress')
      .delete()
      .lt('last_seen_at', cutoffMs);
    if (error) throw new Error(error.message);
  }

  public async recordPaymentEvent(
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

  public async applyRewardBatch(
    params: BatchRewardParams,
    fallbackReader?: RewardFallbackReader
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
    if (!fallbackReader) {
      throw new Error(rpcError.message);
    }

    // Fallback to batch upserts from current cache state if the RPC has not been installed yet
    if (params.users.length > 0) {
      const accountRows = [];
      const seasonRows = [];

      for (const u of params.users) {
        const acc = fallbackReader.getAccountById(u.userId);
        if (!acc) continue;
        accountRows.push(accountToDbRow(acc));
        seasonRows.push(
          seasonToDbRow(
            fallbackReader.getSeasonProgress(u.userId, params.seasonId)
          )
        );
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
        const gp = fallbackReader.getGuestProgress(g.guestTokenHash);
        if (gp) {
          guestRows.push(guestToDbRow(gp));
        }
      }

      if (guestRows.length > 0) {
        const { error: gErr } = await this.client
          .from('guest_progress')
          .upsert(guestRows, { onConflict: 'guest_token_hash' });
        if (gErr) throw new Error(gErr.message);
      }
    }
  }

  public close(): void {}
}
