import { ROLE_CONFIGS } from '../../shared/config.js';
import type {
  EffectEntity,
  EffectModifiers,
  StatusEffect,
  StatusEffectType,
} from '../../shared/types.js';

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

  entity.effectsDirty = true;
}

export function removeEffect(
  entity: EffectEntity,
  type: StatusEffectType
): void {
  const prevLen = entity.effects.length;
  entity.effects = entity.effects.filter((e) => e.type !== type);
  if (entity.effects.length !== prevLen) {
    entity.effectsDirty = true;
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
    entity.effectsDirty = true;
  }
}

export function tickEffects(
  worldOrEntities:
    | {
        time: number;
        players: Map<string, EffectEntity>;
        enemies: Map<string, EffectEntity>;
      }
    | Iterable<EffectEntity>,
  dtOrNow?: number
): void {
  if (
    worldOrEntities &&
    'players' in worldOrEntities &&
    'enemies' in worldOrEntities &&
    'time' in worldOrEntities
  ) {
    const now = worldOrEntities.time;
    for (const player of worldOrEntities.players.values()) {
      tickEntityEffects(player, now);
    }
    for (const enemy of worldOrEntities.enemies.values()) {
      tickEntityEffects(enemy, now);
    }
  } else if (worldOrEntities) {
    const now = dtOrNow ?? 0;
    for (const entity of worldOrEntities as Iterable<EffectEntity>) {
      tickEntityEffects(entity, now);
    }
  }
}

export function getEffectModifiers(entity: EffectEntity): EffectModifiers {
  if (!entity.effectsDirty && entity.cachedModifiers) {
    return entity.cachedModifiers;
  }

  let moveSpeedMul = 1;
  let attackSpeedMul = 1;
  let cooldownMul = 1;
  let damageTakenMul = entity.innateDamageTakenMul ?? 1;
  let shieldAmount = 0;
  let tauntTargetId: string | null = null;
  let stunned = false;

  for (const eff of entity.effects) {
    switch (eff.type) {
      case 'SLOW':
        moveSpeedMul *= Math.max(0.1, 1 - eff.magnitude);
        break;
      case 'OVERCHARGE':
        attackSpeedMul *= 1 + eff.magnitude;
        moveSpeedMul *= 1 + ROLE_CONFIGS.HEAL.ability2.overchargeMoveSpeedBonus;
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
        moveSpeedMul = 0;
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
    entity.effectsDirty = true;
  }

  return Math.round(absorbed * 1000) / 1000;
}
