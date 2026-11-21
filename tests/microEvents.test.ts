import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SoundEngine } from '../src/client/audio/soundEngine.js';
import { EntityInterpolator } from '../src/client/net/interpolation.js';
import {
  ENEMY_VISUAL_RENDERERS,
  EntityRenderer,
} from '../src/client/render/entityRenderer.js';
import { eventToFxSpecs } from '../src/client/render/eventFx.js';
import { ScreenFeedbackController } from '../src/client/render/feedbackEffects.js';
import { FxRenderer } from '../src/client/render/fxRenderer.js';
import { HudUi } from '../src/client/ui/hudUi.js';
import { PerkDraftUi } from '../src/client/ui/perkDraftUi.js';
import { resetArenaForNextRun } from '../src/server/boss/runState.js';
import { GameWorld } from '../src/server/gameWorld.js';
import { applyDamage } from '../src/server/systems/combat.js';
import { addEffect } from '../src/server/systems/effectSystem.js';
import {
  getActiveMicroEventXpMultiplier,
  getMicroEventNetState,
  triggerMicroEvent,
} from '../src/server/microEvents/index.js';
import { choosePerk, removePerksAboveLevel } from '../src/server/systems/perkSystem.js';
import {
  buildMinimapMessage,
  buildSnapshotForPlayer,
} from '../src/server/systems/snapshotBuilder.js';
import {
  ENEMY_ARCHETYPES,
  MICRO_EVENT_CONFIG,
  TICK_DT,
} from '../src/shared/config.js';
import { PERK_REGISTRY, rollEpicPerkChoices } from '../src/shared/perks.js';
import type {
  EnemyNetState,
  MicroEventKind,
  MicroEventNetState,
  PlayerNetState,
} from '../src/shared/types.js';

function createSeededRng(seed = 42): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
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

  constructor(public readonly tagName: string) {}

  public set innerHTML(val: string) {
    if (val === '') this.children = [];
  }

  public appendChild(child: MockElement): MockElement {
    this.children.push(child);
    return child;
  }

  public addEventListener(): void {}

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
      const found = c.findById(id);
      if (found) return found;
    }
    return null;
  }
}

