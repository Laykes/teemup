import type { BattlePassTrack } from '../../shared/cosmetics.js';
import type { AccountProgressSummary } from '../../shared/talents.js';

export type SocialProviderId = 'discord' | 'google';
export type AuthModalMode =
  | 'login'
  | 'register'
  | 'forgot-password'
  | 'reset-password';

export interface ClientAccountProfile {
  id: string;
  username: string;
  bossTokens: number;
  premiumGems: number;
  totalBossKills: number;
  ownedCosmetics: string[];
  equippedSkin: string;
  equippedTrail: string;
  activeBoosts: string[];
  globalXp?: number;
  talentRanks?: Record<string, number>;
}

export interface ClientSeasonProgress {
  userId: string;
  seasonId: string;
  seasonXp: number;
  hasPremiumPass: boolean;
  claimedPassTiers: string[];
}

export interface ClientAuthMeta {
  email: string | null;
  emailVerified: boolean;
  username: string | null;
  hasUsername: boolean;
  enabledSocialProviders: SocialProviderId[];
}

export interface ClientMetaState {
  authenticated: boolean;
  profile: ClientAccountProfile | null;
  authMeta?: ClientAuthMeta;
  accountProgress?: AccountProgressSummary | null;
  seasonProgress: ClientSeasonProgress | null;
  guestProgress: { bossTokens: number; seasonXp: number; claimed: boolean } | null;
  devPaymentsEnabled?: boolean;
}

export interface MetaActionResult<T = unknown> {
  ok: boolean;
  error?: string;
  data?: T;
  /** True when a duplicate call was ignored because the same action is already in flight. */
  ignored?: boolean;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface MetaStoreOptions {
  fetchFn?: typeof fetch;
  localStorage?: StorageLike | null;
  sessionStorage?: StorageLike | null;
}

export const GUEST_TOKEN_STORAGE_KEY = 'ta_guest_token';
export const CLAIM_AFTER_OAUTH_STORAGE_KEY = 'ta_claim_after_oauth';

function getDefaultStorage(kind: 'localStorage' | 'sessionStorage'): StorageLike | null {
  try {
    const candidate = globalThis[kind];
    if (
      candidate &&
      typeof candidate.getItem === 'function' &&
      typeof candidate.setItem === 'function' &&
      typeof candidate.removeItem === 'function'
    ) {
      return candidate;
    }
  } catch {
    // Storage unavailable (e.g. restricted iframe or Node test environment)
  }
  return null;
}

export class MetaStore {
  private readonly fetchFn: typeof fetch;
  private readonly localStore: StorageLike | null;
  private readonly sessionStore: StorageLike | null;
  private readonly listeners = new Set<(state: ClientMetaState) => void>();
  private readonly inFlightActions = new Set<string>();
  private state: ClientMetaState | null = null;
  private refreshSeq = 0;

  constructor(options: MetaStoreOptions = {}) {
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.localStore =
      options.localStorage !== undefined
        ? options.localStorage
        : getDefaultStorage('localStorage');
    this.sessionStore =
      options.sessionStorage !== undefined
        ? options.sessionStorage
        : getDefaultStorage('sessionStorage');
  }

  public getState(): ClientMetaState | null {
    return this.state;
  }

