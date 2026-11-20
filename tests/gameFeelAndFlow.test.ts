import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeSpatialAudioParams,
  getXpPickupFrequency,
  PENTATONIC_XP_FREQS,
  SoundEngine,
  XP_STREAK_WINDOW_MS,
} from '../src/client/audio/soundEngine.js';
import { EntityRenderer } from '../src/client/render/entityRenderer.js';
import { eventToFxSpecs } from '../src/client/render/eventFx.js';
import { ScreenFeedbackController } from '../src/client/render/feedbackEffects.js';
import { HudUi } from '../src/client/ui/hudUi.js';
import { GameWorld } from '../src/server/gameWorld.js';
import { applyDamage, applyHeal } from '../src/server/systems/combat.js';
import { addEffect } from '../src/server/systems/effectSystem.js';
import { getPlayerStats } from '../src/server/systems/perkSystem.js';
import { buildSnapshotForPlayer } from '../src/server/systems/snapshotBuilder.js';
import {
  FLOW_CONFIG,
  FLOW_OVERDRIVE_BONUSES,
  getFlowBonuses,
  getFlowTier,
  TICK_DT,
} from '../src/shared/config.js';
import type {
  EnemyNetState,
  PlayerNetState,
  ZoneNetState,
} from '../src/shared/types.js';

function createMockAudioContext() {
  const startedOscillators: Array<{ type: OscillatorType; startFreq: number }> = [];
  const startedNoiseBuffers: number[] = [];
  const brightnessTargets: number[] = [];

  const makeParam = (initial = 0) => {
    const param = {
      value: initial,
      setValueAtTime: vi.fn((v: number) => {
        param.value = v;
      }),
      linearRampToValueAtTime: vi.fn((v: number) => {
        param.value = v;
      }),
      exponentialRampToValueAtTime: vi.fn((v: number) => {
        param.value = v;
      }),
      setTargetAtTime: vi.fn((v: number) => {
        param.value = v;
      }),
    };
    return param;
  };

  let filterCount = 0;
  const ctx = {
    state: 'running' as AudioContextState,
    currentTime: 1.0,
    sampleRate: 44100,
    destination: { connect: vi.fn() },
    resume: vi.fn(() => Promise.resolve()),
    createGain: vi.fn(() => ({
      gain: makeParam(1),
      connect: vi.fn(),
    })),
    createBiquadFilter: vi.fn(() => {
      const idx = filterCount++;
      const freqParam = makeParam(7600);
      if (idx === 0) {
        freqParam.setTargetAtTime = vi.fn((v: number) => {
          freqParam.value = v;
          brightnessTargets.push(v);
        });
      }
      return {
        type: 'lowpass',
        frequency: freqParam,
        Q: makeParam(1),
        connect: vi.fn(),
      };
    }),
    createDynamicsCompressor: vi.fn(() => ({
      threshold: makeParam(-16),
      knee: makeParam(18),
      ratio: makeParam(6),
      attack: makeParam(0.003),
      release: makeParam(0.12),
      connect: vi.fn(),
    })),
    createStereoPanner: vi.fn(() => ({
      pan: makeParam(0),
      connect: vi.fn(),
    })),
    createOscillator: vi.fn(() => {
      const freq = makeParam(440);
      const osc = {
        type: 'sine' as OscillatorType,
        frequency: freq,
        connect: vi.fn(),
        start: vi.fn(() => {
          startedOscillators.push({ type: osc.type, startFreq: freq.value });
        }),
        stop: vi.fn(),
      };
      return osc;
    }),
    createBuffer: vi.fn((_channels: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    })),
    createBufferSource: vi.fn(() => ({
      buffer: null,
      connect: vi.fn(),
      start: vi.fn(() => {
        startedNoiseBuffers.push(1);
      }),
      stop: vi.fn(),
    })),
  };

  return {
    ctx: ctx as unknown as AudioContext,
    startedOscillators,
    startedNoiseBuffers,
    brightnessTargets,
  };
}

