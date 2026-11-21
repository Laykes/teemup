import type { ServerEnemy } from '../../entities.js';
import type { GameWorld } from '../../gameWorld.js';
import { markEffectsDirty } from '../../systems/effectSystem.js';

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
      alivePylons > 0 ? world.bossConfig.coreShieldDamageTakenMul : 1;
    if (boss.innateDamageTakenMul !== desiredMul) {
      boss.innateDamageTakenMul = desiredMul;
      markEffectsDirty(boss);
    }
  }

  return alivePylons;
}

export function spawnShieldPylons(
  world: GameWorld,
  _boss: ServerEnemy,
  count: number = world.bossConfig.pylonCount
): ServerEnemy[] {
  const spawned: ServerEnemy[] = [];
  const spawnRadius = world.bossConfig.pylonSpawnRadius;
  const pylonHp = world.bossConfig.pylonHp;

  for (let i = 0; i < count; i++) {
    const angle = (i * 2 * Math.PI) / count;
    const x = Math.cos(angle) * spawnRadius;
    const y = Math.sin(angle) * spawnRadius;

    const pylon = world.spawnEnemy('SHIELD_PYLON', { x, y });
    pylon.hp = pylonHp;
    pylon.maxHp = pylonHp;
    pylon.baseMaxHp = pylonHp;

    world.bossState.pylonIds.add(pylon.id);
    spawned.push(pylon);
  }

  syncBossShieldState(world);
  return spawned;
}
