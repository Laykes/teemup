import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SoundEngine } from '../src/client/audio/soundEngine.js';
import { InputManager } from '../src/client/input/inputManager.js';
import { EntityInterpolator } from '../src/client/net/interpolation.js';
import { ClientPrediction } from '../src/client/net/prediction.js';
import { GameRenderer } from '../src/client/render/renderer.js';
import { BossHudUi } from '../src/client/ui/bossHudUi.js';
import {
  computePlayerBuffBarPosition,
  HudUi,
} from '../src/client/ui/hud/hudUi.js';
import { LobbyUi } from '../src/client/ui/lobbyUi.js';
import { TopNavBar } from '../src/client/ui/topNavBar.js';
import { MetaStore } from '../src/client/net/metaStore.js';
import { GameWorld } from '../src/server/gameWorld.js';
import {
  buildSnapshotForPlayer,
  createTickSnapshotContext,
} from '../src/server/systems/snapshotBuilder.js';
import { TICK_DT } from '../src/shared/config.js';
import type { EnemyNetState, PlayerNetState } from '../src/shared/types.js';

function makePlayer(overrides: Partial<PlayerNetState> = {}): PlayerNetState {
  return {
    id: 'p_self',
    name: 'Nova',
    role: 'DD',
    x: 500,
    y: 300,
    vx: 0,
    vy: 0,
    aimX: 1,
    aimY: 0,
    hp: 110,
    maxHp: 110,
    shield: 0,
    radius: 22,
    speed: 290,
    dashVx: 0,
    dashVy: 0,
    dashUntil: 0,
    cd1Remaining: 0,
    cd1Total: 0.18,
    cd2Remaining: 0,
    cd2Total: 2.2,
    effects: [{ type: 'OVERCHARGE', stacks: 1, remaining: 2.5 }],
    isBot: false,
    dead: false,
    respawnRemaining: 0,
    level: 1,
    xp: 0,
    xpToNext: 100,
    crowns: 0,
    bossContribution: 0,
    sessionBossTokensEarned: 0,
    sessionSeasonXpEarned: 0,
    activePerks: {},
    perkHistory: [],
    pendingDrafts: [],
    ...overrides,
  };
}

function createMockCanvas() {
  const listeners = new Map<string, Array<(e: unknown) => void>>();
  const setTransformSpy = vi.fn();
  const translateSpy = vi.fn();
  const fillTextSpy = vi.fn();
  const arcSpy = vi.fn();
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: setTransformSpy,
    scale: vi.fn(),
    translate: translateSpy,
    rotate: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: arcSpy,
    ellipse: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    fillText: fillTextSpy,
    strokeText: vi.fn(),
    setLineDash: vi.fn(),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    shadowColor: '',
    shadowBlur: 0,
    font: '',
    textAlign: 'left',
  } as unknown as CanvasRenderingContext2D;

  const canvas = {
    width: 0,
    height: 0,
    clientWidth: 0,
    clientHeight: 0,
    style: { width: '', height: '' },
    getContext: () => ctx,
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: Number.parseFloat(canvas.style.width) || 0,
      height: Number.parseFloat(canvas.style.height) || 0,
    }),
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener: (type: string, fn: (e: unknown) => void) => {
      const list = listeners.get(type) ?? [];
      listeners.set(
        type,
        list.filter((f) => f !== fn)
      );
    },
    dispatch: (type: string, event: unknown) => {
      for (const fn of listeners.get(type) ?? []) {
        fn(event);
      }
    },
    listenerCount: (type: string) => (listeners.get(type) ?? []).length,
  };

  return {
    canvas: canvas as unknown as HTMLCanvasElement & typeof canvas,
    ctx,
    setTransformSpy,
    translateSpy,
    fillTextSpy,
    arcSpy,
  };
}

class SimpleMockElement {
  public id = '';
  public className = '';
  public title = '';
  public type = '';
  public value = '';
  public placeholder = '';
  public autocomplete = '';
  public maxLength = 0;
  public dataset: Record<string, string> = {};
  public style: Record<string, string> = {};
  public children: SimpleMockElement[] = [];
  public textContent = '';
  public removed = false;
  public listeners = new Map<string, Array<() => void>>();

  constructor(public readonly tagName: string) {}