function createMockCanvas2d() {
  let saves = 0;
  let restores = 0;
  const grad = { addColorStop: vi.fn() };
  const ctx = {
    save: () => saves++,
    restore: () => restores++,
    translate: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    setLineDash: vi.fn(),
    createRadialGradient: vi.fn(() => grad),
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
  return { ctx, saves: () => saves, restores: () => restores };
}

class MockElement {
  public id = '';
  public title = '';
  public width = 0;
  public height = 0;
  public style: Record<string, string> = {};
  public children: MockElement[] = [];
  public textContent = '';
  public listeners = new Map<string, () => void>();

  constructor(public readonly tagName: string) {}

  public set innerHTML(val: string) {
    if (val === '') this.children = [];
  }

  public appendChild(child: MockElement): MockElement {
    this.children.push(child);
    return child;
  }

  public addEventListener(event: string, fn: () => void): void {
    this.listeners.set(event, fn);
  }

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

  public findById(id: string): MockElement | null {
    if (this.id === id) return this;
    for (const c of this.children) {
      const f = c.findById(id);
      if (f) return f;
    }
    return null;
  }
}

function makeNetPlayer(overrides: Partial<PlayerNetState> = {}): PlayerNetState {
  return {
    id: 'p1',
    name: 'Nova',
    role: 'DD',
    x: 0,
    y: 0,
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
    effects: [],
    isBot: false,
    dead: false,
    respawnRemaining: 0,
    level: 1,
    xp: 0,
    xpToNext: 200,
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

describe('1. Trinity Flow / Overdrive Server Mechanics', () => {
  it('builds combo chain across x1 -> x5 -> x10 via kills, scales magnet & haste, and decays when idle', () => {
    const world = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
    const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 0, y: 0 });

    const baseStats = getPlayerStats(dd);
    expect(getFlowTier(dd.flowChain)).toBe(0);
    expect(baseStats.orbMagnetRadiusMul).toBeCloseTo(1.0);
    expect(baseStats.attackSpeedMul).toBeCloseTo(1.0);

    // 1 kill -> x1 tier
    const e1 = world.spawnEnemy('SWARMER', { x: 40, y: 0 });
    applyDamage(world, { sourceId: dd.id, targetId: e1.id, amount: 9999 });
    expect(dd.flowChain).toBe(1);
    expect(getFlowTier(dd.flowChain)).toBe(1);
    const tier1Stats = getPlayerStats(dd);
    expect(tier1Stats.orbMagnetRadiusMul).toBeGreaterThan(baseStats.orbMagnetRadiusMul);
    expect(tier1Stats.attackSpeedMul).toBeGreaterThan(baseStats.attackSpeedMul);

    // 4 more kills -> x5 tier
    for (let i = 0; i < 4; i++) {
      const e = world.spawnEnemy('SWARMER', { x: 40, y: 0 });
      applyDamage(world, { sourceId: dd.id, targetId: e.id, amount: 9999 });
    }
    expect(dd.flowChain).toBe(5);
    expect(getFlowTier(dd.flowChain)).toBe(2);
    const tier2Stats = getPlayerStats(dd);
    expect(tier2Stats.orbMagnetRadiusMul).toBeGreaterThan(tier1Stats.orbMagnetRadiusMul);
    expect(tier2Stats.attackSpeedMul).toBeGreaterThan(tier1Stats.attackSpeedMul);

    // Snapshot exposes FlowNetState
    const snap = buildSnapshotForPlayer(world, dd);
    expect(snap.self.flow?.chain).toBe(5);
    expect(snap.self.flow?.tier).toBe(2);
    expect(snap.self.flow?.audioIntensity).toBeGreaterThan(0.5);

    // Let flow timer expire without further combat -> resets cleanly
    world.time += FLOW_CONFIG.timerDurationSec + 0.2;
    world.step(TICK_DT);
    expect(dd.flowChain).toBe(0);
    expect(dd.flowMeter).toBe(0);
    expect(getPlayerStats(dd).orbMagnetRadiusMul).toBeCloseTo(1.0);
  });

  it('keeps Flow alive via targeted ally heals, Tank Magnetic Taunts, and Tank shield blocks', () => {
    const world = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
    const tank = world.addPlayer({ name: 'Tank', role: 'TANK', x: 0, y: 0 });
    const heal = world.addPlayer({ name: 'Heal', role: 'HEAL', x: 100, y: 0 });
    const enemy = world.spawnEnemy('BRUISER', { x: 80, y: 0 });
    world.rebuildSpatialHashes();

    // Tank casts Ability 2 (Magnetic Taunt) hitting enemy -> builds Flow
    tank.lastProcessedInput = {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimX: 1,
      aimY: 0,
      ability1: false,
      ability2: true,
    };
    world.step(TICK_DT);
    expect(tank.flowChain).toBeGreaterThanOrEqual(1);
    expect(tank.flowMeter).toBeGreaterThan(0);

    // Advance past block throttle window, then Tank blocks enemy hit with shield -> increments Flow chain
    world.time += FLOW_CONFIG.blockThrottleSec + 0.1;
    const chainBeforeBlock = tank.flowChain;
    addEffect(tank, {
      type: 'SHIELD',
      sourceId: tank.id,
      magnitude: 80,
      stacks: 1,
      expiresAt: world.time + 5,
      stackRule: 'REFRESH',
    });
    applyDamage(world, {
      sourceId: enemy.id,
      targetId: tank.id,
      amount: 30,
      kind: 'ENEMY_MELEE',
    });
    expect(tank.flowChain).toBe(chainBeforeBlock + 1);

    // Healer heals injured Tank -> builds Healer Flow
    tank.hp = tank.maxHp - 60;
    applyHeal(world, {
      sourceId: heal.id,
      targetId: tank.id,
      amount: 40,
    });
    expect(heal.flowChain).toBe(1);
    expect(heal.flowMeter).toBe(FLOW_CONFIG.healMeterGain);
  });

  it('ignites team-wide TRINITY OVERDRIVE when DD + TANK + HEAL are active nearby, and personal Overdrive when solo', () => {
    // Solo Overdrive test
    const soloWorld = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
    const soloDd = soloWorld.addPlayer({ name: 'SoloDD', role: 'DD', x: 0, y: 0 });
    soloWorld.events = [];
    for (let i = 0; i < 8; i++) {
      const e = soloWorld.spawnEnemy('SWARMER', { x: 30, y: 0 });
      applyDamage(soloWorld, { sourceId: soloDd.id, targetId: e.id, amount: 9999 });
    }
    expect(soloDd.flowOverdriveActive).toBe(true);
    expect(soloDd.flowTrinityActive).toBe(false);
    const soloEvent = soloWorld.events.find((ev) => ev.type === 'flow_overdrive');
    expect(soloEvent).toBeDefined();
    expect(soloEvent?.type === 'flow_overdrive' && soloEvent.isTrinity).toBe(false);
    expect(getPlayerStats(soloDd).orbMagnetRadiusMul).toBeCloseTo(
      FLOW_OVERDRIVE_BONUSES.orbMagnetRadiusMul
    );

    // Trinity Overdrive test (DD + TANK + HEAL all actively contributing nearby)
    const trinityWorld = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
    const dd = trinityWorld.addPlayer({ name: 'DD', role: 'DD', x: 0, y: 0 });
    const tank = trinityWorld.addPlayer({ name: 'Tank', role: 'TANK', x: 120, y: 0 });
    const heal = trinityWorld.addPlayer({ name: 'Heal', role: 'HEAL', x: -120, y: 0 });
    const mob = trinityWorld.spawnEnemy('BRUISER', { x: 150, y: 0 });
    trinityWorld.rebuildSpatialHashes();

    // Tank blocks -> active TANK contribution
    addEffect(tank, {
      type: 'SHIELD',
      sourceId: tank.id,
      magnitude: 100,
      stacks: 1,
      expiresAt: trinityWorld.time + 5,
      stackRule: 'REFRESH',
    });
    applyDamage(trinityWorld, {
      sourceId: mob.id,
      targetId: tank.id,
      amount: 25,
      kind: 'ENEMY_MELEE',
    });

    // Healer heals injured Tank -> active HEAL contribution
    tank.hp = tank.maxHp - 50;
    applyHeal(trinityWorld, { sourceId: heal.id, targetId: tank.id, amount: 30 });

    // DD kills enemies until hitting 100% meter -> triggers team-wide Trinity Overdrive!
    trinityWorld.events = [];
    for (let i = 0; i < 8; i++) {
      const swarmer = trinityWorld.spawnEnemy('SWARMER', { x: 30, y: 0 });
      applyDamage(trinityWorld, {
        sourceId: dd.id,
        targetId: swarmer.id,
        amount: 9999,
      });
    }

    expect(dd.flowOverdriveActive).toBe(true);
    expect(dd.flowTrinityActive).toBe(true);
    expect(tank.flowOverdriveActive).toBe(true);
    expect(tank.flowTrinityActive).toBe(true);
    expect(heal.flowOverdriveActive).toBe(true);
    expect(heal.flowTrinityActive).toBe(true);

    const trinityEvent = trinityWorld.events.find(
      (ev) => ev.type === 'flow_overdrive'
    );
    expect(trinityEvent).toMatchObject({
      type: 'flow_overdrive',
      isTrinity: true,
      trinityRoles: ['DD', 'TANK', 'HEAL'],
    });
  });

  it('emits xp_pickup event when collecting orbs and clears Flow on player death', () => {
    const world = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
    const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 0, y: 0 });
    world.spawnXpOrb({ x: 10, y: 0, value: 25 });
    world.step(TICK_DT);

    const pickupEv = world.lastTickEvents.find((ev) => ev.type === 'xp_pickup');
    expect(pickupEv).toMatchObject({
      type: 'xp_pickup',
      playerId: dd.id,
      value: 25,
    });

    // Build flow then die -> flow resets
    const swarmer = world.spawnEnemy('SWARMER', { x: 20, y: 0 });
    applyDamage(world, { sourceId: dd.id, targetId: swarmer.id, amount: 9999 });
    expect(dd.flowChain).toBe(1);

    applyDamage(world, { sourceId: 'boss', targetId: dd.id, amount: 9999 });
    expect(dd.dead).toBe(true);
    expect(dd.flowChain).toBe(0);
    expect(dd.flowMeter).toBe(0);
  });
});

