import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityInterpolator } from '../src/client/net/interpolation.js';
import {
  BossHudUi,
  computeBossAwakeningMetrics,
} from '../src/client/ui/bossHudUi.js';
import {
  computePlayerBuffBarPosition,
  formatLeaderboardDamage,
  HudUi,
  sortDisplayEffects,
} from '../src/client/ui/hudUi.js';
import { PerkDraftUi } from '../src/client/ui/perkDraftUi.js';
import { resetArenaForNextRun } from '../src/server/boss/runState.js';
import { getWorldBossState } from '../src/server/boss/state.js';
import { GameWorld } from '../src/server/gameWorld.js';
import { applyDamage } from '../src/server/systems/combat.js';
import {
  buildDamageLeaderboard,
  buildMinimapMessage,
  buildSnapshotForPlayer,
} from '../src/server/systems/snapshotBuilder.js';
import { BOSS_CONFIG, MAX_PROC_DEPTH, TICK_DT } from '../src/shared/config.js';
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

    it('renders dynamic phase threshold ticks and mechanicHint during BOSS_FIGHT', () => {
      const container = new MockElement('div');
      const bossHud = new BossHudUi(container as unknown as HTMLElement);
      const root = container.findById('boss-hud-root')!;

      bossHud.update(
        {
          runPhase: 'BOSS_FIGHT',
          bossId: 'PYROCLAST_TITAN',
          name: 'PYROCLAST TITAN',
          subtitle: 'Ember Barrages & Team Soak',
          hp: 10000,
          maxHp: 15200,
          bossPhase: 2,
          phaseThresholds: [0.7, 0.35],
          currentAttack: 'Solar Convergence',
          mechanicHint: 'STACK IN GOLD CIRCLE TO SPLIT DAMAGE!',
          countdown: 240,
          enrageAt: 360,
        },
        null
      );

      const allElements: MockElement[] = [];
      const walk = (el: MockElement) => {
        allElements.push(el);
        for (const c of el.children) walk(c);
      };
      walk(root);

      expect(allElements.some((el) => el.style.left === '70%')).toBe(true);
      expect(allElements.some((el) => el.style.left === '35%')).toBe(true);
      expect(
        allElements.some((el) =>
          el.textContent.includes('Solar Convergence — STACK IN GOLD CIRCLE TO SPLIT DAMAGE!')
        )
      ).toBe(true);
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

  describe('4. Bottom-Right Minimap & Top-Right Top-10 Session Damage Leaderboard', () => {
    it('accumulates player damage (including procs) across the session and persists through death and run resets', () => {
      const world = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
      const dd = world.addPlayer({ id: 'p_dd', name: 'Blaze', role: 'DD', x: 0, y: 0 });
      const tank = world.addPlayer({ id: 'p_tank', name: 'Aegis', role: 'TANK', x: 100, y: 0 });
      const dummy = world.spawnEnemy('GOLIATH', { x: 120, y: 0 });
      dummy.maxHp = 10000;
      dummy.hp = 10000;

      // Direct hit + proc hit at MAX_PROC_DEPTH both count toward session damage
      applyDamage(world, {
        sourceId: dd.id,
        targetId: dummy.id,
        amount: 250,
        kind: 'ABILITY_1',
      });
      applyDamage(world, {
        sourceId: dd.id,
        targetId: dummy.id,
        amount: 125,
        kind: 'PROC',
        isProc: true,
        procDepth: MAX_PROC_DEPTH,
      });

      // Enemy hitting player does NOT add damage to any player
      applyDamage(world, {
        sourceId: dummy.id,
        targetId: tank.id,
        amount: 40,
        kind: 'ENEMY_MELEE',
      });

      expect(dd.sessionDamageDealt).toBe(375);
      expect(tank.sessionDamageDealt).toBe(0);

      // Immune target deals 0 damage
      dummy.innateDamageTakenMul = 0;
      dummy.effectsDirty = true;
      applyDamage(world, {
        sourceId: dd.id,
        targetId: dummy.id,
        amount: 500,
        kind: 'ABILITY_2',
      });
      expect(dd.sessionDamageDealt).toBe(375);

      // Killing player & resetting arena for next run keeps session damage intact
      applyDamage(world, {
        sourceId: dummy.id,
        targetId: dd.id,
        amount: 99999,
        kind: 'ENEMY_MELEE',
      });
      expect(dd.dead).toBe(true);
      expect(dd.sessionDamageDealt).toBe(375);

      // Dead players remain ranked in the leaderboard while respawning
      const boardWhileDead = buildDamageLeaderboard(world, 10);
      expect(boardWhileDead[0]).toMatchObject({
        id: dd.id,
        name: 'Blaze',
        damage: 375,
      });

      resetArenaForNextRun(world, { preserveProgression: true });
      expect(dd.dead).toBe(false);
      expect(dd.sessionDamageDealt).toBe(375);

      const snap = buildSnapshotForPlayer(world, dd);
      expect(snap.self.sessionDamageDealt).toBe(375);
    });

    it('sorts all room players descending by session damage and caps minimap leaderboard at top 10', () => {
      const world = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
      for (let i = 1; i <= 12; i++) {
        const p = world.addPlayer({
          id: `p_${i}`,
          name: `Pilot${i}`,
          role: i % 3 === 0 ? 'HEAL' : i % 2 === 0 ? 'TANK' : 'DD',
          isBot: i > 6,
          x: i * 200,
          y: 0,
        });
        p.sessionDamageDealt = i * 1000;
      }

      const minimap = buildMinimapMessage(world);
      expect(minimap.leaderboard).toHaveLength(10);
      expect(minimap.leaderboard![0]).toEqual({
        id: 'p_12',
        name: 'Pilot12',
        role: 'HEAL',
        damage: 12000,
        isBot: true,
      });
      expect(minimap.leaderboard![9]).toEqual({
        id: 'p_3',
        name: 'Pilot3',
        role: 'HEAL',
        damage: 3000,
        isBot: false,
      });
    });

    it('places minimap in bottom-right and top-10 leaderboard in top-right with self highlight and overflow footer', () => {
      const container = new MockElement('div');
      const hud = new HudUi(container as unknown as HTMLElement);

      const topRight = container.findById('hud-top-right')!;
      const bottomRight = container.findById('hud-bottom-right')!;
      const leaderboardPanel = topRight.findById('damage-leaderboard-panel')!;
      const leaderboardList = topRight.findById('damage-leaderboard-list')!;
      const selfFooter = topRight.findById('damage-leaderboard-self-footer')!;
      const minimapWrap = bottomRight.findById('minimap-wrap')!;
      const microEventPanel = bottomRight.findById('micro-event-panel')!;

      // Top-right hosts leaderboard; bottom-right hosts minimap & micro-event card
      expect(topRight.style.top).toBe('16px');
      expect(topRight.style.right).toBe('16px');
      expect(leaderboardPanel).not.toBeNull();
      expect(topRight.findById('minimap-wrap')).toBeNull();

      expect(bottomRight.style.bottom).toBe('16px');
      expect(bottomRight.style.right).toBe('16px');
      expect(minimapWrap).not.toBeNull();
      expect(microEventPanel).not.toBeNull();

      expect(formatLeaderboardDamage(0)).toBe('0');
      expect(formatLeaderboardDamage(1250)).toBe('1,250');
      expect(formatLeaderboardDamage(125400)).toBe('125.4k');
      expect(formatLeaderboardDamage(2340000)).toBe('2.34M');

      const entries = Array.from({ length: 10 }, (_, idx) => ({
        id: `top_${idx + 1}`,
        name: `Ace${idx + 1}`,
        role: (idx % 3 === 0 ? 'DD' : idx % 3 === 1 ? 'TANK' : 'HEAL') as
          | 'DD'
          | 'TANK'
          | 'HEAL',
        damage: (10 - idx) * 1500,
        isBot: idx === 1,
      }));

      // Self is in top 10: 10 rows rendered, footer hidden
      hud.update({
        self: makeSelfPlayer({ id: 'top_1', name: 'Ace1', sessionDamageDealt: 15000 }),
        players: [],
        enemies: [],
        minimap: {
          type: 'minimap',
          players: [],
          largeEnemies: [],
          leaderboard: entries,
        },
        rttMs: 18,
        roomId: 'arena-1',
      });

      expect(leaderboardList.children).toHaveLength(10);
      const firstRowText = leaderboardList.children[0].children
        .map((c) => c.textContent)
        .join(' ');
      expect(firstRowText).toContain('#1');
      expect(firstRowText).toContain('Ace1');
      expect(firstRowText).toContain('15,000');
      const secondRowText = leaderboardList.children[1].children
        .map((c) => c.textContent)
        .join(' ');
      expect(secondRowText).toContain('⚙ Ace2');
      expect(selfFooter.style.display).toBe('none');

      // Self outside top 10: footer displays self's session damage
      hud.update({
        self: makeSelfPlayer({ id: 'outsider', name: 'Rookie', sessionDamageDealt: 420 }),
        players: [],
        enemies: [],
        minimap: {
          type: 'minimap',
          players: [],
          largeEnemies: [],
          leaderboard: entries,
        },
        rttMs: 18,
        roomId: 'arena-1',
      });

      expect(selfFooter.style.display).toBe('block');
      const footerText = selfFooter.children[0].children
        .map((c) => c.textContent)
        .join(' ');
      expect(footerText).toContain('YOU');
      expect(footerText).toContain('Rookie');
      expect(footerText).toContain('420');
    });
  });

  describe('5. Dirty-Checking, In-Place Buff Badge Reuse, Minimap Throttle & Z-Index Separation', () => {
    it('reuses PlayerEffectsBar badge DOM nodes in-place as timers tick down without rebuilding children', () => {
      let createdCount = 0;
      vi.stubGlobal('document', {
        createElement: (tag: string) => {
          createdCount++;
          return new MockElement(tag);
        },
      });

      const container = new MockElement('div');
      const hud = new HudUi(container as unknown as HTMLElement);
      const effectsBar = container.findById('player-effects-bar')!;

      const makeState = (rem1: number, rem2: number, nowMs: number) => ({
        self: makeSelfPlayer({
          x: 100,
          y: 200,
          effects: [
            { type: 'OVERCHARGE' as const, stacks: 1, remaining: rem1 },
            { type: 'CDR' as const, stacks: 1, remaining: rem2 },
          ],
        }),
        players: [],
        enemies: [],
        rttMs: 25,
        roomId: 'arena-1',
        camera: { x: 100, y: 200 },
        viewport: { width: 1280, height: 720 },
        nowMs,
      });

      hud.update(makeState(2.5, 2.0, 1000));
      const initialBadges = [...effectsBar.children];
      expect(initialBadges).toHaveLength(2);
      const createdAfterFirst = createdCount;

      // Unchanged frame -> zero DOM elements created
      hud.update(makeState(2.5, 2.0, 1016));
      expect(createdCount).toBe(createdAfterFirst);
      expect(effectsBar.children[0]).toBe(initialBadges[0]);
      expect(effectsBar.children[1]).toBe(initialBadges[1]);

      // Timers tick down -> exact same DOM badge nodes patched in-place
      hud.update(makeState(2.4, 1.9, 1116));
      expect(createdCount).toBe(createdAfterFirst);
      expect(effectsBar.children[0]).toBe(initialBadges[0]);
      expect(effectsBar.children[1]).toBe(initialBadges[1]);
      expect(effectsBar.children[0].textContent).toBe('⚡ OVERCHARGE (2.4s)');
      expect(effectsBar.children[1].textContent).toBe('⏱ CDR (1.9s)');
    });

    it('throttles MinimapWidget redraws when minimap reference is unchanged and skips redundant BossHud/PerkDraft DOM mutations', () => {
      const clearRectSpy = vi.fn();
      const origCreate = (tag: string) => {
        const el = new MockElement(tag);
        if (tag === 'canvas') {
          el.getContext = () => ({
            clearRect: clearRectSpy,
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
          });
        }
        return el;
      };
      vi.stubGlobal('document', { createElement: origCreate });

      const container = new MockElement('div');
      const hud = new HudUi(container as unknown as HTMLElement);
      const bossHud = new BossHudUi(container as unknown as HTMLElement);
      const perkUi = new PerkDraftUi(
        container as unknown as HTMLElement,
        vi.fn()
      );

      // Z-index collision check: PerkDraftUi strictly above BossHudUi
      const bossRoot = container.findById('boss-hud-root')!;
      const perkRoot = container.findById('perk-draft-ui')!;
      expect(Number(perkRoot.style.zIndex)).toBeGreaterThan(
        Number(bossRoot.style.zIndex)
      );

      const minimapMsg = {
        type: 'minimap' as const,
        players: [],
        largeEnemies: [],
        leaderboard: [],
      };
      const self = makeSelfPlayer({ activePerks: { dd_multishot: 1 } });

      // 5 consecutive 60 Hz frames (~16ms apart) with same minimap reference -> only 1 canvas draw!
      for (let i = 0; i < 5; i++) {
        hud.update({
          self,
          players: [],
          enemies: [],
          minimap: minimapMsg,
          rttMs: 20,
          roomId: 'arena-1',
          nowMs: 1000 + i * 16,
        });
      }
      expect(clearRectSpy).toHaveBeenCalledTimes(1);

      // New minimap packet reference arrives -> redraws immediately
      hud.update({
        self,
        players: [],
        enemies: [],
        minimap: { ...minimapMsg },
        rttMs: 20,
        roomId: 'arena-1',
        nowMs: 1080,
      });
      expect(clearRectSpy).toHaveBeenCalledTimes(2);

      // BossHudUi dirty-check: identical state doesn't mutate DOM textContent again
      const bossState: WorldBossState = {
        runPhase: 'BOSS_FIGHT',
        name: 'OMEGA CORE',
        hp: 5000,
        maxHp: 10000,
        bossPhase: 2,
        currentAttack: 'VOID_BEAM',
        countdown: 120,
        enrageAt: 360,
      };
      bossHud.update(bossState, self);
      const stringifySpy = vi.spyOn(JSON, 'stringify');
      perkUi.update(self);
      const badgesBar = container.findById('active-perks-bar')!;
      const badgeBefore = badgesBar.children[0];
      expect(badgeBefore).toBeDefined();

      // Cloned activePerks with same entries -> no badge rebuild and no JSON.stringify
      perkUi.update({ ...self, activePerks: { dd_multishot: 1 } });
      expect(badgesBar.children[0]).toBe(badgeBefore);
      expect(stringifySpy).not.toHaveBeenCalled();
      stringifySpy.mockRestore();
    });
  });
});
