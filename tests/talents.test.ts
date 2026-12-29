import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FLOW_CONFIG,
  PLAYER_RESPAWN_SEC,
  ROLE_CONFIGS,
  XP_CONFIG,
} from '../src/shared/config.js';
import {
  GLOBAL_XP_CONFIG,
  TALENT_LIST,
  accountLevelFromGlobalXp,
  canAllocateTalent,
  computeAccountProgress,
  globalXpForAccountLevel,
  sanitizeTalentRanks,
  totalTalentPointsForLevel,
  validateTalentTreeCatalog,
} from '../src/shared/talents.js';
import {
  MetaStore,
  type ClientMetaState,
  type StorageLike,
} from '../src/client/net/metaStore.js';
import { LobbyUi } from '../src/client/ui/lobbyUi.js';
import { TalentTreeUi } from '../src/client/ui/talentTreeUi.js';
import { TopNavBar } from '../src/client/ui/topNavBar.js';
import { triggerBossDefeated } from '../src/server/boss/rewards.js';
import { GameWorld } from '../src/server/gameWorld.js';
import { createGameServer } from '../src/server/index.js';
import { killPlayer, respawnPlayer } from '../src/server/playerLifecycle.js';
import { RewardService } from '../src/server/services/rewardService.js';
import {
  InMemoryStorageRepository,
  SqliteStorageRepository,
} from '../src/server/services/storageRepository.js';
import { TalentService } from '../src/server/services/talentService.js';
import { applyDamage } from '../src/server/systems/combat.js';
import { getEffectModifiers } from '../src/server/systems/effectSystem.js';
import {
  igniteFlowOverdrive,
  recordFlowAction,
} from '../src/server/systems/flowSystem.js';
import { getPlayerStats } from '../src/server/systems/statPipeline.js';
import { grantXp, updateXpSystem } from '../src/server/systems/xpSystem.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (p: string) => { exec(sql: string): void; close(): void };
};