describe('2. Procedural Web Audio Engine', () => {
  it('climbs the ascending pentatonic scale on rapid XP pickups and resets after idle window', () => {
    let fakeNow = 1000;
    const mockAudio = createMockAudioContext();
    const engine = new SoundEngine({
      createAudioContext: () => mockAudio.ctx,
      nowMs: () => fakeNow,
    });
    engine.setMuted(false);
    engine.unlock();

    const f0 = engine.playXpPickup();
    fakeNow += 120;
    const f1 = engine.playXpPickup();
    fakeNow += 120;
    const f2 = engine.playXpPickup();

    expect(f0).toBe(PENTATONIC_XP_FREQS[0]);
    expect(f1).toBe(PENTATONIC_XP_FREQS[1]);
    expect(f2).toBe(PENTATONIC_XP_FREQS[2]);
    expect(f2).toBeGreaterThan(f1);
    expect(f1).toBeGreaterThan(f0);
    expect(getXpPickupFrequency(99)).toBe(
      PENTATONIC_XP_FREQS[PENTATONIC_XP_FREQS.length - 1]
    );

    // Wait past streak window -> resets back to root note
    fakeNow += XP_STREAK_WINDOW_MS + 100;
    const fReset = engine.playXpPickup();
    expect(fReset).toBe(PENTATONIC_XP_FREQS[0]);
  });

  it('synthesizes distinct procedural sounds for Plasma, Crits, Shadow Mines, Seismic Cleave, Heals, Overdrive & Boss Telegraphs', () => {
    let fakeNow = 5000;
    const mockAudio = createMockAudioContext();
    const engine = new SoundEngine({
      createAudioContext: () => mockAudio.ctx,
      nowMs: () => fakeNow,
    });
    engine.setMuted(false);
    engine.unlock();

    const listener = { x: 0, y: 0, selfId: 'p1' };
    const beforeOsc = () => mockAudio.startedOscillators.length;

    // Plasma salvo
    const o0 = beforeOsc();
    engine.handleEvent(
      { type: 'ability_cast', playerId: 'p1', role: 'DD', slot: 1, x: 0, y: 0, aimX: 1, aimY: 0 },
      listener
    );
    expect(beforeOsc()).toBeGreaterThan(o0);

    // Crit impact
    fakeNow += 200;
    const o1 = beforeOsc();
    engine.handleEvent(
      { type: 'perk_fx', fxKind: 'EXECUTE_CRIT', sourceId: 'p1', x: 50, y: 0 },
      listener
    );
    expect(beforeOsc()).toBeGreaterThan(o1);

    // Shadow mine detonation
    fakeNow += 200;
    const nBefore = mockAudio.startedNoiseBuffers.length;
    engine.handleEvent(
      { type: 'zone_detonate', kind: 'DD_SHADOW_MINE', x: 40, y: 0, radius: 120 },
      listener
    );
    expect(mockAudio.startedNoiseBuffers.length).toBeGreaterThan(nBefore);

    // Seismic Cleave
    fakeNow += 200;
    const o2 = beforeOsc();
    engine.handleEvent(
      { type: 'perk_fx', fxKind: 'SEISMIC_CLEAVE', sourceId: 'p2', x: 80, y: 0 },
      listener
    );
    expect(beforeOsc()).toBeGreaterThan(o2);

    // Heal chime
    fakeNow += 200;
    const o3 = beforeOsc();
    engine.handleEvent(
      { type: 'heal', sourceId: 'p3', targetId: 'p1', effectiveHeal: 34, overheal: 0, x: 0, y: 0, isProc: false },
      listener
    );
    expect(beforeOsc()).toBeGreaterThan(o3);

    // Boss Telegraph Sub-Bass on newly appearing boss hazard zone
    fakeNow += 300;
    const o4 = beforeOsc();
    const bossZone: ZoneNetState = {
      id: 'z_boss_1',
      ownerId: 'boss',
      kind: 'HAZARD_ZONE',
      variant: 'BOSS_VOID_PULSE',
      x: 0,
      y: 0,
      radius: 700,
      remaining: 1.5,
      duration: 1.5,
    };
    engine.syncWorldState(
      makeNetPlayer({
        flow: {
          chain: 10,
          tier: 3,
          meter: 80,
          timerRemaining: 4,
          timerDuration: 5,
          overdriveRemaining: 0,
          overdriveDuration: 6,
          trinityActive: false,
          trinityRoles: ['DD'],
          audioIntensity: 0.82,
        },
      }),
      [bossZone],
      'BOSS_FIGHT',
      listener
    );
    expect(beforeOsc()).toBeGreaterThan(o4);
    expect(mockAudio.brightnessTargets.some((hz) => hz > 12000)).toBe(true);

    // Spatial attenuation drops off cleanly with distance
    const near = computeSpatialAudioParams(50, 0, 0, 0);
    const far = computeSpatialAudioParams(2000, 0, 0, 0);
    expect(near.gain).toBe(1);
    expect(far.gain).toBe(0);
  });
});