  public set innerHTML(val: string) {
    if (val === '') this.children = [];
  }

  public appendChild(child: SimpleMockElement): SimpleMockElement {
    this.children.push(child);
    return child;
  }

  public replaceChildren(...nodes: SimpleMockElement[]): void {
    this.children = [...nodes];
  }

  public addEventListener(type: string, fn: () => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  public removeEventListener(type: string, fn: () => void): void {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      list.filter((f) => f !== fn)
    );
  }

  public remove(): void {
    this.removed = true;
  }

  public focus(): void {}

  public getContext(): unknown {
    return {
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      shadowColor: '',
      shadowBlur: 0,
    };
  }
}

describe('Phase 5: Performance, HiDPI, Audio Cleanup & Lifecycle Verification', () => {
  const windowListeners = new Map<string, Array<(e: unknown) => void>>();
  const docListeners = new Map<string, Array<(e: unknown) => void>>();

  beforeEach(() => {
    windowListeners.clear();
    docListeners.clear();

    vi.stubGlobal('window', {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 2,
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        const list = windowListeners.get(type) ?? [];
        list.push(fn);
        windowListeners.set(type, list);
      },
      removeEventListener: (type: string, fn: (e: unknown) => void) => {
        const list = windowListeners.get(type) ?? [];
        windowListeners.set(
          type,
          list.filter((f) => f !== fn)
        );
      },
    });
    vi.stubGlobal('document', {
      hidden: false,
      activeElement: null,
      createElement: (tag: string) => new SimpleMockElement(tag),
      createTextNode: (text: string) => {
        const node = new SimpleMockElement('#text');
        node.textContent = text;
        return node;
      },
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        const list = docListeners.get(type) ?? [];
        list.push(fn);
        docListeners.set(type, list);
      },
      removeEventListener: (type: string, fn: (e: unknown) => void) => {
        const list = docListeners.get(type) ?? [];
        docListeners.set(
          type,
          list.filter((f) => f !== fn)
        );
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('aligns HiDPI DPR=2 rendering, InputManager aim vector, and HudUi buff bar coordinates in CSS pixels', () => {
    const { canvas, setTransformSpy, translateSpy } = createMockCanvas();
    const renderer = new GameRenderer(canvas);
    const input = new InputManager(canvas, () => renderer.getCssViewport());

    // Backing buffer scaled to 2x while CSS viewport remains 1280x720
    expect(renderer.getDevicePixelRatio()).toBe(2);
    expect(canvas.width).toBe(2560);
    expect(canvas.height).toBe(1440);
    expect(renderer.getCssViewport()).toEqual({ width: 1280, height: 720 });

    const self = makePlayer({ x: 500, y: 300, radius: 22 });
    renderer.render({
      self,
      players: [],
      enemies: [],
      projectiles: [],
      zones: [],
      xpOrbs: [],
      dt: 0.016,
      nowMs: 1000,
    });

    // Renderer sets DPR transform and centers player at CSS (640, 360) -> translate(640 - 500, 360 - 300)
    expect(setTransformSpy).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0);
    expect(translateSpy).toHaveBeenCalledWith(140, 60);

    // Move mouse 100 CSS px directly to the right of screen center (740, 360)
    canvas.dispatch('mousemove', { clientX: 740, clientY: 360 });
    const cam = renderer.getCameraPosition();
    const aimRight = input.sampleInput(self.x, self.y, cam.x, cam.y);
    expect(aimRight.aimX).toBeCloseTo(1, 5);
    expect(aimRight.aimY).toBeCloseTo(0, 5);

    // Move mouse 100 CSS px directly below screen center (640, 460)
    canvas.dispatch('mousemove', { clientX: 640, clientY: 460 });
    const aimDown = input.sampleInput(self.x, self.y, cam.x, cam.y);
    expect(aimDown.aimX).toBeCloseTo(0, 5);
    expect(aimDown.aimY).toBeCloseTo(1, 5);

    // Buff bar uses CSS viewport so it aligns directly beneath rendered player at (640, 360)
    const buffPos = computePlayerBuffBarPosition(
      self,
      cam,
      renderer.getCssViewport()
    );
    expect(buffPos).toEqual({ left: 640, top: 360 + self.radius + 24 });

    // DPR is capped at 2 even on DPR=3 screens
    (window as unknown as { devicePixelRatio: number }).devicePixelRatio = 3;
    renderer.resize();
    expect(renderer.getDevicePixelRatio()).toBe(2);
    expect(canvas.width).toBe(2560);

    // Clean destroy removes all global and canvas listeners
    input.destroy();
    renderer.destroy();
    expect(windowListeners.get('keydown')?.length ?? 0).toBe(0);
    expect(windowListeners.get('keyup')?.length ?? 0).toBe(0);
    expect(windowListeners.get('mouseup')?.length ?? 0).toBe(0);
    expect(windowListeners.get('blur')?.length ?? 0).toBe(0);
    expect(windowListeners.get('resize')?.length ?? 0).toBe(0);
    expect(docListeners.get('visibilitychange')?.length ?? 0).toBe(0);
    expect(canvas.listenerCount('mousemove')).toBe(0);
    expect(canvas.listenerCount('mousedown')).toBe(0);
    expect(canvas.listenerCount('contextmenu')).toBe(0);
  });

  it('reuses a single playerMap per frame and frustum-culls offscreen enemies in GameRenderer', () => {
    const { canvas, fillTextSpy } = createMockCanvas();
    const renderer = new GameRenderer(canvas);
    const self = makePlayer({ id: 'p_self', x: 0, y: 0 });
    const ally = makePlayer({ id: 'p_ally', name: 'Ally', x: 100, y: 0 });

    const onscreenElite: EnemyNetState = {
      id: 'e_on',
      tier: 'LARGE',
      archetypeId: 'GOLIATH',
      name: 'OnscreenGoliath',
      x: 200,
      y: 0,
      vx: 0,
      vy: 0,
      hp: 800,
      maxHp: 1650,
      radius: 38,
      targetPlayerId: 'p_self',
      tauntedUntil: 0,
      castProgress: 0,
      effects: [],
    };
    const offscreenElite: EnemyNetState = {
      ...onscreenElite,
      id: 'e_off',
      name: 'OffscreenGoliath',
      x: 1500, // strictly outside 1280px wide viewport centered at x=0
      y: 0,
    };

    const mapSetSpy = vi.spyOn(Map.prototype, 'set');
    renderer.render({
      self,
      players: [ally],
      enemies: [onscreenElite, offscreenElite],
      projectiles: [],
      zones: [],
      xpOrbs: [],
      dt: 0.016,
      nowMs: 1000,
    });

    // Only 2 Map.prototype.set calls for playerMap (ally + self) -> built exactly 1x (not 4x = 8 calls!)
    expect(mapSetSpy).toHaveBeenCalledTimes(2);
    mapSetSpy.mockRestore();

    // Onscreen enemy rendered; offscreen enemy culled
    const renderedLabels = fillTextSpy.mock.calls.map((c) => String(c[0]));
    expect(renderedLabels).toContain('OnscreenGoliath');
    expect(renderedLabels).not.toContain('OffscreenGoliath');

    renderer.destroy();
  });

  it('skips redundant SoundEngine AudioParam updates on unchanged flow state and disconnects all transient nodes onended', () => {
    const brightnessSetTarget = vi.fn();
    const masterGainSetTarget = vi.fn();

    const createdOscs: Array<{
      disconnect: ReturnType<typeof vi.fn>;
      onended: (() => void) | null;
    }> = [];
    const createdSources: Array<{
      disconnect: ReturnType<typeof vi.fn>;
      onended: (() => void) | null;
    }> = [];
    const createdTransientGains: Array<{ disconnect: ReturnType<typeof vi.fn> }> = [];
    const createdTransientFilters: Array<{ disconnect: ReturnType<typeof vi.fn> }> = [];
    const createdPanners: Array<{ disconnect: ReturnType<typeof vi.fn> }> = [];

    let gainIdx = 0;
    let filterIdx = 0;

    const makeParam = (onTarget?: ReturnType<typeof vi.fn>) => ({
      value: 0,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
      setTargetAtTime: onTarget ?? vi.fn(),
    });

    const mockCtx = {
      state: 'running',
      currentTime: 2.0,
      sampleRate: 44100,
      destination: { connect: vi.fn(), disconnect: vi.fn() },
      close: vi.fn(() => Promise.resolve()),
      resume: vi.fn(() => Promise.resolve()),
      createGain: vi.fn(() => {
        const idx = gainIdx++;
        const disconnect = vi.fn();
        if (idx > 0) createdTransientGains.push({ disconnect });
        return {
          gain: makeParam(idx === 0 ? masterGainSetTarget : undefined),
          connect: vi.fn(),
          disconnect,
        };
      }),
      createBiquadFilter: vi.fn(() => {
        const idx = filterIdx++;
        const disconnect = vi.fn();
        if (idx > 0) createdTransientFilters.push({ disconnect });
        return {
          type: 'lowpass',
          frequency: makeParam(idx === 0 ? brightnessSetTarget : undefined),
          Q: makeParam(),
          connect: vi.fn(),
          disconnect,
        };
      }),
      createDynamicsCompressor: vi.fn(() => ({
        threshold: makeParam(),
        knee: makeParam(),
        ratio: makeParam(),
        attack: makeParam(),
        release: makeParam(),
        connect: vi.fn(),
        disconnect: vi.fn(),
      })),
      createStereoPanner: vi.fn(() => {
        const disconnect = vi.fn();
        createdPanners.push({ disconnect });
        return {
          pan: makeParam(),
          connect: vi.fn(),
          disconnect,
        };
      }),
      createOscillator: vi.fn(() => {
        const disconnect = vi.fn();
        const osc = {
          type: 'sine',
          frequency: makeParam(),
          connect: vi.fn(),
          disconnect,
          start: vi.fn(),
          stop: vi.fn(),
          onended: null as (() => void) | null,
        };
        createdOscs.push(osc);
        return osc;
      }),
      createBuffer: vi.fn((_ch: number, len: number) => ({
        getChannelData: () => new Float32Array(len),
      })),
      createBufferSource: vi.fn(() => {
        const disconnect = vi.fn();
        const src = {
          buffer: null,
          connect: vi.fn(),
          disconnect,
          start: vi.fn(),
          stop: vi.fn(),
          onended: null as (() => void) | null,
        };
        createdSources.push(src);
        return src;
      }),
    } as unknown as AudioContext;

    let now = 1000;
    const engine = new SoundEngine({
      createAudioContext: () => mockCtx,
      nowMs: () => now,
    });
    engine.setMuted(false);
    engine.unlock();

    // Reset counts after initial context setup
    brightnessSetTarget.mockClear();
    masterGainSetTarget.mockClear();

    const steadyPlayer = makePlayer({
      flow: {
        chain: 5,
        tier: 2,
        meter: 50,
        timerRemaining: 4,
        timerDuration: 5,
        overdriveRemaining: 0,
        overdriveDuration: 6,
        trinityActive: false,
        trinityRoles: ['DD'],
        audioIntensity: 0.6,
      },
    });
    const listener = { x: 0, y: 0, selfId: steadyPlayer.id };

    // First sync applies the new flowIntensity -> 1 brightness + 1 masterGain call
    engine.syncWorldState(steadyPlayer, [], 'FARMING', listener);
    expect(brightnessSetTarget).toHaveBeenCalledTimes(1);
    expect(masterGainSetTarget).toHaveBeenCalledTimes(1);

    // 10 subsequent 25-Hz snapshots with identical flow state -> ZERO extra setTargetAtTime calls
    for (let i = 0; i < 10; i++) {
      engine.syncWorldState(steadyPlayer, [], 'FARMING', listener);
    }
    expect(brightnessSetTarget).toHaveBeenCalledTimes(1);
    expect(masterGainSetTarget).toHaveBeenCalledTimes(1);

    // Trigger panned multi-node voice (2 oscillators + 1 noise source + filters + gains + 1 panner)
    createdOscs.length = 0;
    createdSources.length = 0;
    createdTransientGains.length = 0;
    createdTransientFilters.length = 0;
    createdPanners.length = 0;
    now += 200;
    engine.playShadowMineDetonation(1, 0.5);
    expect(createdPanners).toHaveLength(1);
    expect(createdOscs).toHaveLength(2);
    expect(createdSources).toHaveLength(1);

    // Ending only the first oscillator disconnects its own nodes, NOT the shared panner yet
    createdOscs[0].onended?.();
    expect(createdOscs[0].disconnect).toHaveBeenCalledTimes(1);
    expect(createdPanners[0].disconnect).not.toHaveBeenCalled();

    // Ending remaining sources disconnects every transient node AND the panner
    createdOscs[1].onended?.();
    createdSources[0].onended?.();
    expect(createdOscs[1].disconnect).toHaveBeenCalledTimes(1);
    expect(createdSources[0].disconnect).toHaveBeenCalledTimes(1);
    expect(
      createdTransientGains.every((g) => g.disconnect.mock.calls.length === 1)
    ).toBe(true);
    expect(
      createdTransientFilters.every((f) => f.disconnect.mock.calls.length === 1)
    ).toBe(true);
    expect(createdPanners[0].disconnect).toHaveBeenCalledTimes(1);

    engine.destroy();
  });

  it('shares TickSnapshotContext across multiple humans and keeps ClientPrediction/EntityInterpolator mutation-safe', () => {
    const world = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
    const p1 = world.addPlayer({ id: 'h1', name: 'P1', role: 'DD', x: 0, y: 0 });
    const p2 = world.addPlayer({ id: 'h2', name: 'P2', role: 'HEAL', x: 50, y: 0 });
    world.spawnEnemy('BRUISER', { x: 100, y: 0 });
    world.step(TICK_DT);

    const sharedCtx = createTickSnapshotContext(world);
    const s1 = buildSnapshotForPlayer(world, p1, sharedCtx.events, sharedCtx);
    const s2 = buildSnapshotForPlayer(world, p2, sharedCtx.events, sharedCtx);

    // Shared per-tick objects avoid duplicate computation across human receivers
    expect(s1.worldBoss).toBe(s2.worldBoss);
    expect(s1.microEvent).toBe(s2.microEvent);
    expect(s1.enemies[0]).toBe(s2.enemies[0]);

    // ClientPrediction shallow+effects clone never mutates snapshot.self
    const snapCopy = {
      ...s1,
      self: {
        ...s1.self,
        effects: [{ type: 'SLOW' as const, stacks: 1, remaining: 1.0, magnitude: 0.3 }],
      },
    };
    const pred = new ClientPrediction();
    pred.reconcile(snapCopy);
    pred.applyLocalInput(
      { seq: 1, moveX: 1, moveY: 0, aimX: 1, aimY: 0, ability1: false, ability2: false },
      TICK_DT
    );
    expect(snapCopy.self.effects[0].remaining).toBe(1.0);
    expect(pred.getRawState()!.effects[0].remaining).toBeLessThan(1.0);

    // EntityInterpolator reuses output arrays across frames while interpolating positions accurately
    const interp = new EntityInterpolator();
    interp.pushSnapshot(s1, 1000);
    const s1Moved = {
      ...s1,
      players: s1.players.map((p) => ({ ...p, x: p.x + 100 })),
    };
    interp.pushSnapshot(s1Moved, 1100);
    const viewA = interp.getInterpolatedView(1150); // renderTimeMs = 1050 (t = 0.5)
    expect(viewA.players[0].x).toBeCloseTo(100, 4);
    const playersArrRef = viewA.players;
    const viewB = interp.getInterpolatedView(1200); // renderTimeMs = 1100 (t = 1.0)
    expect(viewB.players).toBe(playersArrRef);
    expect(viewB.players[0].x).toBeCloseTo(150, 4);
  });

  it('provides clean destroy() lifecycle on HudUi, BossHudUi, LobbyUi, and TopNavBar', () => {
    const root = new SimpleMockElement('div');
    const store = new MetaStore();
    const hud = new HudUi(root as unknown as HTMLElement, vi.fn(() => true));
    const bossHud = new BossHudUi(root as unknown as HTMLElement);
    const lobby = new LobbyUi(root as unknown as HTMLElement, vi.fn());
    const topNav = new TopNavBar(root as unknown as HTMLElement, store, {
      onOpenAuthModal: vi.fn(),
      onOpenShop: vi.fn(),
      onOpenBattlePass: vi.fn(),
    });

    hud.destroy();
    bossHud.destroy();
    lobby.destroy();
    topNav.destroy();

    expect(root.children.every((c) => c.removed)).toBe(true);
  });
});
