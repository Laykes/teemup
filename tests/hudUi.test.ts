import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityInterpolator } from '../src/client/net/interpolation.js';
import {
  BossHudUi,
  computeBossAwakeningMetrics,
} from '../src/client/ui/bossHudUi.js';
import {
  computePlayerBuffBarPosition,
  HudUi,
  sortDisplayEffects,
} from '../src/client/ui/hudUi.js';
import { PerkDraftUi } from '../src/client/ui/perkDraftUi.js';
import { getWorldBossState } from '../src/server/boss/state.js';
import { GameWorld } from '../src/server/gameWorld.js';
import { buildSnapshotForPlayer } from '../src/server/systems/snapshotBuilder.js';
import { BOSS_CONFIG, TICK_DT } from '../src/shared/config.js';
import type { PlayerNetState, WorldBossState } from '../src/shared/types.js';

class MockElement {
  public id = '';
  public title = '';
  public width = 0;
  public height = 0;
  public style: Record<string, string> = {};
  public children: MockElement[] = [];
  private _textContent = '';

  constructor(public readonly tagName: string) {}

  public get textContent(): string {
    return this._textContent;
  }

  public set textContent(val: string) {
    this._textContent = val;
  }

  public set innerHTML(val: string) {
    if (val === '') {
      this.children = [];
    }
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
    for (const child of this.children) {
      const found = child.findById(id);
      if (found) return found;
    }
    return null;
  }
}

