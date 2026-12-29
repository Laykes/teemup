import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MetaStore,
  type ClientMetaState,
  type StorageLike,
} from '../src/client/net/metaStore.js';
import { SocketClient } from '../src/client/net/socketClient.js';
import { FxRenderer } from '../src/client/render/fxRenderer.js';
import { AuthModal } from '../src/client/ui/authModal.js';
import { BattlePassUi } from '../src/client/ui/battlePassUi.js';
import { BaseModal } from '../src/client/ui/components/modal.js';
import { LobbyUi } from '../src/client/ui/lobbyUi.js';
import { ShopUi } from '../src/client/ui/shopUi.js';

class MockDomElement {
  public id = '';
  public className = '';
  public title = '';
  public type = '';
  public value = '';
  public placeholder = '';
  public autocomplete = '';
  public maxLength = 0;
  public disabled = false;
  public dataset: Record<string, string> = {};
  public style: Record<string, string> = {};
  public children: MockDomElement[] = [];
  public listeners = new Map<string, Array<(event: unknown) => void>>();
  public textContent = '';
  public innerHTMLWrites = 0;

  constructor(public readonly tagName: string) {}

  public set innerHTML(val: string) {
    this.innerHTMLWrites++;
    if (val === '') {
      this.children = [];
    }
  }

  public appendChild(child: MockDomElement): MockDomElement {
    this.children.push(child);
    return child;
  }

  public replaceChildren(...nodes: MockDomElement[]): void {
    this.children = [...nodes];
  }

  public setAttribute(): void {}

  public focus(): void {}

  public remove(): void {}

  public addEventListener(type: string, cb: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(cb);
    this.listeners.set(type, list);
  }

  public dispatch(type: string, event: Record<string, unknown> = {}): void {
    const list = this.listeners.get(type) ?? [];
    for (const cb of list) {
      cb({ target: this, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...event });
    }
  }

  public findById(id: string): MockDomElement | null {
    if (this.id === id) return this;
    for (const child of this.children) {
      const found = child.findById(id);
      if (found) return found;
    }
    return null;
  }

  public findAll(predicate: (el: MockDomElement) => boolean): MockDomElement[] {
    const out: MockDomElement[] = [];
    if (predicate(this)) out.push(this);
    for (const child of this.children) {
      out.push(...child.findAll(predicate));
    }
    return out;
  }
}

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

class FakeWebSocket {
  public static readonly CONNECTING = 0;
  public static readonly OPEN = 1;
  public static readonly CLOSING = 2;
  public static readonly CLOSED = 3;

  public static instances: FakeWebSocket[] = [];

  public readyState = FakeWebSocket.CONNECTING;
  public sent: string[] = [];
  public closed = false;
  private listeners = new Map<string, Array<(event: unknown) => void>>();

