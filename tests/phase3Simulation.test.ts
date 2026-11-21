import { describe, expect, it, vi } from 'vitest';
import {
  spawnShieldPylons,
  syncBossShieldState,
} from '../src/server/boss/attacks/coreShieldPylons.js';
import { heavyCrushAttack } from '../src/server/boss/attacks/heavyCrush.js';
import { voidPulseAttack } from '../src/server/boss/attacks/voidPulse.js';
import { triggerBossDefeated } from '../src/server/boss/rewards.js';
import { resetArenaForNextRun } from '../src/server/boss/runState.js';
import { spawnWorldBoss } from '../src/server/boss/spawn.js';
import type { BotBrainDecision } from '../src/server/bots/brain.js';
import { buildBotPerception } from '../src/server/bots/perception.js';
import { executeDdBehavior } from '../src/server/bots/roles/ddBehavior.js';
import { executeHealBehavior } from '../src/server/bots/roles/healBehavior.js';
import { executeTankBehavior } from '../src/server/bots/roles/tankBehavior.js';
import { GameWorld } from '../src/server/gameWorld.js';
import { triggerMicroEvent } from '../src/server/microEvents/index.js';
import { RoomManager } from '../src/server/roomManager.js';
import { updateAbilitySystem } from '../src/server/systems/abilitySystem.js';
import { applyDamage } from '../src/server/systems/combat.js';
import {
  addEffect,
  getEffectModifiers,
  tickEntityEffects,
} from '../src/server/systems/effectSystem.js';
import {
  getPlayerStats,
  invalidatePlayerStats,
} from '../src/server/systems/statPipeline.js';
import { addThreat, decayThreat } from '../src/server/systems/threatSystem.js';
import {
  MAX_INPUTS_PER_SECOND,
  THREAT_CONFIG,
  TICK_DT,
} from '../src/shared/config.js';
import type { SnapshotMessage } from '../src/shared/protocol.js';

