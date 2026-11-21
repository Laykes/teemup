import { computeMoveSpeedMultiplier } from '../../shared/sim/movement.js';
import type {
  EffectEntity,
  EffectModifiers,
  StatusEffect,
  StatusEffectType,
} from '../../shared/types.js';

export function markEffectsDirty(entity: EffectEntity): void {
  entity.effectsDirty = true;
  entity.effectsVersion = (entity.effectsVersion ?? 0) + 1;
}

export function clearEntityEffects(entity: EffectEntity): void {
  if (entity.effects.length > 0 || !entity.effectsDirty) {
    entity.effects = [];
    markEffectsDirty(entity);
  }
}

export function addEffect(entity: EffectEntity, effect: StatusEffect): void {
  const existing = entity.effects.find((e) => e.type === effect.type);

  if (existing) {
    switch (effect.stackRule) {
      case 'REFRESH':
        existing.expiresAt = Math.max(existing.expiresAt, effect.expiresAt);
        existing.magnitude = effect.magnitude;
        existing.sourceId = effect.sourceId;
        existing.stacks = effect.stacks;
        break;
      case 'STACK':
        existing.stacks += effect.stacks;
        existing.magnitude += effect.magnitude;
        existing.expiresAt = Math.max(existing.expiresAt, effect.expiresAt);
        existing.sourceId = effect.sourceId;
        break;
      case 'MAX':
        if (effect.magnitude > existing.magnitude) {
          existing.magnitude = effect.magnitude;
          existing.sourceId = effect.sourceId;
          existing.stacks = Math.max(existing.stacks, effect.stacks);
          existing.expiresAt = Math.max(existing.expiresAt, effect.expiresAt);
        } else if (effect.magnitude === existing.magnitude) {
          existing.expiresAt = Math.max(existing.expiresAt, effect.expiresAt);
          existing.stacks = Math.max(existing.stacks, effect.stacks);
        }
        break;
    }
  } else {
    entity.effects.push({ ...effect });
  }

  markEffectsDirty(entity);
}

export function removeEffect(
  entity: EffectEntity,
  type: StatusEffectType
): void {
  const prevLen = entity.effects.length;
  entity.effects = entity.effects.filter((e) => e.type !== type);
  if (entity.effects.length !== prevLen) {
    markEffectsDirty(entity);
  }
}

export function tickEntityEffects(entity: EffectEntity, now: number): void {
  const prevLen = entity.effects.length;
  entity.effects = entity.effects.filter((eff) => {
    if (now >= eff.expiresAt) return false;
    if (eff.type === 'SHIELD' && eff.magnitude <= 0) return false;
    return true;
  });
  if (entity.effects.length !== prevLen) {
    markEffectsDirty(entity);
  }
}

export function tickEntitiesEffects(
  entities: Iterable<EffectEntity>,
  now: number
): void {
  for (const entity of entities) {
    tickEntityEffects(entity, now);
  }
}

export function tickWorldEffects(world: {
  time: number;
  players: Map<string, EffectEntity> | Iterable<EffectEntity>;
  enemies: Map<string, EffectEntity> | Iterable<EffectEntity>;
}): void {
  const now = world.time;
  const players =
    world.players instanceof Map ? world.players.values() : world.players;
  const enemies =
    world.enemies instanceof Map ? world.enemies.values() : world.enemies;

  for (const player of players) {
    tickEntityEffects(player, now);
  }
  for (const enemy of enemies) {
    tickEntityEffects(enemy, now);
  }
}

export function getEffectModifiers(entity: EffectEntity): EffectModifiers {
  if (!entity.effectsDirty && entity.cachedModifiers) {
    return entity.cachedModifiers;
  }

  const moveSpeedMul = computeMoveSpeedMultiplier(entity.effects);
  let attackSpeedMul = 1;
  let cooldownMul = 1;
  let damageTakenMul = entity.innateDamageTakenMul ?? 1;
  let shieldAmount = 0;
  let tauntTargetId: string | null = null;
  let stunned = false;

  for (const eff of entity.effects) {
    switch (eff.type) {
      case 'OVERCHARGE':
        attackSpeedMul *= 1 + eff.magnitude;
        break;
      case 'HASTE':
        attackSpeedMul *= 1 + eff.magnitude;
        break;
      case 'CDR':
        cooldownMul *= Math.max(0.1, 1 - eff.magnitude);
        break;
      case 'MARK':
        damageTakenMul *= 1 + eff.magnitude;
        break;
      case 'SHIELD':
        shieldAmount += Math.max(0, eff.magnitude);
        break;
      case 'TAUNT':
        tauntTargetId = eff.sourceId;
        break;
      case 'STUN':
        stunned = true;
        break;
    }
  }

  const mods: EffectModifiers = {
    moveSpeedMul,
    attackSpeedMul,
    cooldownMul,
    damageTakenMul,
    shieldAmount,
    tauntTargetId,
    stunned,
  };

  entity.cachedModifiers = mods;
  entity.effectsDirty = false;
  return mods;
}

export function consumeShield(
  entity: EffectEntity,
  damageAmount: number
): number {
  if (damageAmount <= 0) return 0;
  let remaining = damageAmount;
  let absorbed = 0;

  for (const eff of entity.effects) {
    if (eff.type === 'SHIELD' && eff.magnitude > 0) {
      const take = Math.min(eff.magnitude, remaining);
      eff.magnitude -= take;
      absorbed += take;
      remaining -= take;
      if (remaining <= 0) break;
    }
  }

  if (absorbed > 0) {
    entity.effects = entity.effects.filter(
      (eff) => eff.type !== 'SHIELD' || eff.magnitude > 0
    );
    markEffectsDirty(entity);
  }

  return Math.round(absorbed * 1000) / 1000;
}