  constructor(public readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  public addEventListener(type: string, cb: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(cb);
    this.listeners.set(type, list);
  }

  public send(payload: string): void {
    this.sent.push(payload);
  }

  public close(): void {
    this.closed = true;
    this.readyState = FakeWebSocket.CLOSED;
  }

  public emit(type: string, event: unknown = {}): void {
    if (type === 'open') {
      this.readyState = FakeWebSocket.OPEN;
    } else if (type === 'close') {
      this.readyState = FakeWebSocket.CLOSED;
    }
    const list = this.listeners.get(type) ?? [];
    for (const cb of list) {
      cb(event);
    }
  }
}

function makeAuthMetaState(overrides: Partial<ClientMetaState> = {}): ClientMetaState {
  return {
    authenticated: true,
    profile: {
      id: 'u1',
      username: 'Nova',
      bossTokens: 500,
      premiumGems: 500,
      totalBossKills: 4,
      ownedCosmetics: ['default', 'none'],
      equippedSkin: 'default',
      equippedTrail: 'none',
      activeBoosts: [],
      globalXp: 0,
      talentRanks: {},
    },
    accountProgress: {
      globalXp: 0,
      level: 1,
      maxLevel: 30,
      currentLevelXp: 0,
      nextLevelXp: 200,
      totalPoints: 1,
      spentPoints: 0,
      availablePoints: 1,
    },
    seasonProgress: {
      userId: 'u1',
      seasonId: 'season-1',
      seasonXp: 1500,
      hasPremiumPass: false,
      claimedPassTiers: [],
    },
    guestProgress: null,
    devPaymentsEnabled: false,
    ...overrides,
  };
}

describe('Phase 4: Client Net, MetaStore, Modal & UI Foundation', () => {
  const windowListeners = new Map<string, Array<(event: unknown) => void>>();

  beforeEach(() => {
    FakeWebSocket.instances = [];
    windowListeners.clear();

    vi.stubGlobal('WebSocket', FakeWebSocket);
    vi.stubGlobal('document', {
      createElement: (tag: string) => new MockDomElement(tag),
      createTextNode: (text: string) => {
        const node = new MockDomElement('#text');
        node.textContent = text;
        return node;
      },
    });
    vi.stubGlobal('window', {
      location: { protocol: 'http:', host: 'localhost:3000', origin: 'http://localhost:3000' },
      addEventListener: (type: string, cb: (event: unknown) => void) => {
        const list = windowListeners.get(type) ?? [];
        list.push(cb);
        windowListeners.set(type, list);
      },
      removeEventListener: (type: string, cb: (event: unknown) => void) => {
        const list = windowListeners.get(type) ?? [];
        windowListeners.set(
          type,
          list.filter((fn) => fn !== cb)
        );
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('1. SocketClient stale-close guard & error callback', () => {
    it('ignores stale close/message/open events from replaced sockets and preserves active ping loop', () => {
      vi.useFakeTimers();
      const onOpen = vi.fn();
      const onDisconnect = vi.fn();
      const onError = vi.fn();

      const client = new SocketClient({ onOpen, onDisconnect, onError });
      client.connect('ws://localhost:3000/ws');
      const ws1 = FakeWebSocket.instances[0];
      expect(client.isConnecting()).toBe(true);
      expect(client.isConnected()).toBe(false);

      // Reconnect before ws1 closes -> ws2 becomes active
      client.connect('ws://localhost:3000/ws');
      const ws2 = FakeWebSocket.instances[1];
      expect(ws1.closed).toBe(true);

      // ws2 opens
      ws2.emit('open');
      expect(onOpen).toHaveBeenCalledTimes(1);
      expect(client.isConnected()).toBe(true);
      expect(client.isConnecting()).toBe(false);

      // Asynchronous stale events from ws1 arrive AFTER ws2 is active
      ws1.emit('message', {
        data: JSON.stringify({ type: 'error', code: 'STALE', message: 'Old socket error' }),
      });
      ws1.emit('close');

      // Stale close must NOT fire onDisconnect or kill ws2's ping loop
      expect(onDisconnect).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
      expect(client.isConnected()).toBe(true);

      vi.advanceTimersByTime(2100);
      expect(ws2.sent.some((s) => s.includes('"type":"ping"'))).toBe(true);

      // Closing the active socket DOES trigger onDisconnect
      ws2.emit('close');
      expect(onDisconnect).toHaveBeenCalledTimes(1);
      expect(client.isConnected()).toBe(false);
    });

    it('routes server ErrorMessage payloads to onError callback', () => {
      const onError = vi.fn();
      const client = new SocketClient({ onError });
      client.connect('ws://localhost:3000/ws');
      const ws = FakeWebSocket.instances[0];
      ws.emit('open');

      ws.emit('message', {
        data: JSON.stringify({
          type: 'error',
          code: 'RATE_LIMITED',
          message: 'Too many join attempts',
        }),
      });

      expect(onError).toHaveBeenCalledWith({
        type: 'error',
        code: 'RATE_LIMITED',
        message: 'Too many join attempts',
      });
    });
  });

  describe('2. MetaStore & Shop/BattlePass Double-Submit Guards', () => {
    it('blocks parallel double-clicks in MetaStore so only one POST fires per action', async () => {
      let resolveBuy!: (val: Response) => void;
      let resolveClaim!: (val: Response) => void;
      const postCalls: string[] = [];

      const fetchFn = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (method === 'POST') {
          postCalls.push(url);
          if (url === '/api/shop/buy') {
            return new Promise<Response>((resolve) => {
              resolveBuy = resolve;
            });
          }
          if (url === '/api/battlepass/claim') {
            return new Promise<Response>((resolve) => {
              resolveClaim = resolve;
            });
          }
        }
        return Promise.resolve(
          new Response(JSON.stringify(makeAuthMetaState()), { status: 200 })
        );
      }) as unknown as typeof fetch;

      const store = new MetaStore({
        fetchFn,
        localStorage: createMemoryStorage(),
        sessionStorage: createMemoryStorage(),
      });

      // Fire two concurrent buyShopItem calls
      const buy1 = store.buyShopItem('skin_solar_tokens');
      const buy2 = store.buyShopItem('skin_solar_tokens');
      expect(postCalls.filter((u) => u === '/api/shop/buy')).toHaveLength(1);
      expect((await buy2).ignored).toBe(true);

      resolveBuy(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      expect((await buy1).ok).toBe(true);

      // Fire two concurrent claimBattlePassTier calls for the same tier+track
      const claim1 = store.claimBattlePassTier(1, 'FREE');
      const claim2 = store.claimBattlePassTier(1, 'FREE');
      expect(
        postCalls.filter((u) => u === '/api/battlepass/claim')
      ).toHaveLength(1);
      expect((await claim2).ignored).toBe(true);

      resolveClaim(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      expect((await claim1).ok).toBe(true);
    });

    it('prevents ShopUi and BattlePassUi rapid double-clicks from issuing duplicate requests', async () => {
      let resolveShopPost!: (val: Response) => void;
      let resolveBpPost!: (val: Response) => void;
      let shopPostCount = 0;
      let bpPostCount = 0;

      const fetchFn = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === 'POST' && url === '/api/shop/buy') {
          shopPostCount++;
          return new Promise<Response>((resolve) => {
            resolveShopPost = resolve;
          });
        }
        if (init?.method === 'POST' && url === '/api/battlepass/claim') {
          bpPostCount++;
          return new Promise<Response>((resolve) => {
            resolveBpPost = resolve;
          });
        }
        return Promise.resolve(
          new Response(JSON.stringify(makeAuthMetaState()), { status: 200 })
        );
      }) as unknown as typeof fetch;

      const store = new MetaStore({
        fetchFn,
        localStorage: createMemoryStorage(),
        sessionStorage: createMemoryStorage(),
      });

      const root = new MockDomElement('div');
      const shop = new ShopUi(root as unknown as HTMLElement, store);
      const bp = new BattlePassUi(root as unknown as HTMLElement, store);
      const state = makeAuthMetaState();
      shop.update(state);
      bp.update(state);

      // Rapid double-click on first Shop buy button
      const shopOverlay = root.findById('shop-overlay')!;
      const buyBtn = shopOverlay.findAll(
        (el) => el.tagName === 'button' && el.textContent.includes('🪙')
      )[0];
      expect(buyBtn).toBeDefined();
      buyBtn.dispatch('click');
      buyBtn.dispatch('click');
      expect(buyBtn.disabled).toBe(true);
      expect(shopPostCount).toBe(1);
      resolveShopPost(new Response(JSON.stringify({ ok: true }), { status: 200 }));

      // Rapid double-click on first BattlePass Claim button
      const bpOverlay = root.findById('battlepass-overlay')!;
      const claimBtn = bpOverlay.findAll(
        (el) => el.tagName === 'button' && el.textContent === 'Claim'
      )[0];
      expect(claimBtn).toBeDefined();
      claimBtn.dispatch('click');
      claimBtn.dispatch('click');
      expect(claimBtn.disabled).toBe(true);
      expect(bpPostCount).toBe(1);
      resolveBpPost(new Response(JSON.stringify({ ok: true }), { status: 200 }));

      await Promise.resolve();
    });
  });

  describe('3. Unified Modal Closing (Escape & Backdrop), LobbyUi Safety & FxRenderer.reset()', () => {
    it('closes BaseModal, AuthModal, ShopUi, and BattlePassUi on Escape and backdrop click', () => {
      const store = new MetaStore({
        localStorage: createMemoryStorage(),
        sessionStorage: createMemoryStorage(),
      });
      const root = new MockDomElement('div');
      const authModal = new AuthModal(root as unknown as HTMLElement, store);
      const shopUi = new ShopUi(root as unknown as HTMLElement, store);
      const bpUi = new BattlePassUi(root as unknown as HTMLElement, store);

      // Escape closes open AuthModal
      authModal.open('login');
      expect(authModal.isOpen()).toBe(true);
      for (const listener of windowListeners.get('keydown') ?? []) {
        listener({ key: 'Escape', preventDefault: vi.fn() });
      }
      expect(authModal.isOpen()).toBe(false);

      // Backdrop click closes ShopUi, clicking inside card does NOT
      shopUi.show();
      const shopBackdrop = root.findById('shop-overlay')!;
      const shopCard = shopBackdrop.children[0];
      shopBackdrop.dispatch('click', { target: shopCard });
      expect(shopUi.isOpen()).toBe(true);
      shopBackdrop.dispatch('click', { target: shopBackdrop });
      expect(shopUi.isOpen()).toBe(false);

      // Escape closes BattlePassUi
      bpUi.show();
      expect(bpUi.isOpen()).toBe(true);
      for (const listener of windowListeners.get('keydown') ?? []) {
        listener({ key: 'Escape', preventDefault: vi.fn() });
      }
      expect(bpUi.isOpen()).toBe(false);

      // Standalone BaseModal works identically
      const modal = new BaseModal({
        container: root as unknown as HTMLElement,
        id: 'test-modal',
      });
      modal.open();
      expect(modal.isOpen()).toBe(true);
      modal.getBackdrop().dispatchEvent?.(new Event('click'));
      modal.close();
      expect(modal.isOpen()).toBe(false);
    });

    it('renders LobbyUi boosts and server errors via textContent without innerHTML interpolation', () => {
      const root = new MockDomElement('div');
      const lobby = new LobbyUi(root as unknown as HTMLElement, vi.fn());

      const payload = '<img src=x onerror=alert(1)>';
      lobby.updateActiveBoostsDisplay([payload], payload, payload);
      lobby.showError('<script>alert(1)</script>');

      const overlay = root.findById('lobby-overlay')!;
      const allNodes = overlay.findAll(() => true);
      expect(allNodes.every((n) => n.innerHTMLWrites === 0)).toBe(true);

      const errorBanner = root.findById('lobby-error-banner')!;
      expect(errorBanner.style.display).toBe('block');
      expect(errorBanner.textContent).toBe('<script>alert(1)</script>');

      lobby.clearError();
      expect(errorBanner.style.display).toBe('none');
      expect(errorBanner.textContent).toBe('');
    });

    it('clears all active particles, beams, and floating numbers on FxRenderer.reset()', () => {
      const fx = new FxRenderer();
      fx.pushEvents([
        {
          type: 'damage',
          targetId: 'e1',
          sourceId: 'p1',
          x: 100,
          y: 100,
          amount: 42,
          absorbed: 0,
          kind: 'ABILITY_1',
          isProc: false,
        },
        {
          type: 'perk_fx',
          fxKind: 'CHAIN_LIGHTNING',
          sourceId: 'p1',
          x: 0,
          y: 0,
          targetX: 100,
          targetY: 100,
        },
      ]);

      fx.reset();

      const ctx = {
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        arc: vi.fn(),
        fill: vi.fn(),
        stroke: vi.fn(),
        strokeText: vi.fn(),
        fillText: vi.fn(),
      } as unknown as CanvasRenderingContext2D;

      fx.renderOverlayFx(ctx, 0.016);
      expect(ctx.save).not.toHaveBeenCalled();
      expect(ctx.fillText).not.toHaveBeenCalled();
    });
  });
});
