import { BOSS_CONFIG } from '../../../shared/config.js';
import type { ServerEnemy } from '../../entities.js';
import type { GameWorld } from '../../gameWorld.js';
import type { BossAttackHandler } from '../types.js';

export function syncBossShieldState(world: GameWorld): number {
  if (!world.bossState) return 0;

  for (const id of Array.from(world.bossState.pylonIds)) {
    const pylon = world.enemies.get(id);
    if (!pylon || pylon.dead || pylon.hp <= 0) {
      world.bossState.pylonIds.delete(id);
    }
  }

  let alivePylons = 0;
  for (const id of world.bossState.pylonIds) {
    const pylon = world.enemies.get(id);
    if (pylon && !pylon.dead && pylon.hp > 0) {
      alivePylons++;
    }
  }

  const boss = world.bossState.bossEntityId
    ? world.enemies.get(world.bossState.bossEntityId)
    : undefined;

  world.bossState.shieldActive = alivePylons > 0;

  if (boss) {
    const desiredMul =
      alivePylons > 0 ? BOSS_CONFIG.coreShieldDamageTakenMul : 1;
    if (boss.innateDamageTakenMul !== desiredMul) {
      boss.innateDamageTakenMul = desiredMul;
      boss.effectsDirty = true;
    }
  }

  return alivePylons;
}

export function spawnShieldPylons(
  world: GameWorld,
  boss: ServerEnemy,
  count: number = BOSS_CONFIG.pylonCount
): ServerEnemy[] {
  const spawned: ServerEnemy[] = [];

  for (let i = 0; i < count; i++) {
    const angle = (i * 2 * Math.PI) / count;
    const x = Math.cos(angle) * BOSS_CONFIG.pylonSpawnRadius;
    const y = Math.sin(angle) * BOSS_CONFIG.pylonSpawnRadius;

    const pylon = world.spawnEnemy('SHIELD_PYLON', { x, y });
    pylon.hp = BOSS_CONFIG.pylonHp;
    pylon.maxHp = BOSS_CONFIG.pylonHp;
    pylon.baseMaxHp = BOSS_CONFIG.pylonHp;

    world.bossState.pylonIds.add(pylon.id);
    spawned.push(pylon);
  }

  syncBossShieldState(world);
  return spawned;
}

export const coreShieldPylonsAttack: BossAttackHandler = {
  id: 'CORE_SHIELD_PYLONS',
  name: 'Core Shield',
  cooldown: 0,
  telegraphDuration: 0.5,
  telegraph(): void {},
  execute(world: GameWorld, boss: ServerEnemy): void {
    spawnShieldPylons(world, boss);
  },
};