function makeNetPlayer(overrides: Partial<PlayerNetState> = {}): PlayerNetState {
  return {
    id: 'p1',
    name: 'Nova',
    role: 'DD',
    x: 1200,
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
    level: 2,
    xp: 220,
    xpToNext: 857,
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

describe('Dynamic Arena Micro-Events', () => {
  describe('1. Scheduler, Rotation & Boss Phase Lifecycle', () => {
    it('schedules micro-events automatically on ~90s cadence during FARMING without back-to-back repeats', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        microEventsEnabled: true,
        rng: createSeededRng(7),
        microEventConfig: {
          firstEventSec: 5,
          intervalSec: 90,
          riftRunner: { durationSec: 2 },
          swarmFrenzy: { durationSec: 2 },
          overchargeShrine: { maxEventDurationSec: 2 },
        },
      });
      world.addPlayer({ name: 'Scout', role: 'DD', x: 1600, y: 0 });

      // Before firstEventSec, no event triggers
      for (let i = 0; i < 4; i++) {
        world.step(1.0);
      }
      expect(world.microEventState.active).toBeNull();

      // Advance past firstEventSec -> first micro-event launches
      world.step(1.2);
      const firstKind = world.microEventState.active?.kind;
      expect(firstKind).toBeDefined();

      // Let it resolve, then advance ~90s for the 2nd and 3rd events
      const seenKinds: MicroEventKind[] = [firstKind!];
      for (let cycle = 0; cycle < 2; cycle++) {
        // Expire current event
        world.time += 3;
        world.step(TICK_DT);
        expect(world.microEventState.active).toBeNull();

        // Jump runElapsedSec just past the ~90s cadence
        world.bossState.runElapsedSec =
          world.microEventState.nextEventAtRunElapsed;
        world.step(TICK_DT);
        const nextKind = world.microEventState.active?.kind;
        expect(nextKind).toBeDefined();
        expect(nextKind).not.toBe(seenKinds[seenKinds.length - 1]);
        seenKinds.push(nextKind!);
      }

      // Shuffled bag covers all 3 distinct event types across first 3 triggers
      expect(new Set(seenKinds).size).toBe(3);
    });

    it('cleans up active micro-events when boss awakening starts and resets scheduler on next run', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        microEventsEnabled: true,
        bossConfig: { runTimerSec: 120, announceSec: 10 },
        rng: createSeededRng(11),
      });
      world.addPlayer({ name: 'Tank', role: 'TANK', x: 1400, y: 0 });

      triggerMicroEvent(world, 'SWARM_FRENZY', { x: 1400, y: 0 });
      expect(world.microEventState.active?.kind).toBe('SWARM_FRENZY');
      expect(world.enemies.size).toBeGreaterThan(0);

      // Boss awakening starts -> micro-event & its temporary swarmers clean up immediately
      world.bossState.runElapsedSec = 121;
      world.step(TICK_DT);
      expect(world.bossState.runPhase).toBe('BOSS_INCOMING');
      expect(world.microEventState.active).toBeNull();
      expect(world.enemies.size).toBe(0);

      // Resetting arena resets micro-event scheduler back to firstEventSec
      resetArenaForNextRun(world, { preserveProgression: false });
      expect(world.microEventState.active).toBeNull();
      expect(world.microEventState.nextEventAtRunElapsed).toBe(
        MICRO_EVENT_CONFIG.firstEventSec
      );
    });
  });

  describe('2. Rift Runner (Loot-Goblin)', () => {
    it('flees away from players, reacts to slow/stun, and explodes into a 24-orb XP fountain + free perk draft when killed in 20s', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        microEventsEnabled: true,
        rng: createSeededRng(21),
      });
      const dd = world.addPlayer({ name: 'Hunter', role: 'DD', x: 1200, y: 0 });
      const ally = world.addPlayer({ name: 'Medic', role: 'HEAL', x: 1350, y: 50 });

      const active = triggerMicroEvent(world, 'RIFT_RUNNER', { x: 1500, y: 0 });
      const runner = world.enemies.get(active.runnerEntityId!)!;
      expect(runner).toBeDefined();
      expect(runner.archetypeId).toBe('RIFT_RUNNER');
      expect(active.duration).toBe(20);

      // Step several ticks -> Rift Runner actively flees away from players
      const startX = runner.x;
      const startY = runner.y;
      for (let i = 0; i < 15; i++) {
        world.step(TICK_DT);
      }
      const movedDist = Math.hypot(runner.x - startX, runner.y - startY);
      expect(movedDist).toBeGreaterThan(80);
      expect(world.microEventState.active?.x).toBe(Math.round(runner.x));

      // Stun freezes the Rift Runner in place
      addEffect(runner, {
        type: 'STUN',
        sourceId: dd.id,
        magnitude: 1,
        stacks: 1,
        expiresAt: world.time + 1.0,
        stackRule: 'REFRESH',
      });
      const stunnedX = runner.x;
      const stunnedY = runner.y;
      world.step(TICK_DT);
      expect(runner.x).toBe(stunnedX);
      expect(runner.y).toBe(stunnedY);

      // Kill Rift Runner before 20s expires -> 24-orb XP fountain + free Perk Draft!
      world.xpOrbs.clear();
      world.events = [];
      const res = applyDamage(world, {
        sourceId: dd.id,
        targetId: runner.id,
        amount: 99999,
      });
      expect(res.killed).toBe(true);

      expect(world.microEventState.active).toBeNull();
      expect(world.microEventState.resolved?.phase).toBe('COMPLETED');
      expect(world.xpOrbs.size).toBe(MICRO_EVENT_CONFIG.riftRunner.fountainOrbCount);
      for (const orb of world.xpOrbs.values()) {
        expect(orb.value).toBe(MICRO_EVENT_CONFIG.riftRunner.fountainOrbXp);
      }

      // Both killer & nearby active ally receive a free perk draft protected by bonusPerkCount
      expect(dd.pendingDrafts.length).toBe(1);
      expect(dd.bonusPerkCount).toBe(1);
      expect(ally.pendingDrafts.length).toBe(1);
      expect(ally.bonusPerkCount).toBe(1);

      // Pick the bonus perk and verify death level-drop doesn't strip bonus perk
      const pickedId = dd.pendingDrafts[0].choices[0];
      expect(choosePerk(dd, pickedId, () => world.random())).toBe(true);
      removePerksAboveLevel(dd, 1);
      expect(dd.activePerks[pickedId]).toBe(1);

      const completedEv = world.events.find(
        (ev) => ev.type === 'micro_event' && ev.phase === 'COMPLETED'
      );
      expect(completedEv).toBeDefined();
    });

    it('despawns and fails cleanly if Rift Runner survives past 20s', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        microEventsEnabled: true,
        rng: createSeededRng(22),
      });
      world.addPlayer({ name: 'Late', role: 'DD', x: -2000, y: 0 });

      const active = triggerMicroEvent(world, 'RIFT_RUNNER', { x: 1600, y: 0 });
      const runnerId = active.runnerEntityId!;
      expect(world.enemies.has(runnerId)).toBe(true);

      world.time += 20.5;
      world.step(TICK_DT);

      expect(world.microEventState.active).toBeNull();
      expect(world.microEventState.resolved?.phase).toBe('FAILED');
      expect(world.enemies.has(runnerId)).toBe(false);
    });
  });

  describe('3. Swarm Frenzy (25s Waves + 2× XP)', () => {
    it('spawns dense Swarmer waves, applies 2× XP on kills, tracks killsCount, and cleans up after 25s', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        microEventsEnabled: true,
        rng: createSeededRng(31),
      });
      const dd = world.addPlayer({ name: 'Blaster', role: 'DD', x: 1600, y: 0 });

      expect(getActiveMicroEventXpMultiplier(world)).toBe(1);

      const active = triggerMicroEvent(world, 'SWARM_FRENZY', { x: 1600, y: 0 });
      expect(active.duration).toBe(25);
      expect(getActiveMicroEventXpMultiplier(world)).toBe(2);
      expect(world.enemies.size).toBe(MICRO_EVENT_CONFIG.swarmFrenzy.swarmersPerWave);

      // Killing a frenzy swarmer drops 2× normal Swarmer XP (36 instead of 18) and increments killsCount
      const firstSwarmer = Array.from(world.enemies.values())[0];
      world.xpOrbs.clear();
      applyDamage(world, {
        sourceId: dd.id,
        targetId: firstSwarmer.id,
        amount: 9999,
      });
      const droppedOrb = Array.from(world.xpOrbs.values())[0];
      expect(droppedOrb).toBeDefined();
      expect(droppedOrb.value).toBe(ENEMY_ARCHETYPES.SWARMER.xpDrop * 2);
      expect(active.killsCount).toBe(1);

      // Advance past wave interval -> spawns 2nd dense wave
      world.time += MICRO_EVENT_CONFIG.swarmFrenzy.waveIntervalSec + 0.1;
      world.step(TICK_DT);
      expect(world.enemies.size).toBeGreaterThan(
        MICRO_EVENT_CONFIG.swarmFrenzy.swarmersPerWave
      );

      // Advance past 25s -> event completes, 2× XP ends, leftover frenzy swarmers despawn
      world.time = active.expiresAt + 0.1;
      world.step(TICK_DT);
      expect(world.microEventState.active).toBeNull();
      expect(world.microEventState.resolved?.phase).toBe('COMPLETED');
      expect(getActiveMicroEventXpMultiplier(world)).toBe(1);
      expect(world.enemies.size).toBe(0);
    });
  });

  describe('4. Overcharge-Shrine (15s Shrinking Neon Circle + Elites -> Team Buff + Epic Perk)', () => {
    it('shrinks circle from 340 -> 150 while holding, spawns Bruiser/Spitter/Goliath elite waves, and rewards Team Buff + Guaranteed EPIC Perk Draft', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        microEventsEnabled: true,
        rng: createSeededRng(41),
      });
      const tank = world.addPlayer({ name: 'Aegis', role: 'TANK', x: 1600, y: 0 });
      const dd = world.addPlayer({ name: 'Nova', role: 'DD', x: 1640, y: 20 });
      tank.hp = Math.round(tank.maxHp * 0.5);

      const active = triggerMicroEvent(world, 'OVERCHARGE_SHRINE', {
        x: 1600,
        y: 0,
      });
      expect(active.radius).toBe(MICRO_EVENT_CONFIG.overchargeShrine.startRadius);

      // Wave 0 elites spawned immediately (Bruiser + Spitter)
      const initialArchetypes = Array.from(world.enemies.values()).map(
        (e) => e.archetypeId
      );
      expect(initialArchetypes).toContain('BRUISER');
      expect(initialArchetypes).toContain('SPITTER');

      // Hold inside for 8 seconds (~53% progress) -> circle shrinks and Wave 2 spawns
      for (let i = 0; i < 80; i++) {
        // Keep tank & dd alive and inside while elites attack
        tank.hp = Math.round(tank.maxHp * 0.6);
        dd.hp = dd.maxHp;
        world.step(0.1);
      }
      expect(world.microEventState.active).not.toBeNull();
      expect(active.radius).toBeLessThan(
        MICRO_EVENT_CONFIG.overchargeShrine.startRadius - 60
      );
      expect(active.playersInside).toBe(2);

      // Hold to 12 seconds (80% progress) -> Goliath elite wave spawns at 70%!
      for (let i = 0; i < 40; i++) {
        tank.hp = Math.round(tank.maxHp * 0.6);
        dd.hp = dd.maxHp;
        world.step(0.1);
      }
      const midArchetypes = Array.from(world.enemies.values()).map(
        (e) => e.archetypeId
      );
      expect(midArchetypes).toContain('GOLIATH');

      // Hold the final 3.5 seconds -> reaches 15s hold and completes!
      for (let i = 0; i < 35; i++) {
        tank.hp = Math.round(tank.maxHp * 0.6);
        dd.hp = dd.maxHp;
        world.step(0.1);
        if (!world.microEventState.active) break;
      }

      expect(world.microEventState.active).toBeNull();
      expect(world.microEventState.resolved?.phase).toBe('COMPLETED');

      // Both defenders receive the full Team Overcharge Buff (OVERCHARGE + HASTE + CDR + SHIELD)
      for (const defender of [tank, dd]) {
        const effTypes = new Set(defender.effects.map((e) => e.type));
        expect(effTypes.has('OVERCHARGE')).toBe(true);
        expect(effTypes.has('HASTE')).toBe(true);
        expect(effTypes.has('CDR')).toBe(true);
        expect(effTypes.has('SHIELD')).toBe(true);

        // Guaranteed EPIC Perk Draft: every offered card is a role-signature EPIC perk!
        expect(defender.pendingDrafts.length).toBe(1);
        expect(defender.pendingDrafts[0].isEpic).toBe(true);
        for (const perkId of defender.pendingDrafts[0].choices) {
          const def = PERK_REGISTRY[perkId];
          expect(def.rarity).toBe('EPIC');
          expect(def.role).toBe(defender.role);
        }
      }

      // Shrine Overcharge Discharge stuns surviving nearby enemies
      const stunnedElites = Array.from(world.enemies.values()).filter((e) =>
        e.effects.some((eff) => eff.type === 'STUN')
      );
      expect(stunnedElites.length).toBeGreaterThan(0);

      // rollEpicPerkChoices helper guarantees EPIC-only choices for any role
      const epicHeal = rollEpicPerkChoices('HEAL', {}, createSeededRng(99), 3);
      expect(epicHeal).toHaveLength(3);
      expect(epicHeal.every((p) => p.rarity === 'EPIC' && p.role === 'HEAL')).toBe(
        true
      );
    });
  });

  describe('5. Snapshots, Minimap, Interpolation & Bot Reactions', () => {
    it('delivers microEvent state & arena-wide micro_event notifications beyond AOI and preserves them in EntityInterpolator', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        microEventsEnabled: true,
        rng: createSeededRng(51),
      });
      // Player placed on the far opposite side of the arena (> 3000px away, well past 1600px AOI)
      const farPlayer = world.addPlayer({
        id: 'p_far',
        name: 'FarScout',
        role: 'DD',
        x: -2000,
        y: 0,
      });

      triggerMicroEvent(world, 'RIFT_RUNNER', { x: 1800, y: 0 });
      const snap = buildSnapshotForPlayer(world, farPlayer);
      expect(snap.microEvent?.kind).toBe('RIFT_RUNNER');
      expect(snap.microEvent?.phase).toBe('ACTIVE');
      expect(snap.events.some((e) => e.type === 'micro_event')).toBe(true);

      const minimap = buildMinimapMessage(world);
      expect(minimap.microEvent?.kind).toBe('RIFT_RUNNER');
      // Rift Runner uses dedicated microEvent beacon instead of duplicating a red elite dot
      expect(
        minimap.largeEnemies.some((e) => e.id === snap.microEvent?.targetEnemyId)
      ).toBe(false);

      const interpolator = new EntityInterpolator();
      interpolator.pushSnapshot(snap, 1000);
      expect(interpolator.getInterpolatedView(1000).microEvent?.kind).toBe(
        'RIFT_RUNNER'
      );
      expect(interpolator.getInterpolatedView(2000).microEvent?.kind).toBe(
        'RIFT_RUNNER'
      );
    });

    it('causes arena bots to rush toward an active Overcharge Shrine and prioritize Rift Runner', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        microEventsEnabled: true,
        rng: createSeededRng(61),
      });
      const bot = world.addPlayer({
        name: 'BotDD',
        role: 'DD',
        isBot: true,
        x: 1100,
        y: 0,
      });
      triggerMicroEvent(world, 'OVERCHARGE_SHRINE', { x: 1700, y: 0 });

      const startDist = Math.hypot(1700 - bot.x, 0 - bot.y);
      for (let i = 0; i < 35; i++) {
        world.step(TICK_DT);
      }
      const endDist = Math.hypot(1700 - bot.x, 0 - bot.y);
      expect(endDist).toBeLessThan(startDist - 150);
    });
  });

  describe('6. Client Visuals, Audio & HUD Integration', () => {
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

    it('renders RIFT_RUNNER sprite, Shrine shrinking neon ring, Swarm Frenzy ring, and offscreen pointer with balanced canvas state', () => {
      const mock = createMockCanvas2d();
      const entityRenderer = new EntityRenderer();
      const fxRenderer = new FxRenderer();
      const feedback = new ScreenFeedbackController();

      expect('RIFT_RUNNER' in ENEMY_VISUAL_RENDERERS).toBe(true);

      const runner: EnemyNetState = {
        id: 'e_rr',
        tier: 'LARGE',
        archetypeId: 'RIFT_RUNNER',
        name: 'Rift Runner',
        x: 1400,
        y: 0,
        vx: 220,
        vy: 60,
        hp: 700,
        maxHp: 950,
        radius: 25,
        targetPlayerId: null,
        tauntedUntil: 0,
        castProgress: 0,
        effects: [],
      };
      const self = makeNetPlayer({ x: 1600, y: 0 });

      entityRenderer.render(mock.ctx, {
        self,
        players: [],
        enemies: [runner],
        projectiles: [],
        zones: [],
        xpOrbs: [],
        dt: 0.016,
        nowMs: 5000,
      });

      const shrineState: MicroEventNetState = {
        id: 'me_1',
        kind: 'OVERCHARGE_SHRINE',
        phase: 'ACTIVE',
        title: 'OVERCHARGE SHRINE',
        subtitle: 'Hold inside the shrinking neon ring!',
        x: 1600,
        y: 0,
        radius: 240,
        maxRadius: 340,
        minRadius: 150,
        remaining: 20,
        duration: 35,
        progress: 0.5,
        playersInside: 2,
        holdRemaining: 7.5,
      };
      fxRenderer.renderMicroEventWorldFx(mock.ctx, shrineState, [], self, 5000);

      const frenzyState: MicroEventNetState = {
        id: 'me_2',
        kind: 'SWARM_FRENZY',
        phase: 'ACTIVE',
        title: 'SWARM FRENZY',
        subtitle: '2× XP Waves!',
        x: 2600,
        y: 900,
        radius: 640,
        remaining: 18,
        duration: 25,
        progress: 0.28,
        xpMultiplier: 2,
        killsCount: 12,
      };
      fxRenderer.renderMicroEventWorldFx(mock.ctx, frenzyState, [], self, 5000);
      fxRenderer.renderMicroEventOffscreenPointer(
        mock.ctx,
        1280,
        720,
        1600,
        0,
        frenzyState,
        5000
      );

      expect(mock.saves()).toBeGreaterThan(10);
      expect(mock.saves()).toBe(mock.restores());

      // EventFX + ScreenFeedback react to micro_event WorldEvents
      const fx = eventToFxSpecs(
        {
          type: 'micro_event',
          eventId: 'me_1',
          kind: 'RIFT_RUNNER',
          phase: 'COMPLETED',
          x: 1400,
          y: 0,
          rewardText: 'XP FOUNTAIN + FREE PERK DRAFT!',
        },
        () => 0.5
      );
      expect(fx.burstWaves.length).toBeGreaterThan(0);
      expect(fx.floatingNumbers[0]?.text).toContain('XP FOUNTAIN');

      feedback.pushEvents(
        [
          {
            type: 'micro_event',
            eventId: 'me_1',
            kind: 'OVERCHARGE_SHRINE',
            phase: 'STARTED',
            x: 1600,
            y: 0,
          },
        ],
        0,
        0,
        'p1'
      );
      expect(feedback.getTrauma()).toBeGreaterThan(0.2);
    });

    it('updates HudUi micro-event panel, PerkDraftUi EPIC banner, and synthesizes SoundEngine cues', () => {
      const container = new MockElement('div');
      const hud = new HudUi(container as unknown as HTMLElement);
      const perkUi = new PerkDraftUi(container as unknown as HTMLElement, vi.fn());

      const eventPanel = container.findById('micro-event-panel')!;
      const eventTitle = container.findById('micro-event-title')!;
      const eventStatus = container.findById('micro-event-status')!;

      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        microEventsEnabled: true,
      });
      const selfServer = world.addPlayer({ name: 'Nova', role: 'DD', x: 1600, y: 0 });
      triggerMicroEvent(world, 'SWARM_FRENZY', { x: 1600, y: 0 });
      const microEvent = getMicroEventNetState(world)!;

      hud.update({
        self: makeNetPlayer({ x: selfServer.x, y: selfServer.y }),
        players: [],
        enemies: [],
        microEvent,
        rttMs: 20,
        roomId: 'arena-1',
      });

      expect(eventPanel.style.display).toBe('flex');
      expect(eventTitle.textContent).toContain('SWARM FRENZY');
      expect(eventStatus.textContent).toContain('2× XP');

      // PerkDraftUi shows EPIC header when pendingDraftEpic is true
      const epicSelf = makeNetPlayer({
        pendingDrafts: [['dd_aoe_splash', 'dd_multishot', 'dd_chain']],
        pendingDraftCount: 1,
        pendingDraftEpic: true,
      });
      perkUi.update(epicSelf);
      const draftPanel = container.findById('perk-draft-panel')!;
      expect(draftPanel.style.display).toBe('flex');
      const headerTexts = draftPanel.children.flatMap((c) => [
        c.textContent,
        ...c.children.map((gc) => gc.textContent),
      ]);
      expect(headerTexts.some((t) => t.includes('EPIC PERK DRAFT'))).toBe(true);

      // SoundEngine plays distinct cues for micro_event even from far away
      const startedOscs: number[] = [];
      const makeParam = () => ({
        value: 0,
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
        setTargetAtTime: vi.fn(),
      });
      const audioCtx = {
        state: 'running',
        currentTime: 1,
        sampleRate: 44100,
        destination: { connect: vi.fn() },
        resume: vi.fn(() => Promise.resolve()),
        createGain: vi.fn(() => ({ gain: makeParam(), connect: vi.fn() })),
        createBiquadFilter: vi.fn(() => ({
          type: 'lowpass',
          frequency: makeParam(),
          Q: makeParam(),
          connect: vi.fn(),
        })),
        createDynamicsCompressor: vi.fn(() => ({
          threshold: makeParam(),
          knee: makeParam(),
          ratio: makeParam(),
          attack: makeParam(),
          release: makeParam(),
          connect: vi.fn(),
        })),
        createOscillator: vi.fn(() => ({
          type: 'triangle',
          frequency: makeParam(),
          connect: vi.fn(),
          start: vi.fn(() => startedOscs.push(1)),
          stop: vi.fn(),
        })),
      } as unknown as AudioContext;

      let fakeNow = 1000;
      const engine = new SoundEngine({
        createAudioContext: () => audioCtx,
        nowMs: () => fakeNow,
      });
      engine.setMuted(false);
      engine.unlock();

      engine.handleEvent(
        {
          type: 'micro_event',
          eventId: 'me_1',
          kind: 'RIFT_RUNNER',
          phase: 'STARTED',
          x: 2800,
          y: 2800,
        },
        { x: -2800, y: -2800, selfId: 'p1' }
      );
      expect(startedOscs.length).toBeGreaterThanOrEqual(4);

      fakeNow += 500;
      const beforeComplete = startedOscs.length;
      engine.handleEvent(
        {
          type: 'micro_event',
          eventId: 'me_1',
          kind: 'OVERCHARGE_SHRINE',
          phase: 'COMPLETED',
          x: 2800,
          y: 2800,
        },
        { x: -2800, y: -2800, selfId: 'p1' }
      );
      expect(startedOscs.length).toBeGreaterThan(beforeComplete + 3);
    });
  });
});
