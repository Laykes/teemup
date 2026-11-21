import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BOSS_CONFIG,
  BOSS_CRATER_RADIUS,
  BOSS_MIN_CONTRIBUTION,
  CHAMPION_MAX_STACKS,
  TICK_DT,
  xpForLevel,
} from '../src/shared/config.js';
import { resetArenaForNextRun, updateRunState } from '../src/server/boss/runState.js';
import { syncBossShieldState } from '../src/server/boss/attacks/coreShieldPylons.js';
import { heavyCrushAttack } from '../src/server/boss/attacks/heavyCrush.js';
import { voidPulseAttack } from '../src/server/boss/attacks/voidPulse.js';
import { triggerEnrage, updateWorldBoss } from '../src/server/boss/ai.js';
import { triggerBossDefeated } from '../src/server/boss/rewards.js';
import { spawnWorldBoss } from '../src/server/boss/spawn.js';
import {
  createBossRuntimeState,
  getRequiredBossContribution,
  recordBossContribution,
} from '../src/server/boss/state.js';
import type { ServerPlayer } from '../src/server/entities.js';
import { GameWorld } from '../src/server/gameWorld.js';
import {
  applyDamage,
  applyHeal,
} from '../src/server/systems/combat.js';
import {
  choosePerk,
  getPlayerStats,
  removePerksAboveLevel,
} from '../src/server/systems/perkSystem.js';
import { grantXp } from '../src/server/systems/xpSystem.js';

