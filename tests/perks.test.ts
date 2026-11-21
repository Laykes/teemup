import { describe, expect, it } from 'vitest';
import {
  PERK_CONFIG,
  ROLE_CONFIGS,
  XP_CONFIG,
} from '../src/shared/config.js';
import {
  PERK_LIST,
  PERK_REGISTRY,
  getPerksForRole,
  rollPerkChoices,
} from '../src/shared/perks.js';
import { updateBotPerkDraft } from '../src/server/bots/perkDraft.js';
import type { ServerPlayer } from '../src/server/entities.js';
import { GameWorld } from '../src/server/gameWorld.js';
import {
  getTetherState,
  getTetherTargetId,
} from '../src/server/perks/heal/tether.js';
import { getThornsState } from '../src/server/perks/tank/thorns.js';
import { updateAbilitySystem } from '../src/server/systems/abilitySystem.js';
import {
  applyDamage,
  applyHeal,
} from '../src/server/systems/combat.js';
import {
  choosePerk,
  getPlayerStats,
  grantLevelUp,
  invalidatePlayerStats,
  removePerksAboveLevel,
  updatePassivePerks,
} from '../src/server/systems/perkSystem.js';
import { buildSnapshotForPlayer } from '../src/server/systems/snapshotBuilder.js';
import { grantXp } from '../src/server/systems/xpSystem.js';