describe('3. Tactile Screen Feedback, Enemy Hit-Flash & Neon Vignette', () => {
  it('applies damped micro-screen-shake, enemy hit-flash (white & gold crit), and screen vignette cleanly', () => {
    const feedback = new ScreenFeedbackController();

    feedback.pushEvents(
      [
        {
          type: 'perk_fx',
          fxKind: 'EXECUTE_CRIT',
          sourceId: 'p1',
          x: 120,
          y: 0,
        },
        {
          type: 'damage',
          sourceId: 'p1',
          targetId: 'e1',
          amount: 85,
          absorbed: 0,
          x: 120,
          y: 0,
          kind: 'ABILITY_1',
          isProc: false,
        },
        {
          type: 'damage',
          sourceId: 'p1',
          targetId: 'e2',
          amount: 24,
          absorbed: 0,
          x: 240,
          y: 0,
          kind: 'ABILITY_1',
          isProc: false,
        },
      ],
      0,
      0,
      'p1'
    );

    expect(feedback.getTrauma()).toBeGreaterThan(0.3);
    expect(feedback.getEnemyHitFlashes().get('e1')?.color).toBe('#fef08a');
    expect(feedback.getEnemyHitFlashes().get('e2')?.color).toBe('#ffffff');

    const offset = feedback.step(0.016);
    expect(Math.hypot(offset.offsetX, offset.offsetY)).toBeGreaterThan(0);

    // Render hit-flashing enemy + Overdrive player in EntityRenderer with balanced save/restore
    const mockCanvas = createMockCanvas2d();
    const entityRenderer = new EntityRenderer();
    const enemy: EnemyNetState = {
      id: 'e1',
      tier: 'MEDIUM',
      archetypeId: 'BRUISER',
      name: 'Bruiser',
      x: 120,
      y: 0,
      vx: 0,
      vy: 0,
      hp: 200,
      maxHp: 400,
      radius: 26,
      targetPlayerId: 'p1',
      tauntedUntil: 0,
      castProgress: 0,
      effects: [],
    };
    const lowHpOverdriveSelf = makeNetPlayer({
      hp: 20,
      maxHp: 110,
      flow: {
        chain: 12,
        tier: 3,
        meter: 100,
        timerRemaining: 5,
        timerDuration: 5,
        overdriveRemaining: 4.5,
        overdriveDuration: 7.5,
        trinityActive: true,
        trinityRoles: ['DD', 'TANK', 'HEAL'],
        audioIntensity: 1,
      },
    });

    entityRenderer.render(mockCanvas.ctx, {
      self: lowHpOverdriveSelf,
      players: [],
      enemies: [enemy],
      projectiles: [],
      zones: [],
      xpOrbs: [],
      enemyHitFlashes: feedback.getEnemyHitFlashes(),
      dt: 0.016,
      nowMs: 1000,
    });

    const vignette = feedback.computeVignetteState(lowHpOverdriveSelf, 1000);
    expect(vignette.lowHpAlpha).toBeGreaterThan(0.1);
    expect(vignette.overdriveAlpha).toBeGreaterThan(0.14);

    feedback.renderScreenVignette(
      mockCanvas.ctx,
      1280,
      720,
      lowHpOverdriveSelf,
      1000
    );
    expect(mockCanvas.saves()).toBe(mockCanvas.restores());

    // EventFX maps new xp_pickup and flow_overdrive events cleanly
    const xpFx = eventToFxSpecs(
      { type: 'xp_pickup', playerId: 'p1', x: 10, y: 10, value: 30 },
      () => 0.5
    );
    expect(xpFx.sparks.length).toBeGreaterThan(0);

    const odFx = eventToFxSpecs(
      {
        type: 'flow_overdrive',
        playerId: 'p1',
        x: 0,
        y: 0,
        isTrinity: true,
        trinityRoles: ['DD', 'TANK', 'HEAL'],
        chain: 11,
      },
      () => 0.5
    );
    expect(odFx.burstWaves[0]?.kind).toBe('EXPLOSIVE_STAR');
    expect(odFx.floatingNumbers[0]?.text).toContain('TRINITY OVERDRIVE');
  });
});

