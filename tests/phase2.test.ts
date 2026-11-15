import { beforeEach, describe, expect, it } from 'vitest';
import {
  ENEMY_ARCHETYPES,
  SCALING_CONFIG,
  THREAT_CONFIG,
  XP_CONFIG,
  levelFromXp,
  xpForLevel,
  xpThresholdForLevel,
} from '../src/shared/config.js';
import { GameWorld } from '../src/server/gameWorld.js';
import {
  applyDamage,
  applyHeal,
  clearCombatHooks,
} from '../src/server/systems/combat.js';
import {
  calculateScalingMultiplier,
  updateEnemyScaling,
} from '../src/server/systems/enemySystem.js';
import {
  addThreat,
  applyTaunt,
  clearPlayerThreat,
  decayThreat,
  registerThreatCombatHook,
  selectTarget,
} from '../src/server/systems/threatSystem.js';
import {
  canPlayerCollectOrb,
  grantXp,
  handlePlayerDeathXpDrop,
  registerXpCombatHook,
} from '../src/server/systems/xpSystem.js';

describe('Phase 2: Modulares Gegner-Ökosystem, Threat, Skalierung & XP', () => {
  beforeEach(() => {
    clearCombatHooks();
    registerThreatCombatHook();
    registerXpCombatHook();
  });

  describe('1. Threat System', () => {
    it('generates 1x threat for DD damage and 4x threat for TANK damage', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 0, y: 0 });
      const tank = world.addPlayer({ name: 'Tank', role: 'TANK', x: 0, y: 0 });
      const enemy = world.spawnEnemy('BRUISER', { x: 50, y: 0 });

      applyDamage(world, { sourceId: dd.id, targetId: enemy.id, amount: 20 });
      expect(enemy.threatTable.get(dd.id)).toBe(
        20 * THREAT_CONFIG.damageMultiplier
      );

      applyDamage(world, { sourceId: tank.id, targetId: enemy.id, amount: 10 });
      expect(enemy.threatTable.get(tank.id)).toBe(
        10 * THREAT_CONFIG.tankDamageMultiplier
      );
    });

    it('splits 0.5x effective healing threat across engaged enemies (ignoring overheal)', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const healer = world.addPlayer({ name: 'Heal', role: 'HEAL', x: 0, y: 0 });
      const tank = world.addPlayer({ name: 'Tank', role: 'TANK', x: 0, y: 0 });
      tank.hp = 160;
      tank.maxHp = 200;

      const e1 = world.spawnEnemy('BRUISER', { x: 50, y: 0 });
      const e2 = world.spawnEnemy('BRUISER', { x: -50, y: 0 });
      const e3Unengaged = world.spawnEnemy('BRUISER', { x: 0, y: 50 });

      addThreat(e1, tank.id, 50, world.time);
      addThreat(e2, tank.id, 50, world.time);

      // Heal for 60, but missing HP is 40 -> effectiveHeal = 40, overheal = 20
      applyHeal(world, { sourceId: healer.id, targetId: tank.id, amount: 60 });

      const expectedThreatShare = (40 * THREAT_CONFIG.healMultiplier) / 2; // 10 each
      expect(e1.threatTable.get(healer.id)).toBe(expectedThreatShare);
      expect(e2.threatTable.get(healer.id)).toBe(expectedThreatShare);
      expect(e3Unengaged.threatTable.has(healer.id)).toBe(false);
    });

    it('decays threat by 10%/s when distance > 900 and clears dead players', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const p1 = world.addPlayer({ name: 'Far', role: 'DD', x: 1200, y: 0 });
      const p2 = world.addPlayer({ name: 'Near', role: 'DD', x: 200, y: 0 });
      const enemy = world.spawnEnemy('BRUISER', { x: 0, y: 0 });

      addThreat(enemy, p1.id, 100, world.time);
      addThreat(enemy, p2.id, 100, world.time);

      decayThreat(enemy, world.players, 1.0);
      expect(enemy.threatTable.get(p2.id)).toBe(100);
      expect(enemy.threatTable.get(p1.id)).toBeCloseTo(90);

      p1.dead = true;
      decayThreat(enemy, world.players, 1.0);
      expect(enemy.threatTable.has(p1.id)).toBe(false);

      clearPlayerThreat([enemy], p2.id);
      expect(enemy.threatTable.has(p2.id)).toBe(false);
    });
  });

  describe('2. selectTarget and Taunt Override', () => {
    it('selects highest threat player, and TAUNT sets highest + 10% and overrides target', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 100, y: 0 });
      const tank = world.addPlayer({ name: 'Tank', role: 'TANK', x: -100, y: 0 });
      const enemy = world.spawnEnemy('BRUISER', { x: 0, y: 0 });

      addThreat(enemy, dd.id, 200, world.time);
      addThreat(enemy, tank.id, 50, world.time);

      let target = selectTarget(enemy, world.players);
      expect(target?.id).toBe(dd.id);

      applyTaunt(enemy, tank.id, 3.0, world.time);
      expect(enemy.threatTable.get(tank.id)).toBe(220);

      // Even if DD deals massive damage during the 3s taunt window, enemy stays on Tank
      addThreat(enemy, dd.id, 500, world.time);
      target = selectTarget(enemy, world.players);
      expect(target?.id).toBe(tank.id);
    });
  });

  describe('3. Local Enemy Scaling', () => {
    it('calculates scaling multiplier correctly', () => {
      expect(calculateScalingMultiplier(1)).toBe(1.0);
      expect(calculateScalingMultiplier(2)).toBe(1.25);
      expect(calculateScalingMultiplier(3)).toBe(1.5);
    });

    it('scales MEDIUM/LARGE enemy stats on active participation, delays scale-down by 8s, and resets on empty threat table', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const p1 = world.addPlayer({ name: 'P1', role: 'DD', x: 0, y: 0 });
      const p2 = world.addPlayer({ name: 'P2', role: 'TANK', x: 100, y: 0 });
      const passerby = world.addPlayer({ name: 'Passer', role: 'DD', x: 200, y: 0 });
      const enemy = world.spawnEnemy('GOLIATH', { x: 0, y: 0 });
      const baseMaxHp = enemy.baseMaxHp;
      enemy.hp = baseMaxHp / 2; // 50% HP
      world.rebuildSpatialHashes();

      // P1 engages; P2 and passerby have only been near for 0s (< 1.5s dwell)
      addThreat(enemy, p1.id, 10, world.time);
      updateEnemyScaling(world, enemy, 0.04);
      expect(enemy.activeParticipants).toBe(1);
      expect(enemy.maxHp).toBe(baseMaxHp);

      // Passerby leaves before 1.5s dwell -> never scales enemy
      passerby.x = 1000;
      world.rebuildSpatialHashes();

      // P2 attacks -> immediately 2 participants (1.25x scale), preserving 50% HP ratio
      addThreat(enemy, p2.id, 10, world.time);
      updateEnemyScaling(world, enemy, 0.04);
      expect(enemy.activeParticipants).toBe(2);
      expect(enemy.maxHp).toBe(Math.round(baseMaxHp * 1.25));
      expect(enemy.hp).toBe(Math.round(enemy.maxHp * 0.5));

      // P2 dies/leaves -> scale-down waits 8s (scaleDownDelaySec)
      p2.dead = true;
      enemy.threatTable.delete(p2.id);
      enemy.lastThreatAt.delete(p2.id);
      world.rebuildSpatialHashes();

      world.time += 4.0;
      addThreat(enemy, p1.id, 5, world.time);
      updateEnemyScaling(world, enemy, 0.04);
      expect(enemy.activeParticipants).toBe(2); // Still 2 after 4s (< 8s)

      world.time += SCALING_CONFIG.scaleDownDelaySec + 0.5;
      addThreat(enemy, p1.id, 5, world.time);
      updateEnemyScaling(world, enemy, 0.04);
      expect(enemy.activeParticipants).toBe(1); // Scaled down after 8s
      expect(enemy.maxHp).toBe(baseMaxHp);

      // Empty threat table -> Leash reset
      clearPlayerThreat([enemy], p1.id);
      updateEnemyScaling(world, enemy, 0.04);
      expect(enemy.activeParticipants).toBe(1);
      expect(enemy.hp).toBe(baseMaxHp);
    });
  });

  describe('4. XP Curve, Level Recalculation & Corpse-Run Protection', () => {
    it('calculates XP thresholds and recalculates levels + LIFO perks on death', () => {
      expect(levelFromXp(0)).toBe(1);
      expect(xpForLevel(1)).toBe(XP_CONFIG.baseXp);
      expect(xpThresholdForLevel(1)).toBe(0);
      expect(xpThresholdForLevel(2)).toBe(XP_CONFIG.baseXp);

      const world = new GameWorld({ targetSwarmerCount: 0 });
      const victim = world.addPlayer({
        id: 'v1',
        name: 'Victim',
        role: 'DD',
        x: 100,
        y: 100,
      });
      const looter = world.addPlayer({
        id: 'l1',
        name: 'Looter',
        role: 'DD',
        x: 100,
        y: 100,
      });
      const bot = world.addPlayer({
        id: 'b1',
        name: 'Bot',
        role: 'DD',
        isBot: true,
        x: 100,
        y: 100,
      });

      const level3Xp = xpForLevel(2) + 20;
      grantXp(victim, level3Xp);
      expect(victim.level).toBe(3);

      const victimWithPerks = victim as unknown as {
        perkHistory: string[];
        activePerks: Record<string, number>;
      };
      victimWithPerks.perkHistory = ['dd_aoe_splash', 'dd_chain'];
      victimWithPerks.activePerks = { dd_aoe_splash: 1, dd_chain: 1 };

      const orbs = handlePlayerDeathXpDrop(world, victim);
      expect(orbs).toHaveLength(1);
      expect(victim.xp).toBe(level3Xp - Math.floor(level3Xp * XP_CONFIG.deathDropRatio));
      expect(victim.level).toBe(2);
      // LIFO perk removal removed 'dd_chain'
      expect(victimWithPerks.perkHistory).toEqual(['dd_aoe_splash']);
      expect(victimWithPerks.activePerks.dd_chain).toBeUndefined();
      expect(victimWithPerks.activePerks.dd_aoe_splash).toBe(1);

      const deathOrb = orbs[0];
      expect(canPlayerCollectOrb(looter, deathOrb, world.time)).toBe(false);
      expect(canPlayerCollectOrb(bot, deathOrb, world.time + 30)).toBe(false);
      expect(canPlayerCollectOrb(victim, deathOrb, world.time)).toBe(true);
      expect(
        canPlayerCollectOrb(
          looter,
          deathOrb,
          world.time + XP_CONFIG.corpseRunProtectionSec + 1
        )
      ).toBe(false);
    });

    it('uses a significantly slower overall XP curve across early and high levels', () => {
      expect(XP_CONFIG.baseXp).toBe(200);
      expect(XP_CONFIG.exponent).toBe(2.1);
      expect(xpForLevel(1)).toBe(200);
      expect(levelFromXp(199)).toBe(1);
      expect(levelFromXp(200)).toBe(2);
      expect(xpForLevel(2)).toBe(857);
      expect(xpThresholdForLevel(10)).toBe(xpForLevel(9));
      expect(xpThresholdForLevel(10)).toBe(20181);
      expect(xpThresholdForLevel(20)).toBeGreaterThanOrEqual(90000);
    });

    it('shares enemy orb XP with all living players within xpShareRadius when Tank collects the orb', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const tank = world.addPlayer({
        id: 'tank',
        name: 'Tank',
        role: 'TANK',
        x: 0,
        y: 0,
      });
      const rangedDd = world.addPlayer({
        id: 'dd',
        name: 'DD',
        role: 'DD',
        x: 450,
        y: 0,
      });
      const healer = world.addPlayer({
        id: 'heal',
        name: 'Heal',
        role: 'HEAL',
        x: 600,
        y: 0,
      });
      const farPlayer = world.addPlayer({
        id: 'far',
        name: 'Far',
        role: 'DD',
        x: XP_CONFIG.xpShareRadius + 300,
        y: 0,
      });

      // Spawn an enemy orb directly on the Tank (as when Tank stands in melee)
      world.spawnXpOrb({ x: 0, y: 0, value: 45 });
      world.step(0.04);

      expect(world.xpOrbs.size).toBe(0);
      expect(tank.xp).toBe(45);
      expect(rangedDd.xp).toBe(45);
      expect(healer.xp).toBe(45);
      expect(farPlayer.xp).toBe(0);
    });
  });

  describe('5. Headless Simulation: Spawns, Tank Taunt & Corpse-Run Recovery', () => {
    it('spawns SMALL in outer ring, MEDIUM in middle ring, and LARGE near center; Tank Taunt switches target; dying player drops & recovers 50% XP', () => {
      const world = new GameWorld();

      let smallCount = 0;
      let mediumCount = 0;
      let largeCount = 0;

      for (const enemy of world.enemies.values()) {
        const dist = Math.hypot(enemy.x, enemy.y);
        if (enemy.tier === 'SMALL') {
          smallCount++;
          expect(dist).toBeGreaterThanOrEqual(
            ENEMY_ARCHETYPES.SWARMER.minSpawnRadius - 1
          );
          expect(dist).toBeLessThanOrEqual(
            ENEMY_ARCHETYPES.SWARMER.maxSpawnRadius + 1
          );
        } else if (enemy.tier === 'MEDIUM') {
          mediumCount++;
          expect(dist).toBeGreaterThanOrEqual(1199);
          expect(dist).toBeLessThanOrEqual(1881);
        } else if (enemy.tier === 'LARGE') {
          largeCount++;
          expect(dist).toBeGreaterThanOrEqual(
            ENEMY_ARCHETYPES.GOLIATH.minSpawnRadius - 1
          );
          expect(dist).toBeLessThanOrEqual(
            ENEMY_ARCHETYPES.GOLIATH.maxSpawnRadius + 1
          );
        }
      }

      expect(smallCount).toBe(ENEMY_ARCHETYPES.SWARMER.targetCount);
      expect(mediumCount).toBe(
        ENEMY_ARCHETYPES.BRUISER.targetCount +
          ENEMY_ARCHETYPES.SPITTER.targetCount
      );
      expect(largeCount).toBe(ENEMY_ARCHETYPES.GOLIATH.targetCount);

      // Controlled headless test for Tank Taunt + XP drop/recovery
      const testWorld = new GameWorld({ targetSwarmerCount: 0 });
      const tank = testWorld.addPlayer({
        name: 'Tank',
        role: 'TANK',
        x: 2000,
        y: 0,
      });
      const dd = testWorld.addPlayer({
        name: 'DD',
        role: 'DD',
        x: 2050,
        y: 0,
      });
      const goliath = testWorld.spawnEnemy('GOLIATH', { x: 2020, y: 0 });

      addThreat(goliath, dd.id, 500, testWorld.time);
      testWorld.step(0.04);
      expect(goliath.targetPlayerId).toBe(dd.id);

      // Tank uses Ability 2 (Magnet-Spott)
      testWorld.queuePlayerInput(tank.id, {
        seq: 1,
        moveX: 0,
        moveY: 0,
        aimX: 1,
        aimY: 0,
        ability1: false,
        ability2: true,
      });
      testWorld.step(0.04);
      expect(goliath.targetPlayerId).toBe(tank.id);

      // DD has 160 XP and dies to enemy damage -> drops 80 XP orb at (2050, 0)
      grantXp(dd, 160);
      expect(dd.xp).toBe(160);
      applyDamage(testWorld, {
        sourceId: goliath.id,
        targetId: dd.id,
        amount: dd.hp + 50,
        kind: 'ENEMY_MELEE',
      });
      expect(dd.dead).toBe(true);
      expect(dd.xp).toBe(80);
      expect(testWorld.xpOrbs.size).toBe(1);

      // DD respawns at death spot and collects own corpse orb -> back to 160 XP
      dd.dead = false;
      dd.hp = dd.maxHp;
      dd.x = 2050;
      dd.y = 0;
      testWorld.step(0.04);

      expect(dd.xp).toBe(160);
      expect(testWorld.xpOrbs.size).toBe(0);
    });
  });
});
