import { describe, expect, it } from 'vitest';
import { formatPlayerDisplayName } from '../src/client/render/entityRenderer.js';
import { evaluateBotBrain } from '../src/server/bots/brain.js';
import {
  type BotBuddyLink,
  updateBuddyMatching,
} from '../src/server/bots/buddyMatcher.js';
import { isPlayerAfk } from '../src/server/playerLifecycle.js';
import { buildBotPerception } from '../src/server/bots/perception.js';
import {
  arrive,
  flee,
  hazardAvoidance,
  orbit,
  seek,
  separation,
} from '../src/server/bots/steering.js';
import { GameWorld } from '../src/server/gameWorld.js';
import {
  BOT_CONFIG,
  MIN_ARENA_POPULATION,
  TICK_DT,
  XP_CONFIG,
} from '../src/shared/config.js';
import { stepMovement } from '../src/shared/sim/movement.js';

function createDeterministicRng(seed = 1337): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe('Phase 2b: Smart-Bot-System, Auto-Fill & Trinity-Buddy-Logik', () => {
  describe('1. Unit Tests: steering.ts (Hazard-Avoidance & Vector Behaviors)', () => {
    it('hazardAvoidance steers bot directly out of a HazardZone', () => {
      const bot = {
        x: 520,
        y: 500,
        vx: 0,
        vy: 0,
        radius: 22,
        dashVx: 0,
        dashVy: 0,
        dashUntil: 0,
      };
      const hazard = { x: 500, y: 500, radius: 95 };

      const escapeVec = hazardAvoidance(
        bot,
        [hazard],
        BOT_CONFIG.hazardSafetyMargin
      );
      expect(escapeVec.x).toBeGreaterThan(0.95);
      expect(Math.abs(escapeVec.y)).toBeLessThan(0.05);

      // Step movement for 0.6s along hazardAvoidance vector -> bot leaves HazardZone
      let time = 0;
      for (let i = 0; i < 15; i++) {
        time += TICK_DT;
        const move = hazardAvoidance(
          bot,
          [hazard],
          BOT_CONFIG.hazardSafetyMargin
        );
        stepMovement(bot, {
          moveX: move.x,
          moveY: move.y,
          baseSpeed: 290,
          moveSpeedMul: 1.0,
          dt: TICK_DT,
          now: time,
        });
      }

      const finalDist = Math.hypot(bot.x - hazard.x, bot.y - hazard.y);
      expect(finalDist).toBeGreaterThan(hazard.radius + bot.radius);
    });

    it('computes seek, flee, arrive, orbit, and separation vectors', () => {
      const s = seek(0, 0, 100, 0);
      expect(s.x).toBeCloseTo(1);
      expect(s.y).toBeCloseTo(0);

      const f = flee(100, 0, 0, 0);
      expect(f.x).toBeCloseTo(1);
      expect(f.y).toBeCloseTo(0);

      const arrStop = arrive(10, 0, 0, 0, 20, 100);
      expect(arrStop.x).toBe(0);
      expect(arrStop.y).toBe(0);

      const orb = orbit(100, 0, 0, 0, 100, true);
      expect(Math.hypot(orb.x, orb.y)).toBeCloseTo(1);

      const sep = separation(
        { id: 'b1', x: 10, y: 0, radius: 22 },
        [{ id: 'b2', x: 0, y: 0, radius: 22 }],
        70
      );
      expect(sep.x).toBeGreaterThan(0);
    });
  });

  describe('2. Unit Tests: brain.ts & perception.ts', () => {
    it('chooses RETREAT when bot HP is low', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const bot = world.addPlayer({
        name: 'BotDD',
        role: 'DD',
        isBot: true,
        x: 1000,
        y: 1000,
      });
      world.spawnEnemy('BRUISER', { x: 1120, y: 1000 });
      world.rebuildSpatialHashes();

      // Low HP (20% <= retreatHpRatio 28%)
      bot.hp = Math.floor(bot.maxHp * 0.2);

      const perception = buildBotPerception(world, bot, 0);
      const decision = evaluateBotBrain(perception);

      expect(decision.state).toBe('RETREAT');
    });

    it('chooses DODGE when inside an active HazardZone and ignores foreign death orbs in perception', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const bot = world.addPlayer({
        id: 'bot_1',
        name: 'BotTank',
        role: 'TANK',
        isBot: true,
        x: 500,
        y: 500,
      });

      // Spawn foreign player's death orb vs regular orb vs bot's own death orb
      world.spawnXpOrb({
        x: 520,
        y: 500,
        value: 80,
        droppedByPlayerId: 'human_victim',
        protectedUntil: 0, // Even after protection expires, bots must ignore foreign death orbs
      });
      const ownDeathOrb = world.spawnXpOrb({
        x: 560,
        y: 500,
        value: 40,
        droppedByPlayerId: bot.id,
      });
      const normalOrb = world.spawnXpOrb({
        x: 600,
        y: 500,
        value: 18,
      });

      const p1 = buildBotPerception(world, bot, 0);
      expect(p1.orbs.map((o) => o.orb.id)).toEqual([
        ownDeathOrb.id,
        normalOrb.id,
      ]);

      // Spawn hazard telegraph on top of bot
      world.spawnZone({
        ownerId: 'enemy_1',
        kind: 'HAZARD_ZONE',
        x: 510,
        y: 500,
        radius: 90,
        duration: 1.0,
        damage: 50,
        triggered: false,
      });

      const p2 = buildBotPerception(world, bot, 0);
      const decision = evaluateBotBrain(p2);
      expect(decision.state).toBe('DODGE');
    });
  });

  describe('3. Unit Tests: buddyMatcher.ts & Bot Tag Display', () => {
    it('assigns a TANK and a DD bot to a human HEAL player (max 2 bots) and unbinds on large distance or disconnect', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const humanHeal = world.addPlayer({
        id: 'human_heal',
        name: 'Mercy',
        role: 'HEAL',
        isBot: false,
        x: 1500,
        y: 0,
      });
      const botTank = world.addPlayer({
        id: 'bot_tank',
        name: 'Aegis',
        role: 'TANK',
        isBot: true,
        x: 1650,
        y: 20,
      });
      const botDd = world.addPlayer({
        id: 'bot_dd',
        name: 'Vex',
        role: 'DD',
        isBot: true,
        x: 1580,
        y: -40,
      });
      const botHealExtra = world.addPlayer({
        id: 'bot_heal',
        name: 'Lyra',
        role: 'HEAL',
        isBot: true,
        x: 1520,
        y: 10,
      });
      const botDdExtra = world.addPlayer({
        id: 'bot_dd_2',
        name: 'Nyx',
        role: 'DD',
        isBot: true,
        x: 1700,
        y: 0,
      });

      const links = new Map<string, BotBuddyLink>();
      updateBuddyMatching(world.players, links);

      expect(links.get(botTank.id)?.buddyId).toBe(humanHeal.id);
      expect(links.get(botDd.id)?.buddyId).toBe(humanHeal.id);
      // Max 2 bots bound to the human
      expect(links.get(botHealExtra.id)?.buddyId).toBeNull();
      expect(links.get(botDdExtra.id)?.buddyId).toBeNull();
      // Unbound bots form a squad together
      expect(links.get(botHealExtra.id)?.squadLeaderId).toBeTruthy();
      expect(links.get(botDdExtra.id)?.squadLeaderId).toBe(
        links.get(botHealExtra.id)?.squadLeaderId
      );

      // Move botTank beyond unbindDistance -> unbinds from humanHeal
      botTank.x = -1500;
      botTank.y = 0;
      updateBuddyMatching(world.players, links, {
        unbindDistance: 2200,
        assignRadius: 2200,
      });
      expect(links.get(botTank.id)?.buddyId).toBeNull();

      // Human leaves room -> all bindings to human dissolve
      world.removePlayer(humanHeal.id);
      updateBuddyMatching(world.players, links);
      expect(links.get(botDd.id)?.buddyId).toBeNull();
    });

    it('formats bot tag on player name when SHOW_BOT_TAG is active', () => {
      expect(
        formatPlayerDisplayName({ name: 'Aegis', isBot: true }, true)
      ).toContain('Aegis');
      expect(
        formatPlayerDisplayName({ name: 'Aegis', isBot: true }, true)
      ).not.toBe('Aegis');
      expect(
        formatPlayerDisplayName({ name: 'Aegis', isBot: true }, false)
      ).toBe('Aegis');
      expect(
        formatPlayerDisplayName({ name: 'Player1', isBot: false }, true)
      ).toBe('Player1');
    });
  });

  describe('4. Headless Simulation: Auto-Fill, Trinity-Buddy, Hazard Dodge & Performance Budget', () => {
    it('maintains 10 total players with 1 human, and 0 bots when 12 humans are present', () => {
      const world = new GameWorld({
        minArenaPopulation: MIN_ARENA_POPULATION,
        rng: createDeterministicRng(42),
      });

      const human1 = world.addPlayer({
        id: 'h_1',
        name: 'Human1',
        role: 'DD',
        isBot: false,
      });

      // Run 25 ticks (1s) with 1 human
      for (let t = 0; t < 25; t++) {
        world.step(TICK_DT);
      }

      expect(world.getHumanPlayerCount()).toBe(1);
      expect(world.getBotPlayerCount()).toBe(9);
      expect(world.players.size).toBe(10);

      // Verify bots use the exact same input pipeline (lastAckSeq advances)
      for (const p of world.players.values()) {
        if (p.isBot) {
          expect(p.lastAckSeq).toBeGreaterThan(0);
        }
      }

      // Add 11 more humans -> 12 humans total
      const extraHumans: string[] = [];
      for (let i = 2; i <= 12; i++) {
        const h = world.addPlayer({
          id: `h_${i}`,
          name: `Human${i}`,
          role: i % 3 === 0 ? 'TANK' : i % 2 === 0 ? 'HEAL' : 'DD',
          isBot: false,
        });
        extraHumans.push(h.id);
      }

      for (let t = 0; t < 20; t++) {
        world.step(TICK_DT);
      }

      expect(world.getHumanPlayerCount()).toBe(12);
      expect(world.getBotPlayerCount()).toBe(0);
      expect(world.players.size).toBe(12);

      // Remove the 11 extra humans -> bots auto-fill back to 10 total participants
      for (const id of extraHumans) {
        world.removePlayer(id);
      }
      for (let t = 0; t < 10; t++) {
        world.step(TICK_DT);
      }

      expect(world.players.has(human1.id)).toBe(true);
      expect(world.getHumanPlayerCount()).toBe(1);
      expect(world.getBotPlayerCount()).toBe(9);
      expect(world.players.size).toBe(10);
    });

    it('ensures a human HEAL has a TANK bot and a DD bot within radius 500 inside 30s simulated time, with Bot-KI <= 2ms/tick', () => {
      const world = new GameWorld({
        minArenaPopulation: MIN_ARENA_POPULATION,
        rng: createDeterministicRng(2026),
      });

      const humanHeal = world.addPlayer({
        id: 'human_healer',
        name: 'Aria',
        role: 'HEAL',
        isBot: false,
        x: 2200,
        y: 0,
      });

      let matchedWithin500 = false;
      const stepDurationsMs: number[] = [];

      // Simulate up to 30s (750 ticks at 25 Hz) with periodic aim input from the active human
      let seq = 1;
      for (let tick = 1; tick <= 750; tick++) {
        if (tick % 50 === 0) {
          world.queuePlayerInput(humanHeal.id, {
            seq: seq++,
            moveX: 0,
            moveY: 0,
            aimX: Math.cos(tick * 0.05),
            aimY: Math.sin(tick * 0.05),
            ability1: false,
            ability2: false,
          });
        }
        world.step(TICK_DT);
        stepDurationsMs.push(world.lastBotStepMs);

        let hasTankNear = false;
        let hasDdNear = false;

        for (const p of world.players.values()) {
          if (!p.isBot || p.dead) continue;
          const dist = Math.hypot(p.x - humanHeal.x, p.y - humanHeal.y);
          if (dist <= 500) {
            if (p.role === 'TANK') hasTankNear = true;
            if (p.role === 'DD') hasDdNear = true;
          }
        }

        if (hasTankNear && hasDdNear) {
          matchedWithin500 = true;
        }
      }

      expect(matchedWithin500).toBe(true);

      // Final check at end of simulation
      let tankIn500 = false;
      let ddIn500 = false;
      for (const p of world.players.values()) {
        if (!p.isBot || p.dead) continue;
        const dist = Math.hypot(p.x - humanHeal.x, p.y - humanHeal.y);
        if (dist <= 500) {
          if (p.role === 'TANK') tankIn500 = true;
          if (p.role === 'DD') ddIn500 = true;
        }
      }
      expect(tankIn500).toBe(true);
      expect(ddIn500).toBe(true);

      const avgBotStepMs =
        stepDurationsMs.reduce((a, b) => a + b, 0) / stepDurationsMs.length;
      expect(avgBotStepMs).toBeLessThanOrEqual(BOT_CONFIG.maxTickBudgetMs);
    });

    it('bots dodge telegraphed HazardZones and stand outside at telegraph end in >= 80% of cases', () => {
      const rng = createDeterministicRng(99);
      const totalTrials = 25;
      let dodgedCount = 0;

      for (let i = 0; i < totalTrials; i++) {
        const world = new GameWorld({
          targetSwarmerCount: 0,
          minArenaPopulation: 0,
          rng,
        });

        const role = i % 3 === 0 ? 'TANK' : i % 2 === 0 ? 'HEAL' : 'DD';
        const bot = world.addPlayer({
          id: `bot_dodge_${i}`,
          name: `Dodger${i}`,
          role,
          isBot: true,
          x: 1600,
          y: 0,
        });

        // Place hazard telegraph with realistic offset around bot position (radius 95, duration 0.9s)
        const offsetAngle = (i / totalTrials) * Math.PI * 2;
        const offsetDist = 15 + (i % 4) * 10;
        const hzX = bot.x + Math.cos(offsetAngle) * offsetDist;
        const hzY = bot.y + Math.sin(offsetAngle) * offsetDist;
        const hzRadius = 95;
        const duration = 0.9;

        world.spawnZone({
          ownerId: 'spitter_1',
          kind: 'HAZARD_ZONE',
          x: hzX,
          y: hzY,
          radius: hzRadius,
          duration,
          damage: 40,
          triggered: false,
        });

        const ticksBeforeExplosion = Math.floor(duration / TICK_DT);
        for (let t = 0; t < ticksBeforeExplosion; t++) {
          world.step(TICK_DT);
        }

        const distAtEnd = Math.hypot(bot.x - hzX, bot.y - hzY);
        if (distAtEnd > hzRadius) {
          dodgedCount++;
        }
      }

      const dodgeRatio = dodgedCount / totalTrials;
      expect(dodgeRatio).toBeGreaterThanOrEqual(0.8);
    });
  });

  describe('5. Idle Individualization & Role-Based Escort Behavior', () => {
    it('keeps companion bots near a stationary human while moving and scanning individually', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        rng: createDeterministicRng(777),
      });

      const human = world.addPlayer({
        id: 'h_idle',
        name: 'Mercy',
        role: 'HEAL',
        isBot: false,
        x: 1800,
        y: 0,
      });

      const tank = world.addPlayer({
        id: 'b_tank',
        name: 'Aegis',
        role: 'TANK',
        isBot: true,
        x: 1920,
        y: 40,
      });

      const dd = world.addPlayer({
        id: 'b_dd',
        name: 'Vex',
        role: 'DD',
        isBot: true,
        x: 1890,
        y: -70,
      });

      let tankTravel = 0;
      let ddTravel = 0;
      let prevTank = { x: tank.x, y: tank.y };
      let prevDd = { x: dd.x, y: dd.y };
      let maxTankDist = 0;
      let maxDdDist = 0;
      let minInterBotDist = Infinity;
      const tankAimAngles = new Set<number>();
      const ddAimAngles = new Set<number>();

      for (let t = 0; t < 250; t++) {
        world.step(TICK_DT);

        tankTravel += Math.hypot(tank.x - prevTank.x, tank.y - prevTank.y);
        ddTravel += Math.hypot(dd.x - prevDd.x, dd.y - prevDd.y);
        prevTank = { x: tank.x, y: tank.y };
        prevDd = { x: dd.x, y: dd.y };

        maxTankDist = Math.max(
          maxTankDist,
          Math.hypot(tank.x - human.x, tank.y - human.y)
        );
        maxDdDist = Math.max(
          maxDdDist,
          Math.hypot(dd.x - human.x, dd.y - human.y)
        );
        minInterBotDist = Math.min(
          minInterBotDist,
          Math.hypot(tank.x - dd.x, tank.y - dd.y)
        );

        tankAimAngles.add(Math.round(Math.atan2(tank.aimY, tank.aimX) * 4));
        ddAimAngles.add(Math.round(Math.atan2(dd.aimY, dd.aimX) * 4));
      }

      // Complementary bots remain bound & stick close to the human
      expect(world.botSystemState.links.get(tank.id)?.buddyId).toBe(human.id);
      expect(world.botSystemState.links.get(dd.id)?.buddyId).toBe(human.id);
      expect(maxTankDist).toBeLessThanOrEqual(BOT_CONFIG.buddyMaxDist);
      expect(maxDdDist).toBeLessThanOrEqual(BOT_CONFIG.buddyMaxDist);

      // Bots actively patrol/pace/orbit rather than freezing at one radius
      expect(tankTravel).toBeGreaterThan(150);
      expect(ddTravel).toBeGreaterThan(250);
      expect(minInterBotDist).toBeGreaterThan(55);

      // Bots smoothly scan multiple distinct look angles instead of staring fixedly
      expect(tankAimAngles.size).toBeGreaterThanOrEqual(4);
      expect(ddAimAngles.size).toBeGreaterThanOrEqual(5);
    });

    it('separates DD flanker and HEAL rearguard into distinct formation lanes around a moving buddy', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        rng: createDeterministicRng(5150),
      });

      const humanTank = world.addPlayer({
        id: 'h_tank',
        name: 'Bulwark',
        role: 'TANK',
        isBot: false,
        x: 1200,
        y: 0,
      });

      const dd = world.addPlayer({
        id: 'b_dd',
        name: 'Talon',
        role: 'DD',
        isBot: true,
        x: 1180,
        y: 120,
      });

      const heal = world.addPlayer({
        id: 'b_heal',
        name: 'Seraph',
        role: 'HEAL',
        isBot: true,
        x: 1100,
        y: -80,
      });

      let seq = 1;
      for (let t = 0; t < 100; t++) {
        world.queuePlayerInput(humanTank.id, {
          seq: seq++,
          moveX: 1,
          moveY: 0,
          aimX: 1,
          aimY: 0,
          ability1: false,
          ability2: false,
        });
        world.step(TICK_DT);
      }

      // Both bots keep up with the moving buddy
      expect(Math.hypot(dd.x - humanTank.x, dd.y - humanTank.y)).toBeLessThan(340);
      expect(Math.hypot(heal.x - humanTank.x, heal.y - humanTank.y)).toBeLessThan(340);

      // Bots maintain distinct formation positions instead of trailing identically
      expect(Math.hypot(dd.x - heal.x, dd.y - heal.y)).toBeGreaterThan(80);
      // DD scouts further forward/flank than rear-pocket HEAL
      expect(dd.x).toBeGreaterThan(heal.x);
    });

    it('gives same-role bots distinct personalities and divergent idle trajectories', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        rng: createDeterministicRng(9001),
      });

      const human1 = world.addPlayer({
        id: 'h_1',
        name: 'Anchor1',
        role: 'TANK',
        isBot: false,
        x: 1700,
        y: 800,
      });
      const human2 = world.addPlayer({
        id: 'h_2',
        name: 'Anchor2',
        role: 'TANK',
        isBot: false,
        x: -1700,
        y: -800,
      });

      const dd1 = world.addPlayer({
        id: 'dd_1',
        name: 'Nyx',
        role: 'DD',
        isBot: true,
        x: 1850,
        y: 800,
      });
      const dd2 = world.addPlayer({
        id: 'dd_2',
        name: 'Riven',
        role: 'DD',
        isBot: true,
        x: -1550,
        y: -800,
      });

      // Step once to initialize agents
      world.step(TICK_DT);
      const a1 = world.botSystemState.agents.get(dd1.id)!;
      const a2 = world.botSystemState.agents.get(dd2.id)!;
      expect(a1.personality).toBeDefined();
      expect(a2.personality).toBeDefined();

      // Compare relative offsets around their respective stationary buddies over 8 seconds
      let maxRelativeDiff = 0;
      for (let t = 0; t < 200; t++) {
        world.step(TICK_DT);
        const rel1x = dd1.x - human1.x;
        const rel1y = dd1.y - human1.y;
        const rel2x = dd2.x - human2.x;
        const rel2y = dd2.y - human2.y;
        maxRelativeDiff = Math.max(
          maxRelativeDiff,
          Math.hypot(rel1x - rel2x, rel1y - rel2y)
        );
      }

      expect(maxRelativeDiff).toBeGreaterThan(80);
    });

    it('scans naturally when enemies are outside engageRadius instead of locking aim off-screen', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        rng: createDeterministicRng(321),
      });

      world.addPlayer({
        id: 'h_scan',
        name: 'Scout',
        role: 'HEAL',
        isBot: false,
        x: 1800,
        y: 0,
      });

      const bot = world.addPlayer({
        id: 'b_scan',
        name: 'Bastion',
        role: 'TANK',
        isBot: true,
        x: 1940,
        y: 0,
      });

      // Enemy inside AOI (1600) but well outside engageRadius (780)
      world.spawnEnemy('BRUISER', { x: 650, y: 0 });

      const aimSectors = new Set<number>();
      for (let t = 0; t < 120; t++) {
        world.step(TICK_DT);
        aimSectors.add(Math.round(Math.atan2(bot.aimY, bot.aimX) * 3));
      }

      expect(aimSectors.size).toBeGreaterThanOrEqual(3);
    });

    it('varies unbound ROAM trajectories and speed profiles across bots', () => {
      const worldA = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        rng: createDeterministicRng(4242),
      });
      const worldB = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        rng: createDeterministicRng(8484),
      });

      const ddA = worldA.addPlayer({
        id: 'roam_dd_a',
        name: 'Zephyr',
        role: 'DD',
        isBot: true,
        x: 2000,
        y: 0,
      });
      const ddB = worldB.addPlayer({
        id: 'roam_dd_b',
        name: 'Talon',
        role: 'DD',
        isBot: true,
        x: 2000,
        y: 0,
      });

      let distA = 0;
      let distB = 0;
      let prevA = { x: ddA.x, y: ddA.y };
      let prevB = { x: ddB.x, y: ddB.y };
      let minCraterDist = Infinity;

      for (let t = 0; t < 150; t++) {
        worldA.step(TICK_DT);
        worldB.step(TICK_DT);
        distA += Math.hypot(ddA.x - prevA.x, ddA.y - prevA.y);
        distB += Math.hypot(ddB.x - prevB.x, ddB.y - prevB.y);
        prevA = { x: ddA.x, y: ddA.y };
        prevB = { x: ddB.x, y: ddB.y };
        minCraterDist = Math.min(
          minCraterDist,
          Math.hypot(ddA.x, ddA.y),
          Math.hypot(ddB.x, ddB.y)
        );
      }

      expect(distA).toBeGreaterThan(500);
      expect(distB).toBeGreaterThan(500);
      expect(Math.hypot(ddA.x - ddB.x, ddA.y - ddB.y)).toBeGreaterThan(150);
      expect(minCraterDist).toBeGreaterThan(680);
    });
  });

  describe('6. AFK Abandonment & Anti-Idle-XP-Farming', () => {
    it('unbinds bots from an AFK human, moves them outside xpShareRadius, and excludes AFK players from shared XP', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        rng: createDeterministicRng(2027),
      });

      const human = world.addPlayer({
        id: 'h_afk',
        name: 'IdleFarmer',
        role: 'DD',
        isBot: false,
        x: 2200,
        y: 0,
      });
      const tank = world.addPlayer({
        id: 'b_tank_afk',
        name: 'Aegis',
        role: 'TANK',
        isBot: true,
        x: 2340,
        y: 40,
      });
      const heal = world.addPlayer({
        id: 'b_heal_afk',
        name: 'Lyra',
        role: 'HEAL',
        isBot: true,
        x: 2100,
        y: -80,
      });

      // Step 10s (< afkTimeoutSec): bots remain bound to the human
      for (let t = 0; t < 250; t++) {
        world.step(TICK_DT);
      }
      expect(isPlayerAfk(human, world.time)).toBe(false);
      expect(world.botSystemState.links.get(tank.id)?.buddyId).toBe(human.id);
      expect(world.botSystemState.links.get(heal.id)?.buddyId).toBe(human.id);

      // Step past afkTimeoutSec (12 more seconds -> 22s total) while client sends unchanged zero-inputs
      let seq = 1;
      for (let t = 0; t < 300; t++) {
        world.queuePlayerInput(human.id, {
          seq: seq++,
          moveX: 0,
          moveY: 0,
          aimX: 1,
          aimY: 0,
          ability1: false,
          ability2: false,
        });
        world.step(TICK_DT);
      }
      expect(isPlayerAfk(human, world.time)).toBe(true);
      expect(world.botSystemState.links.get(tank.id)?.buddyId).toBeNull();
      expect(world.botSystemState.links.get(heal.id)?.buddyId).toBeNull();

      // Even if an orb is collected by a bot within xpShareRadius while human is AFK, AFK human receives 0 XP
      const xpBefore = human.xp;
      world.spawnXpOrb({ x: tank.x, y: tank.y, value: 100 });
      world.step(TICK_DT);
      expect(human.xp).toBe(xpBefore);

      // Continue stepping 10 more seconds: bots physically leave beyond xpShareRadius
      for (let t = 0; t < 250; t++) {
        world.step(TICK_DT);
      }
      expect(Math.hypot(tank.x - human.x, tank.y - human.y)).toBeGreaterThan(
        XP_CONFIG.xpShareRadius
      );
      expect(Math.hypot(heal.x - human.x, heal.y - human.y)).toBeGreaterThan(
        XP_CONFIG.xpShareRadius
      );

      // When the human returns with active input, bots re-bind to them
      world.queuePlayerInput(human.id, {
        seq: seq++,
        moveX: 1,
        moveY: 0,
        aimX: 1,
        aimY: 0,
        ability1: false,
        ability2: false,
      });
      world.step(TICK_DT);
      expect(isPlayerAfk(human, world.time)).toBe(false);
      // Bots react on the following tick after human input is dequeued
      world.step(TICK_DT);
      expect(world.botSystemState.links.get(tank.id)?.buddyId).toBe(human.id);
      expect(world.botSystemState.links.get(heal.id)?.buddyId).toBe(human.id);
    });

    it('does not treat AFK humans as heal targets or spawn targets', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 3,
        rng: createDeterministicRng(888),
      });

      const human = world.addPlayer({
        id: 'h_injured_afk',
        name: 'InjuredIdle',
        role: 'DD',
        isBot: false,
        x: 2000,
        y: 0,
      });
      human.hp = Math.floor(human.maxHp * 0.4);
      human.lastActiveAt = -BOT_CONFIG.afkTimeoutSec - 5;

      // Step 5s -> auto-filled bots should not bind to the AFK human and should leave the area
      for (let t = 0; t < 125; t++) {
        world.step(TICK_DT);
      }

      for (const p of world.players.values()) {
        if (!p.isBot) continue;
        expect(world.botSystemState.links.get(p.id)?.buddyId).toBeNull();
      }
      // AFK human should not be healed by any passing HEAL bot
      expect(human.hp).toBe(Math.floor(human.maxHp * 0.4));
    });
  });
});