describe('4. HUD Flow / Overdrive Panel & Mute Button', () => {
  beforeEach(() => {
    vi.stubGlobal('document', {
      createElement: (tag: string) => new MockElement(tag),
    });
    vi.stubGlobal('window', {
      innerWidth: 1280,
      innerHeight: 720,
      addEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders Flow tiers, Trinity Overdrive state, and toggles audio mute', () => {
    let muted = false;
    const container = new MockElement('div');
    const hud = new HudUi(container as unknown as HTMLElement, () => {
      muted = !muted;
      return muted;
    });

    const badge = container.findById('flow-tier-badge')!;
    const chainCount = container.findById('flow-chain-count')!;
    const muteBtn = container.findById('audio-mute-btn')!;

    hud.update({
      self: makeNetPlayer({
        flow: {
          chain: 12,
          tier: 3,
          meter: 100,
          timerRemaining: 5,
          timerDuration: 5,
          overdriveRemaining: 5.2,
          overdriveDuration: 7.5,
          trinityActive: true,
          trinityRoles: ['DD', 'TANK', 'HEAL'],
          audioIntensity: 1,
        },
      }),
      players: [],
      enemies: [],
      rttMs: 22,
      roomId: 'arena-1',
      audioMuted: false,
    });

    expect(badge.textContent).toContain('TRINITY OVERDRIVE');
    expect(chainCount.textContent).toBe('CHAIN 12');
    expect(muteBtn.textContent).toBe('🔊 SFX');

    muteBtn.listeners.get('click')?.();
    expect(muted).toBe(true);
    expect(muteBtn.textContent).toBe('🔇 MUTED');

    expect(getFlowBonuses(10, false).label).toBe('x10');
    expect(getFlowBonuses(10, true).label).toBe('OVERDRIVE');
  });
});