  public subscribe(listener: (state: ClientMetaState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public isActionInFlight(actionKey: string): boolean {
    return this.inFlightActions.has(actionKey);
  }

  public getGuestToken(): string {
    try {
      return this.localStore?.getItem(GUEST_TOKEN_STORAGE_KEY) ?? '';
    } catch {
      return '';
    }
  }

  public setGuestToken(token: string): void {
    if (!token) return;
    try {
      this.localStore?.setItem(GUEST_TOKEN_STORAGE_KEY, token);
    } catch {
      // Ignore storage write errors
    }
  }

  public clearGuestToken(): void {
    try {
      this.localStore?.removeItem(GUEST_TOKEN_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  public markClaimAfterOAuth(): void {
    try {
      this.sessionStore?.setItem(CLAIM_AFTER_OAUTH_STORAGE_KEY, '1');
    } catch {
      // Ignore storage errors
    }
  }

  public clearClaimAfterOAuth(): void {
    try {
      this.sessionStore?.removeItem(CLAIM_AFTER_OAUTH_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  public shouldClaimAfterOAuth(): boolean {
    try {
      return this.sessionStore?.getItem(CLAIM_AFTER_OAUTH_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  public async fetchProfile(): Promise<ClientMetaState | null> {
    try {
      const guestToken = this.getGuestToken();
      const res = await this.fetchFn('/api/profile', {
        headers: guestToken ? { 'x-guest-token': guestToken } : {},
      });
      if (!res.ok) return null;
      return (await res.json()) as ClientMetaState;
    } catch {
      return null;
    }
  }

  public async refreshProfile(): Promise<ClientMetaState | null> {
    const seq = ++this.refreshSeq;
    let state = await this.fetchProfile();
    if (!state) return null;

    if (state.authenticated && this.shouldClaimAfterOAuth()) {
      this.clearClaimAfterOAuth();
      if (await this.claimGuestLoot()) {
        state = (await this.fetchProfile()) ?? state;
      }
    }

    // Drop stale response if a newer refresh already finished
    if (seq < this.refreshSeq) {
      return this.state;
    }

    this.state = state;
    for (const listener of this.listeners) {
      listener(state);
    }
    return state;
  }

  public async claimGuestLoot(): Promise<boolean> {
    const key = 'auth:claim-guest';
    if (this.inFlightActions.has(key)) {
      return false;
    }
    this.inFlightActions.add(key);
    try {
      const guestToken = this.getGuestToken();
      const res = await this.fetchFn('/api/auth/claim-guest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(guestToken ? { 'x-guest-token': guestToken } : {}),
        },
        body: JSON.stringify({ guestToken }),
      });
      if (res.ok || res.status === 404 || res.status === 409 || res.status === 410) {
        this.clearGuestToken();
      }
      return res.ok;
    } catch {
      return false;
    } finally {
      this.inFlightActions.delete(key);
    }
  }

  public async buyShopItem(offerId: string): Promise<MetaActionResult> {
    return this.runGuardedPost(
      'shop:buy',
      '/api/shop/buy',
      { offerId },
      'Purchase failed.',
      'Network error during purchase.'
    );
  }

  public async equipCosmetic(itemId: string): Promise<MetaActionResult> {
    return this.runGuardedPost(
      'shop:equip',
      '/api/shop/equip',
      { itemId },
      'Equipping failed.',
      'Network error while equipping.'
    );
  }

  public async upgradeBattlePass(): Promise<MetaActionResult> {
    return this.runGuardedPost(
      'bp:upgrade',
      '/api/battlepass/upgrade',
      undefined,
      'Upgrade failed.',
      'Network error during upgrade.'
    );
  }

  public async claimBattlePassTier(
    tier: number,
    track: BattlePassTrack
  ): Promise<MetaActionResult> {
    return this.runGuardedPost(
      `bp:claim:${tier}:${track}`,
      '/api/battlepass/claim',
      { tier, track },
      'Claim failed.',
      'Network error while claiming.'
    );
  }

  public async allocateTalent(talentId: string): Promise<MetaActionResult> {
    return this.runGuardedPost(
      `talents:allocate:${talentId}`,
      '/api/talents/allocate',
      { talentId },
      'Could not unlock talent.',
      'Network error while updating talent.'
    );
  }

  public async resetTalents(): Promise<MetaActionResult> {
    return this.runGuardedPost(
      'talents:reset',
      '/api/talents/reset',
      undefined,
      'Could not reset talents.',
      'Network error while resetting talents.'
    );
  }

  public async devTopup(amount = 100): Promise<MetaActionResult> {
    return this.runGuardedPost(
      'payments:dev-topup',
      '/api/payments/dev-topup',
      { amount, eventId: `dev_${Date.now()}` },
      'Dev top-up failed.',
      'Network error during dev top-up.'
    );
  }

  private async runGuardedPost(
    actionKey: string,
    url: string,
    body: Record<string, unknown> | undefined,
    fallbackError: string,
    networkError: string
  ): Promise<MetaActionResult> {
    if (this.inFlightActions.has(actionKey)) {
      return { ok: false, ignored: true };
    }
    this.inFlightActions.add(actionKey);
    try {
      const res = await this.fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const errMsg =
          (typeof data.error === 'string' && data.error) ||
          (typeof data.message === 'string' && data.message) ||
          fallbackError;
        return { ok: false, error: errMsg, data };
      }
      await this.refreshProfile();
      return { ok: true, data };
    } catch {
      return { ok: false, error: networkError };
    } finally {
      this.inFlightActions.delete(actionKey);
    }
  }
}