describe('Phase 3: Shared Perk Registry & Server Perk Engine', () => {
  describe('1. Perk Registry & Selection', () => {
    it('contains exactly 20 distinct perks across DD, HEAL, TANK, GENERIC', () => {
      expect(PERK_LIST.length).toBe(20);
      const roles = new Set(PERK_LIST.map((p) => p.role));
      expect(roles).toEqual(new Set(['DD', 'HEAL', 'TANK', 'GENERIC']));

      const ddPerks = PERK_LIST.filter((p) => p.role === 'DD');
      const healPerks = PERK_LIST.filter((p) => p.role === 'HEAL');
      const tankPerks = PERK_LIST.filter((p) => p.role === 'TANK');
      const genPerks = PERK_LIST.filter((p) => p.role === 'GENERIC');

      expect(ddPerks.length).toBe(5);
      expect(healPerks.length).toBe(5);
      expect(tankPerks.length).toBe(5);
      expect(genPerks.length).toBe(5);
    });

    it('filters perks by role correctly via getPerksForRole', () => {
      const ddPool = getPerksForRole('DD');
      expect(ddPool.length).toBe(10); // 5 DD + 5 GENERIC
      expect(ddPool.every((p) => p.role === 'DD' || p.role === 'GENERIC')).toBe(true);

      const healPool = getPerksForRole('HEAL');
      expect(healPool.length).toBe(10);

      const tankPool = getPerksForRole('TANK');
      expect(tankPool.length).toBe(10);
    });

    it('rolls choices without replacement, respecting maxStacks', () => {
      const currentPerks: Record<string, number> = {
        dd_multishot: 3, // maxed
        gen_vitality: 5, // maxed
      };
      const choices = rollPerkChoices('DD', currentPerks, Math.random, 3);
      expect(choices.length).toBe(3);
      const ids = choices.map((c) => c.id);
      expect(new Set(ids).size).toBe(3);
      expect(ids.includes('dd_multishot')).toBe(false);
      expect(ids.includes('gen_vitality')).toBe(false);
    });

    it('weights role perks 3:1 over generic perks', () => {
      let roleCount = 0;
      let genCount = 0;
      const iterations = 1000;
      for (let i = 0; i < iterations; i++) {
        const choice = rollPerkChoices('TANK', {}, Math.random, 1)[0];
        if (choice.role === 'TANK') roleCount++;
        else if (choice.role === 'GENERIC') genCount++;
      }
      // With 5 role perks (weight 3 each = 15) and 5 generic perks (weight 1 each = 5),
      // ratio should be approximately 15:5 = 3.0 (75% role, 25% generic)
      const ratio = roleCount / (roleCount + genCount);
      expect(ratio).toBeGreaterThan(0.65);
      expect(ratio).toBeLessThan(0.85);
    });
  });

  describe('2. Perk Engine, StatBlock & Drafting', () => {
    it('calculates player stats and uses dirty-flag caching', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const player = world.addPlayer({ name: 'Tester', role: 'DD', x: 0, y: 0 });

      const stats1 = getPlayerStats(player);
      expect(stats1.maxHp).toBe(ROLE_CONFIGS.DD.hp);
      expect(stats1.speed).toBe(ROLE_CONFIGS.DD.speed);
      expect(player.statsDirty).toBe(false);

      // Same stats returned from cache
      const stats2 = getPlayerStats(player);
      expect(stats2).toBe(stats1);

      // Invalidate and re-query
      invalidatePlayerStats(player);
      expect(player.statsDirty).toBe(true);
      const stats3 = getPlayerStats(player);
      expect(player.statsDirty).toBe(false);
    });

    it('grants draft choices on level up and allows perk selection', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const player = world.addPlayer({ name: 'Tester', role: 'DD', x: 0, y: 0 });

      expect(player.pendingDrafts.length).toBe(0);
      grantLevelUp(player, 1);
      expect(player.pendingDrafts.length).toBe(1);
      expect(player.pendingDrafts[0].choices.length).toBe(3);

      const chosenId = player.pendingDrafts[0].choices[0];
      const success = choosePerk(player, chosenId);
      expect(success).toBe(true);
      expect(player.pendingDrafts.length).toBe(0);
      expect(player.activePerks[chosenId]).toBe(1);
      expect(player.perkHistory).toEqual([chosenId]);
    });

    it('removes maxed perks from all queued pendingDrafts and replaces them with valid options', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const player = world.addPlayer({ name: 'Tester', role: 'DD', x: 0, y: 0 });

      player.activePerks['dd_multishot'] = 2; // 1 stack away from max (3)
      player.pendingDrafts = [
        { choices: ['dd_multishot', 'dd_aoe_splash', 'dd_chain'], isEpic: false },
        { choices: ['dd_multishot', 'dd_dash_reset', 'dd_execute'], isEpic: false },
        { choices: ['dd_multishot', 'gen_vitality', 'gen_swift'], isEpic: false },
      ];

      const success = choosePerk(player, 'dd_multishot');
      expect(success).toBe(true);
      expect(player.activePerks['dd_multishot']).toBe(3);
      expect(player.pendingDrafts.length).toBe(2);

      for (const draft of player.pendingDrafts) {
        expect(draft.choices).not.toContain('dd_multishot');
        expect(draft.choices.length).toBe(3);
        expect(new Set(draft.choices).size).toBe(3);
      }
      expect(player.pendingDrafts[0].choices).toContain('dd_dash_reset');
      expect(player.pendingDrafts[0].choices).toContain('dd_execute');
      expect(player.pendingDrafts[1].choices).toContain('gen_vitality');
      expect(player.pendingDrafts[1].choices).toContain('gen_swift');
    });

    it('removes perks correctly when de-leveling', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const player = world.addPlayer({ name: 'Tester', role: 'DD', x: 0, y: 0 });

      grantLevelUp(player, 3);
      const p1 = player.pendingDrafts[0].choices[0];
      choosePerk(player, p1);
      const p2 = player.pendingDrafts[0].choices[0];
      choosePerk(player, p2);

      expect(player.perkHistory.length).toBe(2);
      expect(player.pendingDrafts.length).toBe(1);

      // De-level to level 1 (max allowed perks = 0)
      removePerksAboveLevel(player, 1);
      expect(player.perkHistory.length).toBe(0);
      expect(player.pendingDrafts.length).toBe(0);
      expect(Object.keys(player.activePerks).length).toBe(0);
    });
  });

  describe('3. DD Perks', () => {
    it('dd_aoe_splash damages nearby enemies on ability 1 without infinite proc loop', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 0, y: 0 });
      dd.activePerks['dd_aoe_splash'] = 1;

      const primary = world.spawnEnemy('BRUISER', { x: 50, y: 0 });
      const nearby = world.spawnEnemy('BRUISER', { x: 70, y: 0 });
      const far = world.spawnEnemy('BRUISER', { x: 300, y: 0 });
      world.rebuildSpatialHashes();

      const hpNearbyBefore = nearby.hp;
      const hpFarBefore = far.hp;

      applyDamage(world, {
        sourceId: dd.id,
        targetId: primary.id,
        amount: 30,
        kind: 'ABILITY_1',
      });

      expect(nearby.hp).toBeLessThan(hpNearbyBefore);
      expect(far.hp).toBe(hpFarBefore);

      // Verify perk_fx event was pushed
      const fx = world.events.find(
        (e) => e.type === 'perk_fx' && e.fxKind === 'AOE_SPLASH'
      );
      expect(fx).toBeDefined();
    });

    it('dd_multishot increases extraProjectiles and sets spread step', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 0, y: 0 });
      dd.activePerks['dd_multishot'] = 2;

      const stats = getPlayerStats(dd);
      expect(stats.extraProjectiles).toBe(
        PERK_CONFIG.ddMultishotExtraPerStack * 2
      );
      expect(stats.projectileSpreadRad).toBe(
        PERK_CONFIG.ddMultishotSpreadStepRad
      );
    });

    it('dd_chain jumps up to maxJumps unvisited enemies', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 0, y: 0 });
      dd.activePerks['dd_chain'] = 1; // base 2 jumps

      const e1 = world.spawnEnemy('BRUISER', { x: 40, y: 0 });
      const e2 = world.spawnEnemy('BRUISER', { x: 100, y: 0 });
      const e3 = world.spawnEnemy('BRUISER', { x: 160, y: 0 });
      const e4 = world.spawnEnemy('BRUISER', { x: 220, y: 0 });
      world.rebuildSpatialHashes();

      applyDamage(world, {
        sourceId: dd.id,
        targetId: e1.id,
        amount: 40,
        kind: 'ABILITY_1',
      });

      expect(e2.hp).toBeLessThan(e2.maxHp);
      expect(e3.hp).toBeLessThan(e3.maxHp);
      // Jump count = 2, so e4 should remain untouched
      expect(e4.hp).toBe(e4.maxHp);

      const chainFx = world.events.filter(
        (e) => e.type === 'perk_fx' && e.fxKind === 'CHAIN_LIGHTNING'
      );
      expect(chainFx.length).toBe(2);
    });

    it('dd_dash_reset reduces cd2Until on kill', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 0, y: 0 });
      dd.activePerks['dd_dash_reset'] = 2;
      dd.cd2Until = world.time + 3.0;

      const enemy = world.spawnEnemy('SWARMER', { x: 50, y: 0 });
      applyDamage(world, {
        sourceId: dd.id,
        targetId: enemy.id,
        amount: 200,
        kind: 'ABILITY_1',
      });

      expect(enemy.dead).toBe(true);
      expect(dd.cd2Until).toBe(
        world.time + 3.0 - PERK_CONFIG.ddDashResetCdReductionPerStack * 2
      );
    });

    it('dd_execute deals bonus damage to enemies at or below 50% HP', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 0, y: 0 });
      dd.activePerks['dd_execute'] = 1;

      const enemy = world.spawnEnemy('BRUISER', { x: 50, y: 0 });
      enemy.hp = enemy.maxHp * 0.4; // below 50%

      const initialHp = enemy.hp;
      applyDamage(world, {
        sourceId: dd.id,
        targetId: enemy.id,
        amount: 20,
        kind: 'ABILITY_1',
      });

      // Expected base damage 20 + execute bonus (20 * 0.4 = 8) = 28
      expect(enemy.hp).toBe(initialHp - 28);
    });
  });

  describe('4. HEAL Perks', () => {
    it('heal_hot_zone creates and ticks periodic heal zones', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const healer = world.addPlayer({ name: 'Healer', role: 'HEAL', x: 0, y: 0 });
      const ally = world.addPlayer({ name: 'Ally', role: 'TANK', x: 20, y: 0 });
      ally.hp = 100;
      healer.activePerks['heal_hot_zone'] = 1;
      world.rebuildSpatialHashes();

      applyHeal(world, {
        sourceId: healer.id,
        targetId: ally.id,
        amount: 20,
      });

      const hotZones = Array.from(world.zones.values()).filter(
        (z) => z.kind === 'HOT_ZONE'
      );
      expect(hotZones.length).toBe(1);

      // Advance world time to trigger zone tick
      world.time += PERK_CONFIG.healHotZoneTickIntervalSec + 0.05;
      const prevHp = ally.hp;
      updateAbilitySystem(world, 0.04);
      expect(ally.hp).toBeGreaterThan(prevHp);
    });

    it('heal_overheal_beam fires damage beam at nearest enemy on overheal', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const healer = world.addPlayer({ name: 'Healer', role: 'HEAL', x: 0, y: 0 });
      const ally = world.addPlayer({ name: 'Ally', role: 'TANK', x: 20, y: 0 });
      ally.hp = ally.maxHp; // full hp -> overheal
      healer.activePerks['heal_overheal_beam'] = 1;

      const enemy = world.spawnEnemy('BRUISER', { x: 100, y: 0 });
      world.rebuildSpatialHashes();

      applyHeal(world, {
        sourceId: healer.id,
        targetId: ally.id,
        amount: 30,
      });

      expect(enemy.hp).toBeLessThan(enemy.maxHp);
      const beamFx = world.events.find(
        (e) => e.type === 'perk_fx' && e.fxKind === 'OVERHEAL_BEAM'
      );
      expect(beamFx).toBeDefined();
    });

    it('heal_tether periodically heals nearest ally and shares healings', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const healer = world.addPlayer({ name: 'Healer', role: 'HEAL', x: 0, y: 0 });
      const ally = world.addPlayer({ name: 'Ally', role: 'TANK', x: 50, y: 0 });
      healer.hp = 50;
      ally.hp = 100;
      healer.activePerks['heal_tether'] = 1;
      world.rebuildSpatialHashes();

      // Tether passive tick
      world.time += PERK_CONFIG.healTetherTickIntervalSec + 0.05;
      updatePassivePerks(world, 0.04);
      expect(getTetherTargetId(healer)).toBe(ally.id);
      expect(healer.hp).toBeGreaterThan(50);
      expect(ally.hp).toBeGreaterThan(100);

      // Healing healer shares heal with tether ally
      const prevAllyHp = ally.hp;
      applyHeal(world, {
        sourceId: healer.id,
        targetId: healer.id,
        amount: 30,
      });
      expect(ally.hp).toBeGreaterThan(prevAllyHp);
    });

    it('heal_cdr_aura grants HASTE and CDR effects to healed player', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const healer = world.addPlayer({ name: 'Healer', role: 'HEAL', x: 0, y: 0 });
      const ally = world.addPlayer({ name: 'Ally', role: 'TANK', x: 50, y: 0 });
      healer.activePerks['heal_cdr_aura'] = 1;

      applyHeal(world, {
        sourceId: healer.id,
        targetId: ally.id,
        amount: 20,
      });

      expect(ally.effects.some((e) => e.type === 'HASTE')).toBe(true);
      expect(ally.effects.some((e) => e.type === 'CDR')).toBe(true);
    });

    it('heal_multibolt fires 2 homing projectiles that bounce to a second target', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const healer = world.addPlayer({ name: 'Healer', role: 'HEAL', x: 0, y: 0 });
      healer.activePerks['heal_multibolt'] = 1;
      healer.lastProcessedInput.ability1 = true;
      healer.lastProcessedInput.aimX = 1;
      healer.lastProcessedInput.aimY = 0;

      const e1 = world.spawnEnemy('BRUISER', { x: 150, y: 0 });
      const e2 = world.spawnEnemy('BRUISER', { x: 250, y: 0 });
      world.rebuildSpatialHashes();

      updateAbilitySystem(world, 0.04);

      const projs = Array.from(world.projectiles.values());
      expect(projs.length).toBe(2);
      expect(projs[0].homing).toBe(true);
      expect(projs[0].isBallistic).toBe(false);
      expect(projs[0].bouncesRemaining).toBe(1);

      // Move projectile onto e1 to trigger collision
      projs[0].x = e1.x;
      projs[0].y = e1.y;

      updateAbilitySystem(world, 0.04);
      expect(e1.hp).toBeLessThan(e1.maxHp);
      expect(projs[0].bouncesRemaining).toBe(0);
      expect(world.projectiles.has(projs[0].id)).toBe(true);
    });
  });

  describe('5. TANK Perks', () => {
    it('tank_bloodlust grants lifesteal and increases stats on low HP', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const tank = world.addPlayer({ name: 'Tank', role: 'TANK', x: 0, y: 0 });
      tank.activePerks['tank_bloodlust'] = 1;
      tank.hp = 100;

      const enemy = world.spawnEnemy('BRUISER', { x: 30, y: 0 });
      applyDamage(world, {
        sourceId: tank.id,
        targetId: enemy.id,
        amount: 50,
        kind: 'ABILITY_1',
      });

      expect(tank.hp).toBeGreaterThan(100);

      // Low HP stat scaling
      tank.hp = tank.maxHp * 0.2;
      invalidatePlayerStats(tank);
      const lowHpStats = getPlayerStats(tank);
      expect(lowHpStats.attackSpeedMul).toBeGreaterThan(1.0);
      expect(lowHpStats.damageMul).toBeGreaterThan(1.0);
    });

    it('tank_thorns stores damage and releases thorns nova periodically', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const tank = world.addPlayer({ name: 'Tank', role: 'TANK', x: 0, y: 0 });
      tank.activePerks['tank_thorns'] = 1;
      updatePassivePerks(world, 0.04);

      const attacker = world.spawnEnemy('BRUISER', { x: 30, y: 0 });
      world.rebuildSpatialHashes();

      applyDamage(world, {
        sourceId: attacker.id,
        targetId: tank.id,
        amount: 60,
        kind: 'ENEMY_MELEE',
      });

      expect(getThornsState(tank).storedDamage).toBeGreaterThan(0);

      world.time += PERK_CONFIG.tankThornsIntervalSec + 0.1;
      const enemyHpBefore = attacker.hp;
      updatePassivePerks(world, 0.04);

      expect(attacker.hp).toBeLessThan(enemyHpBefore);
      expect(getThornsState(tank).storedDamage).toBe(0);
      const thornsFx = world.events.find(
        (e) => e.type === 'perk_fx' && e.fxKind === 'THORNS_NOVA'
      );
      expect(thornsFx).toBeDefined();
    });

    it('tank_colossus increases maxHp, radius, and shield multiplier', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const tank = world.addPlayer({ name: 'Tank', role: 'TANK', x: 0, y: 0 });
      tank.activePerks['tank_colossus'] = 1;

      const stats = getPlayerStats(tank);
      expect(stats.maxHp).toBeGreaterThan(ROLE_CONFIGS.TANK.hp);
      expect(stats.radius).toBeGreaterThan(ROLE_CONFIGS.TANK.radius);
      expect(stats.shieldMul).toBeGreaterThan(1.0);
    });

    it('tank_gravity_taunt spawns GRAVITY_ZONE, enforces max 2 cap, and applies slow & damage', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const tank = world.addPlayer({ name: 'Tank', role: 'TANK', x: 0, y: 0 });
      tank.activePerks['tank_gravity_taunt'] = 1;

      const enemy = world.spawnEnemy('BRUISER', { x: 40, y: 0 });
      world.rebuildSpatialHashes();

      tank.lastProcessedInput.ability2 = true;
      updateAbilitySystem(world, 0.04);

      let gravZones = Array.from(world.zones.values()).filter(
        (z) => z.kind === 'GRAVITY_ZONE' && z.ownerId === tank.id
      );
      expect(gravZones.length).toBe(1);

      // Cast 2 more times to test max 2 cap
      tank.cd2Until = 0;
      updateAbilitySystem(world, 0.04);
      tank.cd2Until = 0;
      updateAbilitySystem(world, 0.04);

      gravZones = Array.from(world.zones.values()).filter(
        (z) => z.kind === 'GRAVITY_ZONE' && z.ownerId === tank.id
      );
      expect(gravZones.length).toBe(2);

      // Advance world time and tick zone
      tank.lastProcessedInput.ability2 = false;
      world.time += PERK_CONFIG.tankGravityZoneTickIntervalSec + 0.1;
      const hpBefore = enemy.hp;
      updateAbilitySystem(world, 0.04);

      expect(enemy.hp).toBeLessThan(hpBefore);
      expect(enemy.effects.some((eff) => eff.type === 'SLOW')).toBe(true);
    });

    it('tank_seismic deals damage, STUN, and SLOW in a forward cone on ability 1', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const tank = world.addPlayer({ name: 'Tank', role: 'TANK', x: 0, y: 0 });
      tank.activePerks['tank_seismic'] = 1;
      tank.lastProcessedInput.ability1 = true;
      tank.lastProcessedInput.aimX = 1;
      tank.lastProcessedInput.aimY = 0;

      const inCone = world.spawnEnemy('BRUISER', { x: 60, y: 0 });
      const behind = world.spawnEnemy('BRUISER', { x: -60, y: 0 });
      world.rebuildSpatialHashes();

      updateAbilitySystem(world, 0.04);

      expect(inCone.hp).toBeLessThan(inCone.maxHp);
      expect(behind.hp).toBe(behind.maxHp);

      expect(inCone.effects.some((eff) => eff.type === 'STUN')).toBe(true);
      expect(inCone.effects.some((eff) => eff.type === 'SLOW')).toBe(true);

      const seismicFx = world.events.find(
        (e) => e.type === 'perk_fx' && e.fxKind === 'SEISMIC_CLEAVE'
      );
      expect(seismicFx).toBeDefined();
    });
  });

  describe('6. GENERIC Perks', () => {
    it('scales stats properly for vitality, swift, power, haste', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const player = world.addPlayer({ name: 'Runner', role: 'DD', x: 0, y: 0 });

      player.activePerks['gen_vitality'] = 2;
      player.activePerks['gen_swift'] = 2;
      player.activePerks['gen_power'] = 2;
      player.activePerks['gen_haste'] = 2;

      const stats = getPlayerStats(player);
      expect(stats.maxHpMul).toBeCloseTo(1 + 0.1 * 2);
      expect(stats.moveSpeedMul).toBeCloseTo(1 + 0.06 * 2);
      expect(stats.damageMul).toBeCloseTo(1 + 0.08 * 2);
      expect(stats.attackSpeedMul).toBeCloseTo(1 + 0.07 * 2);
    });

    it('gen_magnet expands orb pickup & magnet radius in XP system', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const player = world.addPlayer({ name: 'Runner', role: 'DD', x: 0, y: 0 });
      player.activePerks['gen_magnet'] = 3;

      const stats = getPlayerStats(player);
      expect(stats.orbMagnetRadiusMul).toBeCloseTo(1 + 0.25 * 3);
      expect(stats.orbPickupRadiusMul).toBeCloseTo(1 + 0.25 * 3);
    });
  });

  describe('7. Bot Perks & Snapshot Serialization', () => {
    it('automatically picks perks for bots after delay', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const bot = world.addPlayer({ name: 'Bot1', role: 'TANK', isBot: true });

      grantLevelUp(bot, 1);
      expect(bot.pendingDrafts.length).toBe(1);

      // Initial update sets delay
      updateBotPerkDraft(bot, world.time, () => world.random());
      expect(bot.botChoosePerkAt).toBeGreaterThan(world.time);

      // Fast forward past delay
      world.time = bot.botChoosePerkAt + 0.1;
      updateBotPerkDraft(bot, world.time, () => world.random());

      expect(bot.pendingDrafts.length).toBe(0);
      expect(bot.perkHistory.length).toBe(1);
    });

    it('hides pending drafts from other players in snapshot serialization', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const p1 = world.addPlayer({ name: 'P1', role: 'DD', isBot: false, x: 0, y: 0 });
      const p2 = world.addPlayer({ name: 'P2', role: 'TANK', isBot: false, x: 50, y: 0 });
      world.rebuildSpatialHashes();

      grantLevelUp(p1, 1);
      grantLevelUp(p2, 1);

      const snap1 = buildSnapshotForPlayer(world, p1);
      expect(snap1.self.pendingDrafts.length).toBe(1);
      const p2InSnap1 = snap1.players.find((p) => p.id === p2.id);
      expect(p2InSnap1).toBeDefined();
      expect(p2InSnap1?.pendingDrafts.length).toBe(0);
      expect(p2InSnap1?.pendingDraftCount).toBe(0);
    });
  });

  describe('8. Proc-Begrenzung, Caps & HoT Merge', () => {
    it('prevents secondary proc recursion when dd_aoe_splash and dd_chain are both active', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 0, y: 0 });
      dd.activePerks['dd_aoe_splash'] = 1;
      dd.activePerks['dd_chain'] = 1;

      const primary = world.spawnEnemy('BRUISER', { x: 30, y: 0 });
      const secondary = world.spawnEnemy('BRUISER', { x: 50, y: 0 });
      const tertiary = world.spawnEnemy('BRUISER', { x: 90, y: 0 });
      world.rebuildSpatialHashes();

      // Clear any initial events
      world.events = [];

      // Hit primary with ABILITY_1
      applyDamage(world, {
        sourceId: dd.id,
        targetId: primary.id,
        amount: 30,
        kind: 'ABILITY_1',
      });

      // Chain lightning should jump from primary, but secondary taking splash damage (isProc: true, procDepth: 1)
      // must NOT trigger an additional chain jump from secondary to tertiary!
      const chainEvents = world.events.filter(
        (e) => e.type === 'perk_fx' && e.fxKind === 'CHAIN_LIGHTNING'
      );
      // At most 2 jumps from the primary attack, never cascading from the splash
      expect(chainEvents.length).toBeLessThanOrEqual(2);
    });

    it('prevents secondary tether recursion on shared healing', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const h1 = world.addPlayer({ name: 'H1', role: 'HEAL', x: 0, y: 0 });
      const ally = world.addPlayer({ name: 'Ally', role: 'TANK', x: 50, y: 0 });
      h1.activePerks['heal_tether'] = 1;
      getTetherState(h1).targetId = ally.id;
      world.rebuildSpatialHashes();

      world.events = [];
      applyHeal(world, {
        sourceId: h1.id,
        targetId: h1.id,
        amount: 40,
      });

      // The initial heal triggers 1 shared heal on ally (procDepth: 1).
      // The shared heal must NOT trigger another shared heal back onto h1.
      const healEvents = world.events.filter((e) => e.type === 'heal');
      expect(healEvents.length).toBe(2); // 1 direct heal + 1 shared tether heal
    });

    it('merges HoT zones within 80 units and caps active zones at 3', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const healer = world.addPlayer({ name: 'Healer', role: 'HEAL', x: 0, y: 0 });
      healer.activePerks['heal_hot_zone'] = 1;

      const p1 = world.addPlayer({ name: 'P1', role: 'TANK', x: 10, y: 0 });
      world.rebuildSpatialHashes();

      // 1. Healing at (10, 0)
      applyHeal(world, { sourceId: healer.id, targetId: p1.id, amount: 20 });
      let hotZones = Array.from(world.zones.values()).filter(
        (z) => z.kind === 'HOT_ZONE' && z.ownerId === healer.id
      );
      expect(hotZones.length).toBe(1);

      // Healing again nearby (< 80 units) refreshes without increasing count
      p1.x = 20;
      applyHeal(world, { sourceId: healer.id, targetId: p1.id, amount: 20 });
      hotZones = Array.from(world.zones.values()).filter(
        (z) => z.kind === 'HOT_ZONE' && z.ownerId === healer.id
      );
      expect(hotZones.length).toBe(1);

      // 2. Healing at distant spot 2
      p1.x = 200;
      applyHeal(world, { sourceId: healer.id, targetId: p1.id, amount: 20 });
      // 3. Healing at distant spot 3
      p1.x = 400;
      applyHeal(world, { sourceId: healer.id, targetId: p1.id, amount: 20 });
      // 4. Healing at distant spot 4
      p1.x = 600;
      applyHeal(world, { sourceId: healer.id, targetId: p1.id, amount: 20 });

      hotZones = Array.from(world.zones.values()).filter(
        (z) => z.kind === 'HOT_ZONE' && z.ownerId === healer.id
      );
      expect(hotZones.length).toBe(PERK_CONFIG.maxHotZonesPerPlayer); // capped at 3
    });

    it('enforces projectile cap of 60 per player', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 0, y: 0 });

      for (let i = 0; i < 75; i++) {
        world.spawnProjectile({
          ownerId: dd.id,
          role: 'DD',
          kind: 'DD_PLASMA',
          x: i,
          y: 0,
          vx: 100,
          vy: 0,
          radius: 6,
          ttl: 5.0,
          isBallistic: true,
          damage: 10,
          heal: 0,
          selfHeal: 0,
          markMagnitude: 0,
          markDuration: 0,
        });
      }

      const count = Array.from(world.projectiles.values()).filter(
        (p) => p.ownerId === dd.id
      ).length;
      expect(count).toBe(PERK_CONFIG.maxProjectilesPerPlayer);
    });

    it('enforces shadow mine cap of 2 per player', () => {
      const world = new GameWorld({ targetSwarmerCount: 0 });
      const dd = world.addPlayer({ name: 'DD', role: 'DD', x: 0, y: 0 });

      for (let i = 0; i < 5; i++) {
        world.spawnZone({
          ownerId: dd.id,
          kind: 'DD_SHADOW_MINE',
          x: i * 50,
          y: 0,
          radius: 100,
          duration: 3.0,
          damage: 50,
          triggered: false,
        });
      }

      const count = Array.from(world.zones.values()).filter(
        (z) => z.kind === 'DD_SHADOW_MINE' && z.ownerId === dd.id
      ).length;
      expect(count).toBe(PERK_CONFIG.maxMinesPerPlayer);
    });
  });

  describe('9. 60s Headless Stress Test (Acceptance Criterion #5)', () => {
    it('runs 60s (1500 ticks) headless simulation with 40 enemies and 3 max-perk players under 10ms/tick', () => {
      const world = new GameWorld({
        targetSwarmerCount: 22,
        spawnAllArchetypes: true,
      });

      expect(world.enemies.size).toBeGreaterThanOrEqual(40);

      const dd = world.addPlayer({ name: 'DD_Bot', role: 'DD', x: -60, y: 0 });
      dd.activePerks = {
        dd_multishot: 3,
        dd_chain: 3,
        dd_aoe_splash: 3,
        dd_dash_reset: 3,
        dd_execute: 3,
      };

      const heal = world.addPlayer({ name: 'Heal_Bot', role: 'HEAL', x: 0, y: 0 });
      heal.activePerks = {
        heal_hot_zone: 3,
        heal_tether: 3,
        heal_overheal_beam: 3,
        heal_cdr_aura: 3,
        heal_multibolt: 3,
      };

      const tank = world.addPlayer({ name: 'Tank_Bot', role: 'TANK', x: 60, y: 0 });
      tank.activePerks = {
        tank_bloodlust: 3,
        tank_thorns: 3,
        tank_gravity_taunt: 3,
        tank_colossus: 3,
        tank_seismic: 3,
      };

      const players = [dd, heal, tank];
      const totalTicks = 1500;
      const startTime = performance.now();

      for (let tick = 0; tick < totalTicks; tick++) {
        // Respawn any dead enemies to maintain 40+ active combatants
        for (const enemy of world.enemies.values()) {
          if (enemy.dead) {
            enemy.dead = false;
            enemy.hp = enemy.maxHp;
            enemy.x = (world.random() - 0.5) * 500;
            enemy.y = (world.random() - 0.5) * 500;
          }
        }

        // Keep players alive and firing abilities continuously
        for (let i = 0; i < players.length; i++) {
          const p = players[i];
          p.dead = false;
          p.hp = p.maxHp;
          p.inputQueue.push({
            seq: tick * 10 + i,
            moveX: 0,
            moveY: 0,
            aimX: 1,
            aimY: 0,
            ability1: true,
            ability2: true,
          });
        }

        world.step(0.04);

        // Assert entity caps every 50 ticks to keep test fast while strictly verifying limits
        if (tick % 50 === 0) {
          for (const p of players) {
            let pProjCount = 0;
            for (const proj of world.projectiles.values()) {
              if (proj.ownerId === p.id) pProjCount++;
            }
            expect(pProjCount).toBeLessThanOrEqual(PERK_CONFIG.maxProjectilesPerPlayer);

            let pHotZones = 0;
            let pGravZones = 0;
            let pMines = 0;
            for (const z of world.zones.values()) {
              if (z.ownerId === p.id) {
                if (z.kind === 'HOT_ZONE') pHotZones++;
                if (z.kind === 'GRAVITY_ZONE') pGravZones++;
                if (z.kind === 'DD_SHADOW_MINE') pMines++;
              }
            }
            expect(pHotZones).toBeLessThanOrEqual(PERK_CONFIG.maxHotZonesPerPlayer);
            expect(pGravZones).toBeLessThanOrEqual(PERK_CONFIG.maxGravityZonesPerPlayer);
            expect(pMines).toBeLessThanOrEqual(PERK_CONFIG.maxMinesPerPlayer);
          }
        }
      }

      const elapsedMs = performance.now() - startTime;
      const avgMsPerTick = elapsedMs / totalTicks;
      expect(avgMsPerTick).toBeLessThan(10);
    });
  });
});