function makeSelfPlayer(overrides: Partial<PlayerNetState> = {}): PlayerNetState {
  return {
    id: 'p1',
    name: 'Healer',
    role: 'HEAL',
    x: 100,
    y: 200,
    vx: 0,
    vy: 0,
    aimX: 1,
    aimY: 0,
    hp: 135,
    maxHp: 135,
    shield: 0,
    radius: 23,
    speed: 275,
    dashVx: 0,
    dashVy: 0,
    dashUntil: 0,
    cd1Remaining: 0,
    cd1Total: 0.24,
    cd2Remaining: 0,
    cd2Total: 2.8,
    effects: [],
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

describe('HUD Buff Positioning & Always-Visible Boss Indicator', () => {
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

  describe('1. Server WorldBossState telemetry & Client Interpolation', () => {
    it('includes runTimerTotal, avgLevel, and avgLevelTrigger in getWorldBossState during FARMING', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const p1 = world.addPlayer({ name: 'P1', role: 'DD' });
      const p2 = world.addPlayer({ name: 'P2', role: 'HEAL' });
      p1.level = 3;
      p2.level = 6;

      world.step(TICK_DT);
      const wb = getWorldBossState(world);

      expect(wb.runPhase).toBe('FARMING');
      expect(wb.name).toBe(BOSS_CONFIG.name);
      expect(wb.runTimerTotal).toBe(BOSS_CONFIG.runTimerSec);
      expect(wb.avgLevelTrigger).toBe(BOSS_CONFIG.avgLevelTrigger);
      expect(wb.avgLevel).toBe(4.5);
    });

    it('preserves worldBoss across all EntityInterpolator.getInterpolatedView branches', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const p1 = world.addPlayer({ id: 'p1', name: 'P1', role: 'DD' });
      world.step(TICK_DT);

      const interpolator = new EntityInterpolator();
      expect(interpolator.getInterpolatedView(1000).worldBoss).toBeNull();

      const snap1 = buildSnapshotForPlayer(world, p1);
      interpolator.pushSnapshot(snap1, 1000);

      // Single snapshot branch
      const singleView = interpolator.getInterpolatedView(1020);
      expect(singleView.worldBoss?.runPhase).toBe('FARMING');
      expect(singleView.worldBoss?.name).toBe(BOSS_CONFIG.name);

      // Ahead-of-latest snapshot branch (>= latest.receivedAtMs)
      world.step(TICK_DT);
      const snap2 = buildSnapshotForPlayer(world, p1);
      interpolator.pushSnapshot(snap2, 1040);
      const latestView = interpolator.getInterpolatedView(2000);
      expect(latestView.worldBoss?.runPhase).toBe('FARMING');
    });
  });

  describe('2. Boss Awakening Metrics & Top HUD Banner', () => {
    it('computes formatted countdown, combined time/level progress, and urgency flag', () => {
      const early: WorldBossState = {
        runPhase: 'FARMING',
        name: 'OMEGA CORE',
        hp: 0,
        maxHp: 0,
        bossPhase: 1,
        currentAttack: null,
        countdown: 475,
        enrageAt: 0,
        runTimerTotal: 480,
        avgLevel: 2.5,
        avgLevelTrigger: 10,
      };
      const m1 = computeBossAwakeningMetrics(early);
      expect(m1.timeText).toBe('7:55');
      expect(m1.progress).toBeCloseTo(0.25);
      expect(m1.isUrgent).toBe(false);

      const urgentByLevel: WorldBossState = {
        ...early,
        countdown: 360,
        avgLevel: 8.5,
      };
      const m2 = computeBossAwakeningMetrics(urgentByLevel);
      expect(m2.progress).toBeCloseTo(0.85);
      expect(m2.isUrgent).toBe(true);

      const urgentByTime: WorldBossState = {
        ...early,
        countdown: 45,
        avgLevel: 3,
      };
      const m3 = computeBossAwakeningMetrics(urgentByTime);
      expect(m3.timeText).toBe('0:45');
      expect(m3.isUrgent).toBe(true);
    });

    it('keeps BossHudUi visible at the top during FARMING and switches cleanly across phases', () => {
      const container = new MockElement('div');
      const bossHud = new BossHudUi(container as unknown as HTMLElement);
      const root = container.findById('boss-hud-root')!;
      const farmingBanner = root.findById('boss-awakening-banner')!;

      bossHud.update(
        {
          runPhase: 'FARMING',
          name: 'OMEGA CORE',
          hp: 0,
          maxHp: 0,
          bossPhase: 1,
          currentAttack: null,
          countdown: 420,
          enrageAt: 0,
          runTimerTotal: 480,
          avgLevel: 4.0,
          avgLevelTrigger: 10,
        },
        null
      );

      expect(farmingBanner.style.display).toBe('flex');
      const bannerTexts = farmingBanner.children.flatMap((c) => [
        c.textContent,
        ...c.children.map((gc) => gc.textContent),
      ]);
      expect(bannerTexts.some((t) => t.includes('OMEGA CORE'))).toBe(true);
      expect(bannerTexts.some((t) => t.includes('7:00'))).toBe(true);
      expect(bannerTexts.some((t) => t.includes('AVG LVL 4.0 / 10'))).toBe(true);

      bossHud.update(
        {
          runPhase: 'BOSS_INCOMING',
          name: 'OMEGA CORE',
          hp: 0,
          maxHp: 0,
          bossPhase: 1,
          currentAttack: null,
          countdown: 12,
          enrageAt: 0,
        },
        null
      );
      expect(farmingBanner.style.display).toBe('none');
    });
  });

  describe('3. Player-Anchored Buffs & Non-Overlapping Perk Layout', () => {
    it('orders OVERCHARGE, HASTE, and CDR consistently ahead of other effects', () => {
      const sorted = sortDisplayEffects([
        { type: 'SLOW', stacks: 1, remaining: 1.2 },
        { type: 'CDR', stacks: 1, remaining: 2.1 },
        { type: 'SHIELD', stacks: 1, remaining: 3.0 },
        { type: 'HASTE', stacks: 1, remaining: 2.1 },
        { type: 'OVERCHARGE', stacks: 1, remaining: 2.5 },
      ]);

      expect(sorted.map((e) => e.type)).toEqual([
        'OVERCHARGE',
        'HASTE',
        'CDR',
        'SHIELD',
        'SLOW',
      ]);
    });

    it('positions buff bar right beneath the player orb and avoids overlapping bottom perks', () => {
      const container = new MockElement('div');
      const hud = new HudUi(container as unknown as HTMLElement);
      const perkUi = new PerkDraftUi(
        container as unknown as HTMLElement,
        vi.fn()
      );

      const effectsBar = container.findById('player-effects-bar')!;
      const perksBar = container.findById('active-perks-bar')!;
      const draftPanel = container.findById('perk-draft-panel')!;

      // Active perks sit cleanly above XP bar; level-up draft sits below Boss HUD
      expect(perksBar.style.bottom).toBe('148px');
      expect(draftPanel.style.top).toBe('92px');

      const self = makeSelfPlayer({
        x: 100,
        y: 200,
        radius: 23,
        effects: [
          { type: 'CDR', stacks: 1, remaining: 2.1 },
          { type: 'HASTE', stacks: 1, remaining: 2.1 },
          { type: 'OVERCHARGE', stacks: 1, remaining: 2.4 },
        ],
      });

      hud.update({
        self,
        players: [],
        enemies: [],
        rttMs: 25,
        roomId: 'arena-1',
        camera: { x: 100, y: 200 },
        viewport: { width: 1280, height: 720 },
      });
      perkUi.update(self);

      const expectedPos = computePlayerBuffBarPosition(
        self,
        { x: 100, y: 200 },
        { width: 1280, height: 720 }
      );
      expect(expectedPos).toEqual({ left: 640, top: 407 });
      expect(effectsBar.style.display).toBe('flex');
      expect(effectsBar.style.left).toBe('640.0px');
      expect(effectsBar.style.top).toBe('407.0px');
      expect(effectsBar.children.map((c) => c.textContent)).toEqual([
        '⚡ OVERCHARGE (2.4s)',
        '» HASTE (2.1s)',
        '⏱ CDR (2.1s)',
      ]);

      // Hides when dead or effects expire
      hud.update({
        self: makeSelfPlayer({ dead: true, effects: self.effects }),
        players: [],
        enemies: [],
        rttMs: 25,
        roomId: 'arena-1',
      });
      expect(effectsBar.style.display).toBe('none');
    });

    it('keeps player-anchored buff bar position rock-steady as smoothed player and camera move together', () => {
      const container = new MockElement('div');
      const hud = new HudUi(container as unknown as HTMLElement);
      const effectsBar = container.findById('player-effects-bar')!;

      const effects = [
        { type: 'OVERCHARGE' as const, stacks: 1, remaining: 2.4 },
      ];

      // Simulate multiple frames moving rapidly at 60fps with camera locked to self
      for (let i = 0; i < 10; i++) {
        const pos = 100 + i * 4.83;
        const self = makeSelfPlayer({
          x: pos,
          y: pos * 0.5,
          radius: 23,
          effects,
        });
        hud.update({
          self,
          players: [],
          enemies: [],
          rttMs: 20,
          roomId: 'arena-1',
          camera: { x: self.x, y: self.y },
          viewport: { width: 1280, height: 720 },
        });
        expect(effectsBar.style.left).toBe('640.0px');
        expect(effectsBar.style.top).toBe('407.0px');
      }
    });
  });
});
