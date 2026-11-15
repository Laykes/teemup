import { describe, expect, it } from 'vitest';
import { GameWorld } from '../src/server/gameWorld.js';
import { getEffectModifiers } from '../src/server/systems/effectSystem.js';

describe('Headless GameWorld Simulation (250 ticks)', () => {
  it('simulates 250 ticks with DD, TANK, HEAL interacting with Swarmers', () => {
    const world = new GameWorld({ targetSwarmerCount: 0 });

    const tank = world.addPlayer({
      id: 'tank_1',
      name: 'Tank',
      role: 'TANK',
      x: 2000,
      y: 0,
    });
    const heal = world.addPlayer({
      id: 'heal_1',
      name: 'Healer',
      role: 'HEAL',
      x: 2020,
      y: 0,
    });
    const dd = world.addPlayer({
      id: 'dd_1',
      name: 'DamageDealer',
      role: 'DD',
      x: 1980,
      y: 0,
    });

    const enemy1 = world.spawnEnemy('SWARMER', { x: 2060, y: 0 });
    tank.hp = 100;

    let sawEnemyDamaged = false;
    let sawEnemyDied = false;
    let sawTankShield = false;
    let sawEnemyTaunted = false;
    let sawTankHealed = false;

    for (let tick = 1; tick <= 250; tick++) {
      world.queuePlayerInput(tank.id, {
        seq: tick,
        moveX: 0,
        moveY: 0,
        aimX: 1,
        aimY: 0,
        ability1: true,
        ability2: true,
      });

      world.queuePlayerInput(dd.id, {
        seq: tick,
        moveX: 0,
        moveY: 0,
        aimX: 1,
        aimY: 0,
        ability1: true,
        ability2: true,
      });

      world.queuePlayerInput(heal.id, {
        seq: tick,
        moveX: 0,
        moveY: 0,
        aimX: -1,
        aimY: 0,
        ability1: true,
        ability2: true,
      });

      world.step(0.04);

      for (const ev of world.lastTickEvents) {
        if (ev.type === 'damage' && ev.targetId === enemy1.id) {
          sawEnemyDamaged = true;
        }
        if (ev.type === 'death' && ev.targetId === enemy1.id) {
          sawEnemyDied = true;
        }
        if (ev.type === 'heal' && ev.targetId === tank.id && ev.effectiveHeal > 0) {
          sawTankHealed = true;
        }
      }

      const tankMods = getEffectModifiers(tank);
      if (tankMods.shieldAmount > 0) {
        sawTankShield = true;
      }

      if (enemy1.targetPlayerId === tank.id) {
        sawEnemyTaunted = true;
      }
    }

    expect(sawEnemyDamaged).toBe(true);
    expect(sawEnemyDied).toBe(true);
    expect(sawTankShield).toBe(true);
    expect(sawEnemyTaunted).toBe(true);
    expect(sawTankHealed).toBe(true);
    expect(world.tick).toBe(250);
  });
});
