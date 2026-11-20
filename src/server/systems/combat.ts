import { MAX_PROC_DEPTH } from '../../shared/config.js';
import type {
  DamageKind,
  EffectEntity,
  SpatialEntity,
  WorldEvent,
} from '../../shared/types.js';
import type {
  ServerEnemy,
  ServerPlayer,
  ServerZone,
  SpawnZoneParams,
} from '../entities.js';
import type { SpatialHash } from '../spatial/spatialHash.js';
import { consumeShield, getEffectModifiers } from './effectSystem.js';

export interface CombatEntity extends EffectEntity, SpatialEntity {
  id: string;
  x: number;
  y: number;
  radius: number;
  hp: number;
  maxHp: number;
  dead: boolean;
  isPlayer: boolean;
}

export interface CombatWorld {
  time: number;
  events: WorldEvent[];
  combat?: CombatPipeline;
  players?: ReadonlyMap<string, ServerPlayer>;
  enemies?: ReadonlyMap<string, ServerEnemy>;
  zones?: Map<string, ServerZone>;
  playerSpatialHash?: SpatialHash<ServerPlayer>;
  enemySpatialHash?: SpatialHash<ServerEnemy>;
  getEntity(id: string): CombatEntity | undefined;
  onEntityDeath?(target: CombatEntity, killerId: string): void;
  spawnXpOrb?(params: { x: number; y: number; value: number }): unknown;
  spawnZone?(params: SpawnZoneParams): ServerZone;
}

export interface ApplyDamageParams {
  sourceId: string;
  targetId: string;
  amount: number;
  kind?: DamageKind;
  isProc?: boolean;
  procDepth?: number;
}

export interface ApplyDamageResult {
  rawAmount: number;
  modifiedAmount: number;
  absorbed: number;
  hpDamage: number;
  killed: boolean;
}

export interface ApplyHealParams {
  sourceId: string;
  targetId: string;
  amount: number;
  isProc?: boolean;
  procDepth?: number;
}

export interface ApplyHealResult {
  effectiveHeal: number;
  overheal: number;
}

export interface DamageHookContext {
  world: CombatWorld;
  sourceId: string;
  targetId: string;
  source?: CombatEntity;
  target: CombatEntity;
  rawAmount: number;
  modifiedAmount: number;
  absorbed: number;
  hpDamage: number;
  killed: boolean;
  kind: DamageKind;
  isProc: boolean;
  procDepth: number;
}

export interface HealHookContext {
  world: CombatWorld;
  sourceId: string;
  targetId: string;
  source?: CombatEntity;
  target: CombatEntity;
  amount: number;
  effectiveHeal: number;
  overheal: number;
  isProc: boolean;
  procDepth: number;
}

export interface KillHookContext {
  world: CombatWorld;
  killerId: string;
  target: CombatEntity;
  killer?: CombatEntity;
}

export interface CombatHook {
  onDamageDealt?(ctx: DamageHookContext): void;
  onDamageTaken?(ctx: DamageHookContext): void;
  onHealApplied?(ctx: HealHookContext): void;
  onKill?(ctx: KillHookContext): void;
}

export class CombatPipeline {
  private readonly hooks = new Map<string, CombatHook>();

  public registerHook(name: string, hook: CombatHook): void {
    this.hooks.set(name, hook);
  }

  public unregisterHook(name: string): void {
    this.hooks.delete(name);
  }

  public clearHooks(): void {
    this.hooks.clear();
  }

  public hasHook(name: string): boolean {
    return this.hooks.has(name);
  }

  public getHookNames(): string[] {
    return Array.from(this.hooks.keys());
  }