class MockDomElement {
  public id = '';
  public className = '';
  public title = '';
  public type = '';
  public value = '';
  public placeholder = '';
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

describe('Global XP System & Account-Wide Talent Tree', () => {
  const activeServers: Array<ReturnType<typeof createGameServer>> = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    vi.unstubAllGlobals();
    while (activeServers.length > 0) {
      await activeServers.pop()!.close();
    }
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  describe('1. Shared Talent Tree & Global XP Curve', () => {
    it('validates catalog integrity and monotonic XP curve with starter point at level 1', () => {
      expect(() => validateTalentTreeCatalog(TALENT_LIST)).not.toThrow();
      expect(TALENT_LIST).toHaveLength(15);

      let prev = -1;
      for (let lvl = 1; lvl <= GLOBAL_XP_CONFIG.maxLevel; lvl++) {
        const xp = globalXpForAccountLevel(lvl);
        expect(xp).toBeGreaterThan(prev);
        prev = xp;
        expect(totalTalentPointsForLevel(lvl)).toBe(lvl);
      }

      expect(accountLevelFromGlobalXp(0)).toBe(1);
      expect(accountLevelFromGlobalXp(globalXpForAccountLevel(2) - 1)).toBe(1);
      expect(accountLevelFromGlobalXp(globalXpForAccountLevel(2))).toBe(2);
      expect(accountLevelFromGlobalXp(999_999)).toBe(GLOBAL_XP_CONFIG.maxLevel);
    });

    it('enforces prerequisites, max ranks, point budget, and sanitizes corrupt ranks', () => {
      // Level 1 gets 1 starter point immediately
      const p1 = computeAccountProgress(0, {});
      expect(p1.level).toBe(1);
      expect(p1.availablePoints).toBe(1);

      expect(canAllocateTalent('combat_power', {}, 0).ok).toBe(true);
      expect(canAllocateTalent('combat_haste', {}, 0)).toMatchObject({
        ok: false,
        code: 'PREREQUISITE_NOT_MET',
      });
      expect(canAllocateTalent('unknown_node', {}, 0)).toMatchObject({
        ok: false,
        code: 'TALENT_NOT_FOUND',
      });

      // After spending starter point at level 1, no points remain
      expect(canAllocateTalent('combat_power', { combat_power: 1 }, 0)).toMatchObject({
        ok: false,
        code: 'INSUFFICIENT_TALENT_POINTS',
      });

      // Max rank check
      expect(
        canAllocateTalent('combat_power', { combat_power: 3 }, globalXpForAccountLevel(10))
      ).toMatchObject({
        ok: false,
        code: 'TALENT_MAXED',
      });

      // Sanitize invalid / out-of-range ranks
      expect(
        sanitizeTalentRanks({
          combat_power: 99,
          fort_vitality: -3,
          util_swiftness: 2.8,
          bogus_id: 5,
        })
      ).toEqual({
        combat_power: 3,
        util_swiftness: 2,
      });
    });
  });

  describe('2. Storage Persistence, Legacy SQLite Migration & Reward Batching', () => {
    it('persists globalXp and talentRanks in InMemory and SQLite repositories including legacy schema upgrade', async () => {
      const mem = new InMemoryStorageRepository();
      await mem.createAccount({
        id: 'u1',
        username: 'MemPilot',
        bossTokens: 0,
        premiumGems: 0,
        totalBossKills: 0,
        ownedCosmetics: ['default', 'none'],
        equippedSkin: 'default',
        equippedTrail: 'none',
        activeBoosts: [],
        globalXp: 120,
        talentRanks: { combat_power: 1 },
      });

      const rewardSvc = new RewardService(mem);
      rewardSvc.enqueueGlobalXpDeltas([
        { userId: 'u1', globalXp: 50 },
        { userId: 'u1', globalXp: 35 },
      ]);
      await rewardSvc.flush();
      expect((await mem.getAccountById('u1'))?.globalXp).toBe(205);

      // Legacy SQLite DB missing global_xp & talent_ranks columns
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teemup-talent-'));
      tempDirs.push(dir);
      const dbPath = path.join(dir, 'legacy.db');
      const legacyDb = new DatabaseSync(dbPath);
      legacyDb.exec(`
        CREATE TABLE accounts (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL,
          username_lower TEXT NOT NULL UNIQUE,
          boss_tokens INTEGER NOT NULL DEFAULT 0,
          premium_gems INTEGER NOT NULL DEFAULT 0,
          total_boss_kills INTEGER NOT NULL DEFAULT 0,
          owned_cosmetics TEXT NOT NULL DEFAULT '["default","none"]',
          equipped_skin TEXT NOT NULL DEFAULT 'default',
          equipped_trail TEXT NOT NULL DEFAULT 'none',
          active_boosts TEXT NOT NULL DEFAULT '[]'
        );
        INSERT INTO accounts (id, username, username_lower) VALUES ('u_old', 'LegacyPilot', 'legacypilot');
      `);
      legacyDb.close();

      const sqlite = new SqliteStorageRepository(dbPath);
      await sqlite.init();
      const loaded = await sqlite.getAccountById('u_old');
      expect(loaded?.globalXp).toBe(0);
      expect(loaded?.talentRanks).toEqual({});

      await sqlite.grantBossKillRewardsBatch({
        batchId: 'b_talent_1',
        seasonId: 'season_1',
        nowMs: Date.now(),
        users: [
          {
            userId: 'u_old',
            bossTokens: 25,
            seasonXp: 250,
            bossKills: 1,
            globalXp: 350,
          },
        ],
        guests: [],
      });

      const afterBatch = await sqlite.getAccountById('u_old');
      expect(afterBatch?.globalXp).toBe(350);

      const svc = new TalentService(sqlite);
      const alloc = await svc.allocateTalent('u_old', 'fort_vitality');
      expect(alloc.profile.talentRanks).toEqual({ fort_vitality: 1 });
      expect(alloc.accountProgress.level).toBe(2);
      expect(alloc.accountProgress.availablePoints).toBe(1);

      const reset = await svc.resetTalents('u_old');
      expect(reset.profile.talentRanks).toEqual({});
      expect(reset.accountProgress.availablePoints).toBe(2);
      await sqlite.close();
    });
  });

  describe('3. HTTP API & Live RoomManager Sync', () => {
    it('blocks guests from talent mutations, returns accountProgress in /api/profile, and syncs allocated talents live', async () => {
      const port = 35000 + Math.floor(Math.random() * 15000);
      const app = createGameServer({ port });
      activeServers.push(app);
      await app.listen();

      const base = `http://127.0.0.1:${port}`;
      const origin = `http://127.0.0.1:${port}`;

      // Guest profile has accountProgress: null
      const guestProfRes = await fetch(`${base}/api/profile`);
      expect(guestProfRes.status).toBe(200);
      const guestProf = (await guestProfRes.json()) as {
        authenticated: boolean;
        accountProgress: unknown;
      };
      expect(guestProf.authenticated).toBe(false);
      expect(guestProf.accountProgress).toBeNull();

      // Guest cannot allocate or reset talents
      const unauthAlloc = await fetch(`${base}/api/talents/allocate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ talentId: 'combat_power' }),
      });
      expect(unauthAlloc.status).toBe(401);

      // Register authenticated user
      const regRes = await fetch(`${base}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({
          email: 'talents@example.com',
          password: 'password123',
          name: 'TalentHero',
          username: 'TalentHero',
        }),
      });
      expect(regRes.status).toBe(200);
      const setCookie = regRes.headers.get('set-cookie') ?? '';
      const cookieHeader = setCookie.split(';')[0];
      const regBody = (await regRes.json()) as { user: { id: string } };
      const userId = regBody.user.id;

      // Join live room to verify live talent updates
      const { player } = app.roomManager.joinPlayer({
        id: 'p_live_talent',
        name: 'TalentHero',
        role: 'DD',
        userId,
      });
      const baseMaxHp = player.maxHp;

      // Profile includes starter level 1 with 1 available point
      const authProfRes = await fetch(`${base}/api/profile`, {
        headers: { Cookie: cookieHeader },
      });
      const authProf = (await authProfRes.json()) as {
        authenticated: boolean;
        accountProgress: { level: number; availablePoints: number };
      };
      expect(authProf.authenticated).toBe(true);
      expect(authProf.accountProgress.level).toBe(1);
      expect(authProf.accountProgress.availablePoints).toBe(1);

      // Allocate fort_vitality -> updates player maxHp live
      const allocRes = await fetch(`${base}/api/talents/allocate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: origin,
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ talentId: 'fort_vitality' }),
      });
      expect(allocRes.status).toBe(200);
      const allocData = (await allocRes.json()) as {
        ok: boolean;
        accountProgress: { spentPoints: number; availablePoints: number };
      };
      expect(allocData.ok).toBe(true);
      expect(allocData.accountProgress.spentPoints).toBe(1);
      expect(allocData.accountProgress.availablePoints).toBe(0);
      expect(player.talentRanks).toEqual({ fort_vitality: 1 });
      expect(player.maxHp).toBeGreaterThan(baseMaxHp);

      // Reset talents refunds points and updates live player
      const resetRes = await fetch(`${base}/api/talents/reset`, {
        method: 'POST',
        headers: { Origin: origin, Cookie: cookieHeader },
      });
      expect(resetRes.status).toBe(200);
      const resetData = (await resetRes.json()) as {
        ok: boolean;
        accountProgress: { spentPoints: number; availablePoints: number };
      };
      expect(resetData.ok).toBe(true);
      expect(resetData.accountProgress.spentPoints).toBe(0);
      expect(resetData.accountProgress.availablePoints).toBe(1);
      expect(player.talentRanks).toEqual({});
      expect(player.maxHp).toBe(baseMaxHp);
    });
  });

  describe('4. Gameplay Talent Effects & Global XP Exclusivity', () => {
    it('applies stat modifiers, XP bonuses, flow timer multiplier, passive regen, and overdrive resonator', () => {
      const world = new GameWorld({ targetSwarmerCount: 0, microEventsEnabled: false });
      const player = world.addPlayer({
        id: 'p_acc',
        name: 'AccountDD',
        role: 'DD',
        x: 0,
        y: 0,
        userId: 'u_acc',
        talentRanks: {
          combat_power: 2,
          combat_haste: 2,
          fort_vitality: 2,
          fort_mending: 2,
          fort_aegis: 1,
          util_swiftness: 2,
          util_scholar: 2,
          util_flow: 2,
          util_headstart: 1,
          util_overdrive_shield: 1,
          fort_spawn_shield: 1,
        },
      });

      const stats = getPlayerStats(player);
      expect(stats.damageMul).toBeCloseTo(1.08, 4);
      expect(stats.attackSpeedMul).toBeCloseTo(1.08, 4);
      expect(stats.cooldownMul).toBeCloseTo(0.94, 4);
      expect(stats.maxHpMul).toBeCloseTo(1.12, 4);
      expect(stats.healMul).toBeCloseTo(1.08, 4);
      expect(stats.shieldMul).toBeCloseTo(1.08, 4);
      expect(stats.moveSpeedMul).toBeCloseTo(1.08, 4);
      expect(stats.orbMagnetRadiusMul).toBeCloseTo(1.3, 4);

      // Headstart grants 1 bonus perk draft at run start
      expect(player.pendingDrafts.length).toBe(1);
      expect(player.bonusPerkCount).toBe(1);

      // Spawn shield applied immediately
      expect(getEffectModifiers(player).shieldAmount).toBeGreaterThan(0);

      // util_scholar increases in-run XP gained (+16%)
      grantXp(player, 100, () => 0.5);
      expect(player.xp).toBe(116);

      // util_flow extends flow timer (+30%)
      recordFlowAction(world, player, { chainGain: 1, meterGain: 10, now: 1.0 });
      expect(player.flowTimerUntil).toBeCloseTo(
        1.0 + FLOW_CONFIG.timerDurationSec * 1.3,
        3
      );

      // Overdrive resonator heals 25% Max HP, grants shield, and cuts CD2 by 30%
      player.hp = Math.round(player.maxHp * 0.5);
      player.cd2Until = world.time + 10;
      igniteFlowOverdrive(world, player, world.time);
      expect(player.hp).toBeGreaterThan(Math.round(player.maxHp * 0.5));
      expect(player.cd2Until - world.time).toBeCloseTo(7.0, 2);

      // Passive regen ticks every 1s
      const hpBeforeRegen = Math.round(player.maxHp * 0.6);
      player.hp = hpBeforeRegen;
      for (let i = 0; i < 30; i++) {
        world.step(0.04);
      }
      expect(player.hp).toBeGreaterThan(hpBeforeRegen);

      // Respawn reduction from fort_spawn_shield (-20%)
      killPlayer(world, player);
      expect(player.respawnAt - world.time).toBeCloseTo(PLAYER_RESPAWN_SEC * 0.8, 2);
      respawnPlayer(player, { x: 0, y: 0 }, world.time + 10);
      expect(getEffectModifiers(player).shieldAmount).toBeGreaterThan(0);
    });

    it('triggers combat_crit, combat_kill_frenzy, combat_nova, and fort_second_wind', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        microEventsEnabled: false,
        rng: () => 0.0, // force crits to trigger deterministically
      });
      const player = world.addPlayer({
        id: 'p_cbt',
        name: 'CombatAce',
        role: 'DD',
        x: 0,
        y: 0,
        userId: 'u_cbt',
        talentRanks: {
          combat_power: 1,
          combat_crit: 2,
          combat_haste: 2,
          combat_kill_frenzy: 1,
          combat_nova: 1,
          fort_vitality: 1,
          fort_mending: 2,
          fort_second_wind: 1,
        },
      });

      const dummy = world.spawnEnemy('BRUISER', { x: 60, y: 0 });
      const hpBefore = dummy.hp;
      applyDamage(world, {
        sourceId: player.id,
        targetId: dummy.id,
        amount: 40,
        kind: 'ABILITY_1',
      });
      // Base 40 + 50% crit proc 20 = 60 damage
      expect(hpBefore - dummy.hp).toBeCloseTo(60, 1);

      // 5 kills trigger HASTE and Volatile Detonation AoE
      const bystander = world.spawnEnemy('BRUISER', { x: 100, y: 0 });
      const bystanderHpBefore = bystander.hp;
      for (let i = 0; i < 5; i++) {
        const prey = world.spawnEnemy('SWARMER', { x: 80, y: 0 });
        applyDamage(world, {
          sourceId: player.id,
          targetId: prey.id,
          amount: 9999,
          kind: 'ABILITY_1',
        });
      }
      expect(player.effects.some((e) => e.type === 'HASTE')).toBe(true);
      expect(bystander.hp).toBeLessThan(bystanderHpBefore);

      // Emergency Aegis triggers below 35% HP and respects ICD
      const dropDmg = player.hp - Math.round(player.maxHp * 0.25);
      applyDamage(world, {
        sourceId: bystander.id,
        targetId: player.id,
        amount: dropDmg,
        kind: 'ENEMY_MELEE',
      });
      const shieldAfterTrigger = getEffectModifiers(player).shieldAmount;
      expect(shieldAfterTrigger).toBeGreaterThan(0);
    });

    it('awards Global XP only to accounts, excludes corpse orbs, and flushes on disconnect and boss kill', () => {
      const flushed: Array<{ userId: string; globalXp: number }> = [];
      const batchCalls: Array<{
        users: string[];
        globalXp?: number;
      }> = [];

      const world = new GameWorld({
        targetSwarmerCount: 0,
        microEventsEnabled: false,
        onFlushGlobalXp: (deltas) => flushed.push(...deltas),
        onRewardPlayersBatch: (humans, reward) => {
          batchCalls.push({
            users: humans.filter((h) => h.userId).map((h) => h.userId!),
            globalXp: reward.globalXp,
          });
        },
      });

      const accPlayer = world.addPlayer({
        id: 'p_acc',
        name: 'AuthPilot',
        role: 'DD',
        x: 0,
        y: 0,
        userId: 'u_acc',
        talentRanks: { util_flow: 2 }, // +20% Global XP
      });
      const guestPlayer = world.addPlayer({
        id: 'p_guest',
        name: 'GuestPilot',
        role: 'DD',
        x: 0,
        y: 0,
        guestTokenHash: 'a'.repeat(64),
      });

      // Corpse orb yields 0 Global XP
      world.spawnXpOrb({
        x: 0,
        y: 0,
        value: 100,
        droppedByPlayerId: accPlayer.id,
        protectedUntil: world.time + XP_CONFIG.orbLifetimeSec,
      });
      updateXpSystem(world, 0.04);
      expect(accPlayer.sessionGlobalXpEarned).toBe(0);
      expect(guestPlayer.sessionGlobalXpEarned).toBe(0);

      // Normal orb yields Global XP for account (+20% bonus), 0 for guest
      world.spawnXpOrb({ x: 0, y: 0, value: 100 });
      updateXpSystem(world, 0.04);
      const expectedOrbGxp = Math.round(
        Math.round(100 * GLOBAL_XP_CONFIG.orbXpConversionRatio) * 1.2
      );
      expect(accPlayer.sessionGlobalXpEarned).toBe(expectedOrbGxp);
      expect(guestPlayer.sessionGlobalXpEarned).toBe(0);

      // Boss kill credits globalXp in reward batch and sessionGlobalXpEarned
      accPlayer.bossContribution = 9999;
      guestPlayer.bossContribution = 9999;
      triggerBossDefeated(world);
      expect(batchCalls[0].users).toEqual(['u_acc']);
      expect(batchCalls[0].globalXp).toBe(GLOBAL_XP_CONFIG.bossKillBonus);
      expect(accPlayer.sessionGlobalXpEarned).toBe(
        expectedOrbGxp + Math.round(GLOBAL_XP_CONFIG.bossKillBonus * 1.2)
      );
      expect(guestPlayer.sessionGlobalXpEarned).toBe(0);
      expect(flushed).toEqual([{ userId: 'u_acc', globalXp: expectedOrbGxp }]);

      // Disconnect flushes any newly accrued pending Global XP
      accPlayer.sessionGlobalXpPending = 42;
      world.removePlayer(accPlayer.id);
      expect(flushed).toEqual([
        { userId: 'u_acc', globalXp: expectedOrbGxp },
        { userId: 'u_acc', globalXp: 42 },
      ]);
      expect(ROLE_CONFIGS.DD.hp).toBeGreaterThan(0);
    });
  });

  describe('5. Client UI (TalentTreeUi, TopNavBar, LobbyUi) XSS Safety & Guards', () => {
    it('renders guest preview CTA and authenticated allocation with double-click guard and zero innerHTML', async () => {
      vi.stubGlobal('document', {
        createElement: (tag: string) => new MockDomElement(tag),
        createTextNode: (text: string) => {
          const n = new MockDomElement('#text');
          n.textContent = text;
          return n;
        },
      });
      vi.stubGlobal('window', {
        location: { origin: 'http://localhost:3000' },
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      });

      let resolveAlloc!: (r: Response) => void;
      let allocCalls = 0;

      const authState: ClientMetaState = {
        authenticated: true,
        profile: {
          id: 'u1',
          username: 'StarPilot',
          bossTokens: 100,
          premiumGems: 0,
          totalBossKills: 1,
          ownedCosmetics: ['default', 'none'],
          equippedSkin: 'default',
          equippedTrail: 'none',
          activeBoosts: [],
          globalXp: 0,
          talentRanks: {},
        },
        accountProgress: computeAccountProgress(0, {}),
        seasonProgress: null,
        guestProgress: null,
      };

      const fetchFn = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === 'POST' && url === '/api/talents/allocate') {
          allocCalls++;
          return new Promise<Response>((resolve) => {
            resolveAlloc = resolve;
          });
        }
        return Promise.resolve(new Response(JSON.stringify(authState), { status: 200 }));
      }) as unknown as typeof fetch;

      const store = new MetaStore({
        fetchFn,
        localStorage: createMemoryStorage(),
        sessionStorage: createMemoryStorage(),
      });
      const root = new MockDomElement('div');
      const onOpenAuth = vi.fn();
      const onOpenTalents = vi.fn();

      const topNav = new TopNavBar(root as unknown as HTMLElement, store, {
        onOpenAuthModal: onOpenAuth,
        onOpenTalents,
      });
      const lobby = new LobbyUi(
        root as unknown as HTMLElement,
        vi.fn(),
        undefined,
        undefined,
        onOpenTalents,
        onOpenAuth
      );
      const talentUi = new TalentTreeUi(
        root as unknown as HTMLElement,
        store,
        onOpenAuth
      );

      // Guest state shows preview banner & register CTA
      const guestState: ClientMetaState = {
        authenticated: false,
        profile: null,
        accountProgress: null,
        seasonProgress: null,
        guestProgress: null,
      };
      topNav.update(guestState);
      lobby.updateAccountStatus(guestState);
      talentUi.update(guestState);

      const guestRegBtn = root.findById('talent-guest-register-btn')!;
      expect(guestRegBtn).not.toBeNull();
      guestRegBtn.dispatch('click');
      expect(onOpenAuth).toHaveBeenCalledWith('register');

      const lobbyCta = root.findById('lobby-create-account-cta')!;
      expect(lobbyCta).not.toBeNull();
      lobbyCta.dispatch('click');
      expect(onOpenAuth).toHaveBeenCalledTimes(2);

      // Authenticated state shows level badge & allows talent allocation with double-click guard
      topNav.update(authState);
      lobby.updateAccountStatus(authState);
      talentUi.update(authState);

      expect(root.findById('topbar-account-level-pill')?.textContent).toContain('LVL 1');
      expect(root.findById('nav-talents-btn')?.textContent).toContain('+1');

      const overlay = root.findById('talent-tree-overlay')!;
      const upgradeBtn = overlay.findAll(
        (el) => el.tagName === 'button' && el.dataset.talentId === 'combat_power'
      )[0];
      expect(upgradeBtn).toBeDefined();
      upgradeBtn.dispatch('click');
      upgradeBtn.dispatch('click');
      expect(upgradeBtn.disabled).toBe(true);
      expect(allocCalls).toBe(1);

      resolveAlloc(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      await Promise.resolve();

      const allElements = root.findAll(() => true);
      expect(allElements.every((el) => el.innerHTMLWrites === 0)).toBe(true);
    });
  });
});