describe('Phase 3: Server Simulation Bugs, Stat Pipeline & System Boundaries', () => {
  describe('1. EffectSystem & StatPipeline Cache Invalidation', () => {
    it('immediately reflects new and expired OVERCHARGE, HASTE, and CDR in getPlayerStats even after getEffectModifiers clears effectsDirty', () => {
      const world = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
      const dd = world.addPlayer({ name: 'Nova', role: 'DD', x: 0, y: 0 });

      const baseStats = getPlayerStats(dd);
      expect(baseStats.attackSpeedMul).toBeCloseTo(1.0);
      expect(baseStats.cooldownMul).toBeCloseTo(1.0);

      // Apply OVERCHARGE, HASTE, CDR
      addEffect(dd, {
        type: 'OVERCHARGE',
        sourceId: 'heal_1',
        magnitude: 0.35,
        stacks: 1,
        expiresAt: 5,
        stackRule: 'REFRESH',
      });
      addEffect(dd, {
        type: 'HASTE',
        sourceId: 'shrine',
        magnitude: 0.2,
        stacks: 1,
        expiresAt: 5,
        stackRule: 'REFRESH',
      });
      addEffect(dd, {
        type: 'CDR',
        sourceId: 'shrine',
        magnitude: 0.3,
        stacks: 1,
        expiresAt: 5,
        stackRule: 'REFRESH',
      });

      // Simulate abilitySystem / combat / snapshotBuilder calling getEffectModifiers FIRST
      const mods = getEffectModifiers(dd);
      expect(dd.effectsDirty).toBe(false);
      expect(mods.attackSpeedMul).toBeCloseTo(1.35 * 1.2);
      expect(mods.cooldownMul).toBeCloseTo(0.7);

      // getPlayerStats MUST still detect the change via effectsVersion
      const buffedStats = getPlayerStats(dd);
      expect(buffedStats.attackSpeedMul).toBeCloseTo(1.35 * 1.2);
      expect(buffedStats.cooldownMul).toBeCloseTo(0.7);

      // Expire all effects, call getEffectModifiers first, then getPlayerStats
      tickEntityEffects(dd, 6);
      const expiredMods = getEffectModifiers(dd);
      expect(dd.effectsDirty).toBe(false);
      expect(expiredMods.attackSpeedMul).toBeCloseTo(1.0);
      expect(expiredMods.cooldownMul).toBeCloseTo(1.0);

      const revertedStats = getPlayerStats(dd);
      expect(revertedStats.attackSpeedMul).toBeCloseTo(1.0);
      expect(revertedStats.cooldownMul).toBeCloseTo(1.0);
    });

    it('avoids unnecessary StatBlock cache invalidation on HP changes unless an HP-dependent perk (tank_bloodlust) is active', () => {
      const world = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
      const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 0, y: 0 });
      const tank = world.addPlayer({ name: 'Tank', role: 'TANK', x: 50, y: 0 });

      const ddStatsBefore = getPlayerStats(dd);
      dd.hp = Math.round(dd.maxHp * 0.4);
      const ddStatsAfter = getPlayerStats(dd);
      // Same cached reference because DD has no HP-dependent perk
      expect(ddStatsAfter).toBe(ddStatsBefore);

      // Tank with tank_bloodlust MUST recalculate when HP changes
      tank.activePerks['tank_bloodlust'] = 1;
      invalidatePlayerStats(tank);
      const fullHpTankStats = getPlayerStats(tank);
      tank.hp = Math.round(tank.maxHp * 0.25);
      const lowHpTankStats = getPlayerStats(tank);

      expect(lowHpTankStats).not.toBe(fullHpTankStats);
      expect(lowHpTankStats.damageMul).toBeGreaterThan(fullHpTankStats.damageMul);
      expect(lowHpTankStats.attackSpeedMul).toBeGreaterThan(
        fullHpTankStats.attackSpeedMul
      );
    });
  });

  describe('2. SnapshotBuilder Quiet-Tick Event Deduplication', () => {
    it('does not re-broadcast previous tick events on a subsequent quiet tick', () => {
      const receivedByTick: SnapshotMessage[] = [];
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        microEventsEnabled: false,
        onSnapshot: (_playerId, snap) => {
          receivedByTick.push(snap);
        },
      });
      const dd = world.addPlayer({
        id: 'dd_quiet',
        name: 'QuietTester',
        role: 'DD',
        x: 1000,
        y: 0,
      });

      // Tick 1: cast Ability 1 -> emits ability_cast & projectile_spawn
      world.queuePlayerInput(dd.id, {
        seq: 1,
        moveX: 0,
        moveY: 0,
        aimX: 1,
        aimY: 0,
        ability1: true,
        ability2: false,
      });
      world.step(TICK_DT);

      expect(receivedByTick).toHaveLength(1);
      expect(receivedByTick[0].events.length).toBeGreaterThan(0);

      // Tick 2: quiet tick with no actions/events -> MUST emit 0 events
      world.queuePlayerInput(dd.id, {
        seq: 2,
        moveX: 0,
        moveY: 0,
        aimX: 1,
        aimY: 0,
        ability1: false,
        ability2: false,
      });
      world.step(TICK_DT);

      expect(receivedByTick).toHaveLength(2);
      expect(receivedByTick[1].events).toEqual([]);
    });
  });

  describe('3. Boss Reward Idempotency & CombatHook Phase Guard', () => {
    it('fires onRewardPlayersBatch strictly once per boss kill even when an explicit callback is passed repeatedly', () => {
      const rewardCb = vi.fn();
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        onRewardPlayersBatch: rewardCb,
      });
      const dd = world.addPlayer({ name: 'Slayer', role: 'DD', x: 50, y: 0 });
      spawnWorldBoss(world);
      dd.bossContribution = 5000;

      // Call multiple times with explicit callback (previously bypassed guard!)
      triggerBossDefeated(world, rewardCb);
      triggerBossDefeated(world, rewardCb);
      triggerBossDefeated(world, vi.fn());

      expect(rewardCb).toHaveBeenCalledTimes(1);
      expect(dd.crowns).toBe(1);
    });

    it('does not trigger boss rewards when a boss-tier enemy dies outside BOSS_FIGHT phase', () => {
      const rewardCb = vi.fn();
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        onRewardPlayersBatch: rewardCb,
      });
      const dd = world.addPlayer({ name: 'Slayer', role: 'DD', x: 50, y: 0 });
      const boss = spawnWorldBoss(world);
      dd.bossContribution = 5000;

      // Force phase away from BOSS_FIGHT (e.g. already transitioned to VICTORY_COLLAPSE)
      world.bossState.runPhase = 'DEFEAT_COLLAPSE';

      applyDamage(world, {
        sourceId: dd.id,
        targetId: boss.id,
        amount: boss.maxHp * 2,
      });

      expect(rewardCb).not.toHaveBeenCalled();
      expect(world.bossState.runPhase).toBe('DEFEAT_COLLAPSE');
    });
  });

  describe('4. State-Leak Cleanup (removePlayer, decayThreat, RoomManager, Arena Reset, Input Queue)', () => {
    it('cleans up threat, spatial hash, owned projectiles/zones, microEvent participants, and qualified humans on removePlayer', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        microEventsEnabled: true,
      });
      const p1 = world.addPlayer({ id: 'p_leaver', name: 'Leaver', role: 'DD', x: 1400, y: 0 });
      const healer = world.addPlayer({ id: 'p_heal', name: 'Healer', role: 'HEAL', x: 1420, y: 0 });
      healer.tetherTargetId = p1.id;

      const enemy = world.spawnEnemy('BRUISER', { x: 1450, y: 0 });
      addThreat(enemy, p1.id, 150, world.time);
      enemy.targetPlayerId = p1.id;
      enemy.proximityEnteredAt.set(p1.id, world.time);

      const proj = world.spawnProjectile({
        ownerId: p1.id,
        role: 'DD',
        kind: 'DD_PLASMA',
        x: 1410,
        y: 0,
        vx: 400,
        vy: 0,
        radius: 6,
        ttl: 2,
        isBallistic: true,
        damage: 20,
        heal: 0,
        selfHeal: 0,
        markMagnitude: 0,
        markDuration: 0,
      });
      const zone = world.spawnZone({
        ownerId: p1.id,
        kind: 'DD_SHADOW_MINE',
        x: 1400,
        y: 0,
        radius: 80,
        duration: 2,
        damage: 30,
        triggered: false,
      });

      const activeEvent = triggerMicroEvent(world, 'OVERCHARGE_SHRINE', { x: 1400, y: 0 });
      activeEvent.participantIds.add(p1.id);
      world.bossState.lastQualifiedHumans = [p1, healer];

      world.events = [];
      world.removePlayer(p1.id);

      expect(world.players.has(p1.id)).toBe(false);
      expect(enemy.threatTable.has(p1.id)).toBe(false);
      expect(enemy.lastThreatAt.has(p1.id)).toBe(false);
      expect(enemy.proximityEnteredAt.has(p1.id)).toBe(false);
      expect(enemy.targetPlayerId).toBeNull();
      expect(world.projectiles.has(proj.id)).toBe(false);
      expect(
        world.events.some(
          (e) => e.type === 'projectile_destroy' && e.id === proj.id
        )
      ).toBe(true);
      expect(world.zones.has(zone.id)).toBe(false);
      expect(activeEvent.participantIds.has(p1.id)).toBe(false);
      expect(world.bossState.lastQualifiedHumans.map((p) => p.id)).toEqual([
        healer.id,
      ]);
      expect(healer.tetherTargetId).toBeUndefined();
      expect(
        world.playerSpatialHash
          .queryRadius(1400, 0, 200)
          .some((p) => p.id === p1.id)
      ).toBe(false);
    });

    it('purges enemy.lastThreatAt entries in decayThreat when threat decays or player is dead/removed', () => {
      const world = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
      const deadPlayer = world.addPlayer({ name: 'Dead', role: 'DD', x: 100, y: 0 });
      const farPlayer = world.addPlayer({
        name: 'Far',
        role: 'DD',
        x: THREAT_CONFIG.decayDistance + 500,
        y: 0,
      });
      const enemy = world.spawnEnemy('GOLIATH', { x: 0, y: 0 });

      addThreat(enemy, deadPlayer.id, 100, 1.0);
      addThreat(enemy, farPlayer.id, THREAT_CONFIG.minThreatThreshold * 1.01, 1.0);
      expect(enemy.lastThreatAt.has(deadPlayer.id)).toBe(true);
      expect(enemy.lastThreatAt.has(farPlayer.id)).toBe(true);

      deadPlayer.dead = true;
      decayThreat(enemy, world.players, 1.0);

      expect(enemy.threatTable.has(deadPlayer.id)).toBe(false);
      expect(enemy.lastThreatAt.has(deadPlayer.id)).toBe(false);
      expect(enemy.threatTable.has(farPlayer.id)).toBe(false);
      expect(enemy.lastThreatAt.has(farPlayer.id)).toBe(false);
    });

    it('pauses stepping for empty rooms (0 humans) in RoomManager.startLoop() and resumes on join', async () => {
      const manager = new RoomManager();
      const { room, player } = manager.joinPlayer({ name: 'Solo', role: 'DD' });
      manager.removePlayer(room.roomId, player.id);
      expect(room.getHumanPlayerCount()).toBe(0);

      const tickBefore = room.tick;
      manager.startLoop();
      await new Promise((r) => setTimeout(r, 100));
      expect(room.tick).toBe(tickBefore);

      // Once a human joins, the room starts stepping again
      manager.joinPlayer({ name: 'Returner', role: 'TANK' });
      await new Promise((r) => setTimeout(r, 100));
      manager.stopLoop();
      expect(room.tick).toBeGreaterThan(tickBefore);
    });

    it('emits projectile_destroy events for ballistic projectiles during arena reset', () => {
      const world = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
      const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 0, y: 0 });
      const proj = world.spawnProjectile({
        ownerId: dd.id,
        role: 'DD',
        kind: 'DD_PLASMA',
        x: 30,
        y: 0,
        vx: 400,
        vy: 0,
        radius: 6,
        ttl: 2,
        isBallistic: true,
        damage: 25,
        heal: 0,
        selfHeal: 0,
        markMagnitude: 0,
        markDuration: 0,
      });

      world.events = [];
      resetArenaForNextRun(world, { preserveProgression: false });

      expect(world.projectiles.size).toBe(0);
      expect(
        world.events.some(
          (ev) => ev.type === 'projectile_destroy' && ev.id === proj.id
        )
      ).toBe(true);
    });

    it('rejects queuePlayerInput when inputQueue is full without counting the dropped input', () => {
      const world = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
      const p = world.addPlayer({ name: 'Flooder', role: 'DD', x: 0, y: 0 });

      // Pre-fill queue to capacity while resetting window counter
      for (let i = 1; i <= MAX_INPUTS_PER_SECOND; i++) {
        expect(
          world.queuePlayerInput(p.id, {
            seq: i,
            moveX: 1,
            moveY: 0,
            aimX: 1,
            aimY: 0,
            ability1: false,
            ability2: false,
          })
        ).toBe(true);
      }

      // Advance window so rate limit resets, but queue is still full
      world.time += 1.5;
      const accepted = world.queuePlayerInput(p.id, {
        seq: MAX_INPUTS_PER_SECOND + 1,
        moveX: 1,
        moveY: 0,
        aimX: 1,
        aimY: 0,
        ability1: false,
        ability2: false,
      });
      expect(accepted).toBe(false);
      expect(p.inputsInWindow).toBe(0);
      expect(p.inputQueue.length).toBe(MAX_INPUTS_PER_SECOND);
    });
  });

  describe('5. Bots Never Attack Dead Enemies Between Decision Ticks', () => {
    it('ignores dead decision.targetEnemy in DD, Tank, and Heal role behaviors', () => {
      const world = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
      const ddBot = world.addPlayer({ name: 'BotDD', role: 'DD', isBot: true, x: 0, y: 0 });
      const tankBot = world.addPlayer({ name: 'BotTank', role: 'TANK', isBot: true, x: 10, y: 0 });
      const healBot = world.addPlayer({ name: 'BotHeal', role: 'HEAL', isBot: true, x: 20, y: 0 });

      const corpse = world.spawnEnemy('BRUISER', { x: 80, y: 0 });
      corpse.dead = true;
      corpse.hp = 0;
      world.rebuildSpatialHashes();

      const staleDecision: BotBrainDecision = {
        state: 'ENGAGE',
        targetEnemy: corpse,
        targetAlly: null,
        scores: {
          ROAM: 20,
          FOLLOW_BUDDY: 0,
          ENGAGE: 70,
          KITE: 0,
          DODGE: 0,
          SUPPORT_ALLY: 0,
          COLLECT_ORBS: 0,
          RETREAT: 0,
        },
      };

      const ddAction = executeDdBehavior(
        buildBotPerception(world, ddBot),
        staleDecision,
        null
      );
      const tankAction = executeTankBehavior(
        buildBotPerception(world, tankBot),
        staleDecision,
        null
      );
      const healAction = executeHealBehavior(
        buildBotPerception(world, healBot),
        staleDecision,
        null
      );

      expect(ddAction.ability1).toBe(false);
      expect(tankAction.ability1).toBe(false);
      expect(healAction.ability1).toBe(false);
    });
  });

  describe('6. Boss Attacks Respect world.bossConfig & Monotonic Boss IDs', () => {
    it('uses world.bossConfig overrides for Heavy Crush, Void Pulse, and Shield Pylons', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        bossConfig: {
          heavyCrushDamage: 77,
          heavyCrushRadius: 123,
          heavyCrushTelegraphSec: 2.5,
          voidPulseDamage: 42,
          voidPulseRadius: 210,
          voidPulseTelegraphSec: 3.1,
          pylonCount: 4,
          pylonHp: 333,
          pylonSpawnRadius: 275,
          coreShieldDamageTakenMul: 0.1,
          perParticipantScale: 0,
        },
      });
      const tank = world.addPlayer({ name: 'Tank', role: 'TANK', x: 80, y: 0 });
      tank.maxHp = 1000;
      tank.hp = 1000;
      world.rebuildSpatialHashes();

      const boss = spawnWorldBoss(world);
      boss.threatTable.set(tank.id, 500);

      // Heavy Crush telegraph + execute
      heavyCrushAttack.telegraph(world, boss);
      const hcZone = Array.from(world.zones.values()).find(
        (z) => z.variant === 'BOSS_HEAVY_CRUSH'
      )!;
      expect(hcZone.radius).toBe(123);
      expect(hcZone.duration).toBe(2.5);

      heavyCrushAttack.execute(world, boss);
      expect(tank.hp).toBe(1000 - 77);

      // Void Pulse telegraph + execute
      voidPulseAttack.telegraph(world, boss);
      const vpZone = Array.from(world.zones.values()).find(
        (z) => z.variant === 'BOSS_VOID_PULSE'
      )!;
      expect(vpZone.radius).toBe(210);
      expect(vpZone.duration).toBe(3.1);

      voidPulseAttack.execute(world, boss);
      expect(tank.hp).toBe(1000 - 77 - 42);

      // Shield Pylons
      const pylons = spawnShieldPylons(world, boss);
      expect(pylons).toHaveLength(4);
      expect(pylons[0].maxHp).toBe(333);
      expect(Math.hypot(pylons[0].x, pylons[0].y)).toBeCloseTo(275, 1);
      syncBossShieldState(world);
      expect(boss.innateDamageTakenMul).toBe(0.1);
    });

    it('allocates unique monotonic boss IDs via nextEntitySeq even on the same tick', () => {
      const world = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
      const b1 = spawnWorldBoss(world);
      const b2 = spawnWorldBoss(world);
      expect(b1.id).not.toBe(b2.id);
      expect(b1.id).toMatch(/^boss_\d+$/);
      expect(b2.id).toMatch(/^boss_\d+$/);
    });
  });

  describe('7. SWARM_FRENZY Kill Scoping & Tank Pull SpatialHash Freshness', () => {
    it('does not count unrelated distant kills during SWARM_FRENZY', () => {
      const world = new GameWorld({
        targetSwarmerCount: 0,
        minArenaPopulation: 0,
        microEventsEnabled: true,
      });
      const dd = world.addPlayer({ name: 'FarDD', role: 'DD', x: -2000, y: 0 });
      const active = triggerMicroEvent(world, 'SWARM_FRENZY', { x: 1800, y: 0 });

      // Kill an unrelated enemy far away from the frenzy zone
      const distantEnemy = world.spawnEnemy('SWARMER', { x: -1950, y: 0 });
      applyDamage(world, {
        sourceId: dd.id,
        targetId: distantEnemy.id,
        amount: 9999,
      });

      expect(active.killsCount).toBe(0);
      expect(active.participantIds.has(dd.id)).toBe(false);

      // Kill an actual frenzy-spawned swarmer -> counts!
      const frenzyId = Array.from(active.spawnedEnemyIds)[0];
      applyDamage(world, {
        sourceId: dd.id,
        targetId: frenzyId,
        amount: 9999,
      });
      expect(active.killsCount).toBe(1);
      expect(active.participantIds.has(dd.id)).toBe(true);
    });

    it('updates enemySpatialHash immediately after Tank Ability 2 pulls enemies across cell boundaries', () => {
      const world = new GameWorld({ targetSwarmerCount: 0, minArenaPopulation: 0 });
      // Tank at x=80 (cell 0), enemy at x=250 (cell 1, past cell boundary 200)
      const tank = world.addPlayer({ name: 'Tank', role: 'TANK', x: 80, y: 0 });
      const enemy = world.spawnEnemy('BRUISER', { x: 250, y: 0 });
      world.rebuildSpatialHashes();

      tank.lastProcessedInput = {
        seq: 1,
        moveX: 0,
        moveY: 0,
        aimX: 1,
        aimY: 0,
        ability1: false,
        ability2: true,
      };
      updateAbilitySystem(world, TICK_DT);

      // Enemy was pulled from x=250 across the cell boundary (x=200) into cell 0
      expect(enemy.x).toBeLessThan(200);
      // Query confined strictly to cell 0 (maxX = 80 + 105 = 185 < 200) MUST find the pulled enemy
      const nearTank = world.enemySpatialHash.queryRadius(tank.x, tank.y, 105);
      expect(nearTank.some((e) => e.id === enemy.id)).toBe(true);
    });
  });
});