  public applyDamage(
    world: CombatWorld,
    params: ApplyDamageParams
  ): ApplyDamageResult {
    const {
      sourceId,
      targetId,
      amount,
      kind = 'ABILITY_1',
      isProc = false,
      procDepth = 0,
    } = params;

    const target = world.getEntity(targetId);
    if (!target || target.dead || target.hp <= 0 || amount <= 0) {
      return {
        rawAmount: amount,
        modifiedAmount: 0,
        absorbed: 0,
        hpDamage: 0,
        killed: false,
      };
    }

    const modifiers = getEffectModifiers(target);
    const modifiedAmount =
      Math.round(amount * Math.max(0, modifiers.damageTakenMul) * 1000) / 1000;

    const absorbed = consumeShield(target, modifiedAmount);
    const remainingDamage = Math.max(0, modifiedAmount - absorbed);
    const hpDamage = Math.min(target.hp, remainingDamage);

    target.hp = Math.max(0, Math.round((target.hp - hpDamage) * 1000) / 1000);

    const dealt = hpDamage + absorbed;
    if (dealt > 0 && !target.isPlayer) {
      const sourcePlayer = world.players?.get(sourceId);
      if (sourcePlayer) {
        sourcePlayer.sessionDamageDealt =
          Math.round((sourcePlayer.sessionDamageDealt + dealt) * 1000) / 1000;
      }
    }

    world.events.push({
      type: 'damage',
      sourceId,
      targetId,
      amount: hpDamage,
      absorbed,
      x: target.x,
      y: target.y,
      kind,
      isProc,
    });

    let killed = false;
    if (target.hp <= 0 && !target.dead) {
      target.dead = true;
      killed = true;
      world.events.push({
        type: 'death',
        targetId: target.id,
        killerId: sourceId,
        x: target.x,
        y: target.y,
        isPlayer: target.isPlayer,
      });
      world.onEntityDeath?.(target, sourceId);
    }

    const source = world.getEntity(sourceId);

    if (procDepth < MAX_PROC_DEPTH) {
      const hookCtx: DamageHookContext = {
        world,
        sourceId,
        targetId,
        source,
        target,
        rawAmount: amount,
        modifiedAmount,
        absorbed,
        hpDamage,
        killed,
        kind,
        isProc,
        procDepth,
      };

      for (const hook of this.hooks.values()) {
        hook.onDamageDealt?.(hookCtx);
        hook.onDamageTaken?.(hookCtx);
      }
    }

    if (killed) {
      const killCtx: KillHookContext = {
        world,
        killerId: sourceId,
        target,
        killer: source,
      };
      for (const hook of this.hooks.values()) {
        hook.onKill?.(killCtx);
      }
    }

    return {
      rawAmount: amount,
      modifiedAmount,
      absorbed,
      hpDamage,
      killed,
    };
  }

  public applyHeal(
    world: CombatWorld,
    params: ApplyHealParams
  ): ApplyHealResult {
    const {
      sourceId,
      targetId,
      amount,
      isProc = false,
      procDepth = 0,
    } = params;

    const target = world.getEntity(targetId);
    if (!target || target.dead || target.hp <= 0 || amount <= 0) {
      return { effectiveHeal: 0, overheal: 0 };
    }

    const missingHp = Math.max(0, target.maxHp - target.hp);
    const effectiveHeal = Math.round(Math.min(amount, missingHp) * 1000) / 1000;
    const overheal = Math.round(Math.max(0, amount - effectiveHeal) * 1000) / 1000;

    target.hp = Math.min(
      target.maxHp,
      Math.round((target.hp + effectiveHeal) * 1000) / 1000
    );

    world.events.push({
      type: 'heal',
      sourceId,
      targetId,
      effectiveHeal,
      overheal,
      x: target.x,
      y: target.y,
      isProc,
    });

    if (procDepth < MAX_PROC_DEPTH) {
      const source = world.getEntity(sourceId);
      const hookCtx: HealHookContext = {
        world,
        sourceId,
        targetId,
        source,
        target,
        amount,
        effectiveHeal,
        overheal,
        isProc,
        procDepth,
      };
      for (const hook of this.hooks.values()) {
        hook.onHealApplied?.(hookCtx);
      }
    }

    return { effectiveHeal, overheal };
  }
}

const EMPTY_PIPELINE = new CombatPipeline();

export function applyDamage(
  world: CombatWorld,
  params: ApplyDamageParams
): ApplyDamageResult {
  return (world.combat ?? EMPTY_PIPELINE).applyDamage(world, params);
}

export function applyHeal(
  world: CombatWorld,
  params: ApplyHealParams
): ApplyHealResult {
  return (world.combat ?? EMPTY_PIPELINE).applyHeal(world, params);
}
