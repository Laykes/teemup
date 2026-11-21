import type { ServerPlayer } from '../entities.js';
import type {
  CombatWorld,
  DamageHookContext,
  HealHookContext,
  KillHookContext,
} from '../systems/combat.js';

export interface StatBlock {
  maxHp: number;
  maxHpMul: number;
  speed: number;
  moveSpeedMul: number;
  radius: number;
  radiusMul: number;
  damageMul: number;
  healMul: number;
  attackSpeedMul: number;
  cooldownMul: number;
  shieldMul: number;
  orbMagnetRadiusMul: number;
  orbPickupRadiusMul: number;
  extraProjectiles: number;
  projectileSpreadRad: number;
  projectileBounceCount: number;
  projectileHoming: boolean;
  mineRadiusMul: number;
  tauntRadiusMul: number;
  pullDistanceMul: number;
}

export interface AbilityCastContext {
  world: CombatWorld;
  player: ServerPlayer;
  slot: 1 | 2;
  stats: StatBlock;
}

export interface PerkHandler {
  id: string;
  dependsOnHp?: boolean;
  modifyStats?(stats: StatBlock, stacks: number, player: ServerPlayer): void;
  onDamageDealt?(ctx: DamageHookContext, stacks: number): void;
  onDamageTaken?(ctx: DamageHookContext, stacks: number): void;
  onHealApplied?(ctx: HealHookContext, stacks: number): void;
  onKill?(ctx: KillHookContext, stacks: number): void;
  onAbilityCast?(ctx: AbilityCastContext, stacks: number): void;
  update?(world: CombatWorld, player: ServerPlayer, stacks: number, dt: number): void;
  resetState?(player: ServerPlayer): void;
}