describe('Phase 4: Modulare World-Boss-Engine, Raid-Mechaniken, World-Collapse & Prestige-Loop', () => {
  describe('1. State Machine (updateRunState)', () => {
    it('transitions FARMING -> BOSS_INCOMING when runTimerSec expires', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        bossConfig: { runTimerSec: 2.0, announceSec: 1.0 },
      });

      expect(world.bossState.runPhase).toBe('FARMING');
      world.step(1.0);
      expect(world.bossState.runPhase).toBe('FARMING');
      world.step(1.05);
      expect(world.bossState.runPhase).toBe('BOSS_INCOMING');
      expect(world.bossState.countdown).toBe(1.0);
    });

    it('transitions FARMING -> BOSS_INCOMING when average player level >= avgLevelTrigger (10)', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        bossConfig: { runTimerSec: 500, announceSec: 10, avgLevelTrigger: 10 },
      });
      const p1 = world.addPlayer({ name: 'P1', role: 'DD' });
      const p2 = world.addPlayer({ name: 'P2', role: 'TANK' });
      p1.level = 10;
      p2.level = 10;

      world.step(0.04);
      expect(world.bossState.runPhase).toBe('BOSS_INCOMING');
      expect(world.bossState.countdown).toBe(10);
    });

    it('transitions BOSS_INCOMING -> BOSS_FIGHT after announceSec and spawns OMEGA CORE at (0, 0)', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        bossConfig: { runTimerSec: 0.1, announceSec: 0.5 },
      });
      world.step(0.12);
      expect(world.bossState.runPhase).toBe('BOSS_INCOMING');

      // Tick through announce countdown (0.5s)
      world.step(0.52);
      expect(world.bossState.runPhase).toBe('BOSS_FIGHT');
      expect(world.bossState.bossEntityId).toBeTruthy();

      const boss = world.enemies.get(world.bossState.bossEntityId!);
      expect(boss).toBeDefined();
      expect(boss?.name).toBe('OMEGA CORE');
      expect(boss?.tier).toBe('BOSS');
      expect(boss?.x).toBe(0);
      expect(boss?.y).toBe(0);
    });

    it('transitions BOSS_FIGHT -> DEFEAT_COLLAPSE on Enrage, wipes players in crater, and resets after defeatCollapseSec without rewards', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        bossConfig: {
          runTimerSec: 0.1,
          announceSec: 0.1,
          enrageSec: 0.5,
          defeatCollapseSec: 0.4,
        },
      });

      const playerInside = world.addPlayer({
        name: 'InCrater',
        role: 'TANK',
        x: 100,
        y: 100,
      });
      const playerOutside = world.addPlayer({
        name: 'Outside',
        role: 'DD',
        x: 1200,
        y: 1200,
      });

      // Enter BOSS_FIGHT
      world.step(0.12);
      world.step(0.12);
      expect(world.bossState.runPhase).toBe('BOSS_FIGHT');

      // Fast forward past enrageSec (0.5s)
      world.step(0.55);
      expect(world.bossState.runPhase).toBe('DEFEAT_COLLAPSE');
      expect(playerInside.dead).toBe(true);
      expect(playerOutside.dead).toBe(false);
      expect(playerInside.crowns).toBe(0);
      expect(playerInside.sessionBossTokensEarned).toBe(0);

      // Fast forward past defeatCollapseSec (0.4s)
      world.step(0.45);
      expect(world.bossState.runPhase).toBe('FARMING');
      expect(playerInside.dead).toBe(false);
      expect(playerInside.level).toBe(1);
      expect(playerInside.crowns).toBe(0);
    });
  });

  describe('2. Modular Boss Mechanics (OMEGA CORE)', () => {
    it('Heavy Crush (Tank-Buster): targets highest aggro player, telegraphs and executes heavy damage', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const tank = world.addPlayer({ name: 'Tank', role: 'TANK', x: 50, y: 0 });
      const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 1000, y: 0 });
      const boss = spawnWorldBoss(world);

      // Give tank higher threat on boss
      boss.threatTable.set(tank.id, 500);
      boss.threatTable.set(dd.id, 50);

      expect(heavyCrushAttack.canStart?.(world, boss)).toBe(true);
      heavyCrushAttack.telegraph(world, boss);

      expect(world.bossState.attackTargetPlayerId).toBe(tank.id);
      expect(world.bossState.attackTargetX).toBe(tank.x);
      expect(world.bossState.attackTargetY).toBe(tank.y);

      const prevHp = tank.hp;
      heavyCrushAttack.execute(world, boss);
      expect(tank.hp).toBeLessThan(prevHp);
      expect(prevHp - tank.hp).toBe(BOSS_CONFIG.heavyCrushDamage);
    });

    it('Void Pulse (Heal-Mechanic): telegraphs and pulses AoE damage across the entire Boss Crater', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const playerInCrater = world.addPlayer({
        name: 'PIn',
        role: 'DD',
        x: 350,
        y: 0,
      });
      const playerOutsideCrater = world.addPlayer({
        name: 'POut',
        role: 'DD',
        x: 950,
        y: 0,
      });
      const boss = spawnWorldBoss(world);

      voidPulseAttack.telegraph(world, boss);
      const hpInBefore = playerInCrater.hp;
      const hpOutBefore = playerOutsideCrater.hp;

      voidPulseAttack.execute(world, boss);
      expect(playerInCrater.hp).toBe(hpInBefore - BOSS_CONFIG.voidPulseDamage);
      expect(playerOutsideCrater.hp).toBe(hpOutBefore);
    });

    it('Core Shield & Pylons (DD-Mechanic): spawns Pylons at 65% and 30% HP; Boss takes 90% reduced damage while Pylons stand', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 100, y: 0 });
      const boss = spawnWorldBoss(world);

      expect(world.bossState.bossPhase).toBe(1);
      expect(world.bossState.pylonIds.size).toBe(0);
      expect(world.bossState.shieldActive).toBe(false);

      // Damage boss below 65% threshold
      boss.hp = Math.round(boss.maxHp * 0.64);
      updateWorldBoss(world, 0.04);

      expect(world.bossState.bossPhase).toBe(2);
      expect(world.bossState.pylonIds.size).toBe(BOSS_CONFIG.pylonCount);
      expect(world.bossState.shieldActive).toBe(true);
      expect(boss.innateDamageTakenMul).toBe(BOSS_CONFIG.coreShieldDamageTakenMul); // 0.1

      // Boss takes 90% reduced damage
      const prevBossHp = boss.hp;
      applyDamage(world, { sourceId: dd.id, targetId: boss.id, amount: 100 });
      expect(prevBossHp - boss.hp).toBe(10); // 100 * 0.1 = 10

      // Destroy all shield pylons
      for (const pylonId of world.bossState.pylonIds) {
        const p = world.enemies.get(pylonId);
        if (p) {
          p.hp = 0;
          p.dead = true;
        }
      }
      syncBossShieldState(world);
      expect(world.bossState.shieldActive).toBe(false);
      expect(boss.innateDamageTakenMul).toBe(1);

      // Boss now takes 100% full damage
      const hpBeforeFullHit = boss.hp;
      applyDamage(world, { sourceId: dd.id, targetId: boss.id, amount: 100 });
      expect(hpBeforeFullHit - boss.hp).toBe(100);
    });
  });

  describe('3. Boss Contribution & Qualification', () => {
    it('tracks boss contribution from boss damage (1x), pylon damage (1.5x), damage taken (1x), and effective heal (1x; overheal ignored)', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 100, y: 0 });
      const tank = world.addPlayer({ name: 'Tank', role: 'TANK', x: 120, y: 0 });
      const heal = world.addPlayer({ name: 'Heal', role: 'HEAL', x: 140, y: 0 });
      const boss = spawnWorldBoss(world);
      const pylon = world.spawnEnemy('SHIELD_PYLON', { x: 200, y: 0 });

      // 1. DD damage to Boss (1.0x)
      applyDamage(world, { sourceId: dd.id, targetId: boss.id, amount: 80 });
      expect(dd.bossContribution).toBe(80);

      // 2. DD damage to Shield Pylon (1.5x)
      applyDamage(world, { sourceId: dd.id, targetId: pylon.id, amount: 100 });
      expect(dd.bossContribution).toBe(80 + 150); // 230

      // 3. Tank takes damage from Boss (1.0x)
      applyDamage(world, { sourceId: boss.id, targetId: tank.id, amount: 95 });
      expect(tank.bossContribution).toBe(95);

      // 4. Heal applies heal to Tank in Crater (effective heal counted, overheal ignored)
      // Tank is at maxHp - 95. Effective heal of 60, total heal attempted 150.
      tank.hp = tank.maxHp - 60;
      applyHeal(world, { sourceId: heal.id, targetId: tank.id, amount: 150 });
      // Effective heal is exactly 60, overheal is 90.
      expect(heal.bossContribution).toBe(60);
    });

    it('dead players who reached BOSS_MIN_CONTRIBUTION still qualify for rewards and crowns', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const player = world.addPlayer({ name: 'Hero', role: 'DD', x: 100, y: 0 });
      const boss = spawnWorldBoss(world);

      // Deal sufficient damage to exceed min contribution (120)
      applyDamage(world, { sourceId: player.id, targetId: boss.id, amount: 150 });
      expect(player.bossContribution).toBe(150);
      expect(player.bossContribution).toBeGreaterThanOrEqual(BOSS_MIN_CONTRIBUTION);

      // Player dies before boss defeat
      player.hp = 0;
      player.dead = true;

      // Defeat boss
      const qualified = triggerBossDefeated(world);
      expect(qualified).toContain(player);
      expect(player.crowns).toBe(1);
      expect(player.championStacks).toBe(1);
      expect(player.sessionBossTokensEarned).toBe(BOSS_CONFIG.tokenReward);
      expect(player.sessionSeasonXpEarned).toBe(BOSS_CONFIG.seasonXpReward);
    });

    it('players below BOSS_MIN_CONTRIBUTION do not qualify for rewards or crowns', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const slacker = world.addPlayer({ name: 'Slacker', role: 'DD', x: 100, y: 0 });
      const boss = spawnWorldBoss(world);

      applyDamage(world, { sourceId: slacker.id, targetId: boss.id, amount: 50 });
      expect(slacker.bossContribution).toBe(50);
      expect(slacker.bossContribution).toBeLessThan(BOSS_MIN_CONTRIBUTION);

      const qualified = triggerBossDefeated(world);
      expect(qualified).not.toContain(slacker);
      expect(slacker.crowns).toBe(0);
      expect(slacker.sessionBossTokensEarned).toBe(0);
      expect(slacker.sessionSeasonXpEarned).toBe(0);
    });

    it('bots receive crowns and blessings but NEVER tokens or season XP, and are excluded from onRewardPlayersBatch callback', () => {
      const rewardCb = vi.fn();
      const world = new GameWorld({
        targetSwarmerCount: 0,
        onRewardPlayersBatch: rewardCb,
      });

      const human = world.addPlayer({
        name: 'Human',
        role: 'DD',
        isBot: false,
        x: 100,
        y: 0,
      });
      const bot = world.addPlayer({
        name: 'Bot_Ally',
        role: 'TANK',
        isBot: true,
        x: 120,
        y: 0,
      });
      const boss = spawnWorldBoss(world);

      applyDamage(world, { sourceId: human.id, targetId: boss.id, amount: 200 });
      applyDamage(world, { sourceId: bot.id, targetId: boss.id, amount: 200 });

      triggerBossDefeated(world);

      // Human receives crowns, blessing, tokens & season XP
      expect(human.crowns).toBe(1);
      expect(human.championStacks).toBe(1);
      expect(human.sessionBossTokensEarned).toBe(BOSS_CONFIG.tokenReward);
      expect(human.sessionSeasonXpEarned).toBe(BOSS_CONFIG.seasonXpReward);

      // Bot receives crowns & blessing, but NEVER tokens or season XP
      expect(bot.crowns).toBe(1);
      expect(bot.championStacks).toBe(1);
      expect(bot.sessionBossTokensEarned).toBe(0);
      expect(bot.sessionSeasonXpEarned).toBe(0);

      // Callback only receives human
      expect(rewardCb).toHaveBeenCalledTimes(1);
      expect(rewardCb).toHaveBeenCalledWith([human], {
        bossTokens: BOSS_CONFIG.tokenReward,
        seasonXp: BOSS_CONFIG.seasonXpReward,
      });
    });
  });

  describe('4. Champion-Segen & Cap (CHAMPION_MAX_STACKS = 3)', () => {
    it('applies +8% damage/heal/maxHp per stack up to 3 stacks (+24%), capped even with more crowns', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const player = world.addPlayer({ name: 'Champ', role: 'DD', x: 0, y: 0 });

      // Base stats at 0 stacks
      player.crowns = 0;
      player.championStacks = 0;
      let stats = getPlayerStats(player);
      expect(stats.damageMul).toBe(1.0);
      expect(stats.healMul).toBe(1.0);

      // 1 stack (+8%)
      player.crowns = 1;
      player.championStacks = 1;
      player.statsDirty = true;
      stats = getPlayerStats(player);
      expect(stats.damageMul).toBeCloseTo(1.08, 4);
      expect(stats.healMul).toBeCloseTo(1.08, 4);
      expect(stats.maxHpMul).toBeCloseTo(1.08, 4);

      // 3 stacks (+24%)
      player.crowns = 3;
      player.championStacks = 3;
      player.statsDirty = true;
      stats = getPlayerStats(player);
      expect(stats.damageMul).toBeCloseTo(1.24, 4);

      // 5 crowns (should still be capped at 3 stacks / +24%)
      player.crowns = 5;
      player.championStacks = 3;
      player.statsDirty = true;
      stats = getPlayerStats(player);
      expect(stats.damageMul).toBeCloseTo(1.24, 4);
    });

    it('on arena reset after victory, players preserve level, XP, active perks, and pending drafts with at most 1 champion draft', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const player = world.addPlayer({
        name: 'Veteran',
        role: 'TANK',
        activeRunBoosts: ['boost_starter_perk'],
      });
      grantXp(player, xpForLevel(3) + 50); // Level 4 -> 3 level-up drafts + 1 starter boost perk
      expect(player.level).toBe(4);
      const picked1 = player.pendingDrafts[0].choices[0];
      expect(choosePerk(player, picked1)).toBe(true);
      const picked2 = player.pendingDrafts[0].choices[0];
      expect(choosePerk(player, picked2)).toBe(true);
      const unpickedDraftBefore = [...player.pendingDrafts[0].choices];
      const savedXp = player.xp;
      const savedHistory = [...player.perkHistory];
      const savedPerks = { ...player.activePerks };

      player.crowns = 2;
      player.dead = true;
      world.bossState.runPhase = 'VICTORY_COLLAPSE';

      resetArenaForNextRun(world);

      expect(player.level).toBe(4);
      expect(player.xp).toBe(savedXp);
      expect(player.xpToNext).toBe(xpForLevel(4));
      expect(player.championStacks).toBe(2);
      expect(player.activePerks).toEqual(savedPerks);
      expect(player.perkHistory).toEqual(savedHistory);
      // Kept unpicked draft + 1 Champion Blessing draft
      expect(player.pendingDrafts.length).toBe(2);
      expect(player.pendingDrafts[0].choices).toEqual(unpickedDraftBefore);
      expect(player.pendingDrafts[1].choices.length).toBe(3);
      expect(player.dead).toBe(false);
      expect(player.hp).toBe(player.maxHp);
      const distFromCenter = Math.hypot(player.x, player.y);
      expect(distFromCenter).toBeGreaterThan(2000);

      // Subsequent victory resets do NOT grant additional free Champion drafts
      player.crowns = 3;
      world.bossState.runPhase = 'VICTORY_COLLAPSE';
      resetArenaForNextRun(world);
      expect(player.championStacks).toBe(3);
      expect(player.pendingDrafts.length).toBe(2);

      // Bonus perk count remains protected across de-leveling even after run boost clears
      expect(player.activeRunBoosts).toEqual([]);
      const totalPerksAndDraftsBeforeDeath =
        player.perkHistory.length + player.pendingDrafts.length;
      removePerksAboveLevel(player, 3);
      expect(player.perkHistory.length + player.pendingDrafts.length).toBe(
        totalPerksAndDraftsBeforeDeath - 1
      );
    });

    it('on arena reset after defeat, qualified players reset to Level 1 in outer ring with 1 starter perk draft', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const player = world.addPlayer({ name: 'Veteran', role: 'TANK' });
      player.crowns = 3;
      player.level = 15;
      player.xp = 500;
      player.activePerks = { tank_colossus: 2 };
      player.perkHistory = ['tank_colossus', 'tank_colossus'];
      world.bossState.runPhase = 'DEFEAT_COLLAPSE';

      resetArenaForNextRun(world);

      expect(player.level).toBe(1);
      expect(player.xp).toBe(0);
      expect(player.xpToNext).toBe(xpForLevel(1));
      expect(player.activePerks).toEqual({});
      expect(player.perkHistory).toEqual([]);
      expect(player.championStacks).toBe(3);
      expect(player.pendingDrafts.length).toBe(1);
      expect(player.pendingDrafts[0].choices.length).toBe(3);
      expect(player.dead).toBe(false);
      expect(player.hp).toBe(player.maxHp);
      const distFromCenter = Math.hypot(player.x, player.y);
      expect(distFromCenter).toBeGreaterThan(2000);
    });

    it('raises avgLevelTrigger after victory reset so high-level survivors stay in FARMING for the next run', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        bossConfig: { runTimerSec: 480, announceSec: 30, avgLevelTrigger: 10 },
      });
      const p1 = world.addPlayer({ name: 'High1', role: 'DD' });
      const p2 = world.addPlayer({ name: 'High2', role: 'TANK' });
      grantXp(p1, xpForLevel(10) + 10);
      grantXp(p2, xpForLevel(10) + 10);
      expect(p1.level).toBe(11);
      expect(p2.level).toBe(11);

      world.bossState.runPhase = 'VICTORY_COLLAPSE';
      resetArenaForNextRun(world);

      expect(world.bossState.runPhase).toBe('FARMING');
      expect(world.bossState.avgLevelTrigger).toBeGreaterThan(11);

      world.step(TICK_DT);
      expect(world.bossState.runPhase).toBe('FARMING');
    });
  });

  describe('5. Full Headless Run Test (with shortened timers)', () => {
    it('executes a full headless victory run, 15s victory frenzy, and resets cleanly to FARMING', () => {
      const rewardCb = vi.fn();
      const world = new GameWorld({
        targetSwarmerCount: 0,
        bossConfig: {
          runTimerSec: 0.2,
          announceSec: 0.1,
          victoryCollapseSec: 15.0,
          defeatCollapseSec: 2.0,
        },
        onRewardPlayersBatch: rewardCb,
      });

      const human = world.addPlayer({
        name: 'HumanPlayer',
        role: 'DD',
        isBot: false,
        x: 100,
        y: 0,
      });
      // Give human pre-boss progression & a picked perk to verify preservation after victory
      grantXp(human, xpForLevel(2) + 10);
      expect(human.level).toBe(3);
      const chosenPerk1 = human.pendingDrafts[0].choices[0];
      expect(choosePerk(human, chosenPerk1)).toBe(true);
      const preVictoryLevel = human.level;
      const preVictoryXp = human.xp;

      const bot = world.addPlayer({
        name: 'BotBuddy',
        role: 'TANK',
        isBot: true,
        x: 120,
        y: 0,
      });

      // 1. FARMING -> BOSS_INCOMING
      world.step(0.24);
      expect(world.bossState.runPhase).toBe('BOSS_INCOMING');

      // 2. BOSS_INCOMING -> BOSS_FIGHT
      world.step(0.12);
      expect(world.bossState.runPhase).toBe('BOSS_FIGHT');
      const boss = world.enemies.get(world.bossState.bossEntityId!)!;
      expect(boss).toBeDefined();

      // Players deal damage to boss and qualify
      applyDamage(world, { sourceId: human.id, targetId: boss.id, amount: 250 });
      applyDamage(world, { sourceId: bot.id, targetId: boss.id, amount: 250 });

      // Kill the boss
      applyDamage(world, {
        sourceId: human.id,
        targetId: boss.id,
        amount: boss.hp + 500,
      });
      expect(world.bossState.runPhase).toBe('VICTORY_COLLAPSE');
      expect(world.bossState.countdown).toBe(15.0);

      // Verify batch rewards were called immediately for qualified humans
      expect(rewardCb).toHaveBeenCalledTimes(1);
      expect(rewardCb).toHaveBeenCalledWith([human], {
        bossTokens: BOSS_CONFIG.tokenReward,
        seasonXp: BOSS_CONFIG.seasonXpReward,
      });
      expect(human.sessionBossTokensEarned).toBe(25);
      expect(human.sessionSeasonXpEarned).toBe(250);
      expect(human.crowns).toBe(1);

      // Run VICTORY_COLLAPSE for full 15 seconds (375 ticks at dt = 0.04)
      for (let t = 0; t < 374; t++) {
        world.step(TICK_DT);
        expect(world.bossState.runPhase).toBe('VICTORY_COLLAPSE');
      }

      // Step one more tick to complete 15.0s
      world.step(TICK_DT);
      expect(world.bossState.runPhase).toBe('FARMING');
      expect(human.level).toBeGreaterThanOrEqual(preVictoryLevel);
      expect(human.xp).toBeGreaterThanOrEqual(preVictoryXp);
      expect(human.activePerks[chosenPerk1]).toBe(1);
      expect(human.perkHistory).toContain(chosenPerk1);
      expect(human.crowns).toBe(1);
      expect(human.championStacks).toBe(1);
      // 1 unpicked draft from initial level 2 + 1 champion blessing + any victory orb level-ups
      expect(human.pendingDrafts.length).toBe(
        1 + (human.level - preVictoryLevel) + 1
      );
    });

    it('executes a second headless run ending in defeat collapse by enrage without rewards', () => {
      const rewardCb = vi.fn();
      const world = new GameWorld({
        targetSwarmerCount: 0,
        bossConfig: {
          runTimerSec: 0.1,
          announceSec: 0.1,
          enrageSec: 0.3,
          defeatCollapseSec: 0.2,
        },
        onRewardPlayersBatch: rewardCb,
      });

      const human = world.addPlayer({
        name: 'Human2',
        role: 'DD',
        isBot: false,
        x: 80,
        y: 80,
      });

      // 1. Advance to BOSS_FIGHT
      world.step(0.12);
      world.step(0.12);
      expect(world.bossState.runPhase).toBe('BOSS_FIGHT');

      // Human deals partial damage (< 120)
      const boss = world.enemies.get(world.bossState.bossEntityId!)!;
      applyDamage(world, { sourceId: human.id, targetId: boss.id, amount: 60 });

      // Enrage triggers
      world.step(0.32);
      expect(world.bossState.runPhase).toBe('DEFEAT_COLLAPSE');
      expect(human.dead).toBe(true);
      expect(human.crowns).toBe(0);
      expect(human.sessionBossTokensEarned).toBe(0);
      expect(rewardCb).not.toHaveBeenCalled();

      // Finish defeat collapse
      world.step(0.24);
      expect(world.bossState.runPhase).toBe('FARMING');
      expect(human.dead).toBe(false);
      expect(human.level).toBe(1);
      expect(human.crowns).toBe(0);
      expect(human.championStacks).toBe(0);
      expect(human.pendingDrafts.length).toBe(0); // No champion blessing -> no starter perk
    });
  });
});
