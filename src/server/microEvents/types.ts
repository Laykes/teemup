import type { MicroEventConfig } from '../../shared/config.js';
import type {
  MicroEventKind,
  MicroEventNetState,
  MicroEventPhase,
} from '../../shared/types.js';
import type { GameWorld } from '../gameWorld.js';
import type { DamageHookContext, KillHookContext } from '../systems/combat.js';

export interface ActiveMicroEventBase {
  id: string;
  kind: MicroEventKind;
  x: number;
  y: number;
  radius: number;
  startedAt: number;
  expiresAt: number;
  duration: number;
  spawnedEnemyIds: Set<string>;
  participantIds: Set<string>;
}

export interface RiftRunnerRuntime extends ActiveMicroEventBase {
  kind: 'RIFT_RUNNER';
  runnerEntityId: string | null;
  nextTrailOrbAt: number;
  nextJukeAt: number;
  weavePhase: number;
}

export interface SwarmFrenzyRuntime extends ActiveMicroEventBase {
  kind: 'SWARM_FRENZY';
  nextWaveAt: number;
  killsCount: number;
}

export interface OverchargeShrineRuntime extends ActiveMicroEventBase {
  kind: 'OVERCHARGE_SHRINE';
  maxRadius: number;
  minRadius: number;
  holdElapsed: number;
  emptyElapsed: number;
  playersInside: number;
  triggeredEliteThresholds: Set<number>;
}

export type ActiveMicroEventRuntime =
  | RiftRunnerRuntime
  | SwarmFrenzyRuntime
  | OverchargeShrineRuntime;

export interface ResolvedMicroEventBanner {
  id: string;
  kind: MicroEventKind;
  phase: Extract<MicroEventPhase, 'COMPLETED' | 'FAILED'>;
  x: number;
  y: number;
  radius: number;
  expiresAt: number;
  duration: number;
  rewardText: string;
  killsCount?: number;
}

export interface ServerMicroEventState {
  enabled: boolean;
  config: MicroEventConfig;
  nextEventAtRunElapsed: number;
  eventSeq: number;
  kindBag: MicroEventKind[];
  lastKind: MicroEventKind | null;
  active: ActiveMicroEventRuntime | null;
  resolved: ResolvedMicroEventBanner | null;
}

export interface MicroEventHandler<
  T extends ActiveMicroEventRuntime = ActiveMicroEventRuntime,
> {
  readonly kind: T['kind'];
  readonly requiresPostTickSpatialRebuild?: boolean;
  onStart(
    world: GameWorld,
    id: string,
    pos: { x: number; y: number }
  ): T;
  onTick(world: GameWorld, active: T, dt: number): void;
  onDamageDealt?(world: GameWorld, active: T, ctx: DamageHookContext): void;
  onKill?(world: GameWorld, active: T, ctx: KillHookContext): void;
  onEnd?(world: GameWorld, active: T): void;
  serialize(world: GameWorld, active: T): MicroEventNetState;
  getXpMultiplier?(world: GameWorld, active: T): number;
  isDedicatedMinimapBeaconEnemy?(active: T, enemyId: string): boolean;
}
