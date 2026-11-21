import {
  MAP_RADIUS,
  ROLE_CONFIGS,
  TICK_DT,
} from '../../shared/config.js';
import type { SnapshotMessage } from '../../shared/protocol.js';
import {
  computeDashImpulse,
  computeMoveSpeedMultiplier,
  stepMovement,
} from '../../shared/sim/movement.js';
import type { PlayerInput, PlayerNetState } from '../../shared/types.js';

export const MAX_PENDING_INPUTS = 60;

interface BufferedInput {
  input: PlayerInput;
  dt: number;
}

function computeCdrMultiplier(
  effects: readonly { type: string; magnitude?: number; remaining?: number }[]
): number {
  let mul = 1;
  for (const eff of effects) {
    if (eff.remaining !== undefined && eff.remaining <= 0) continue;
    if (eff.type === 'CDR') {
      mul *= Math.max(0.1, 1 - (eff.magnitude ?? 0));
    }
  }
  return mul;
}

/** Fast shallow clone of self state + effects array (avoids 25 Hz structuredClone overhead). */
function clonePlayerStateForPrediction(src: PlayerNetState): PlayerNetState {
  const effects =
    src.effects.length > 0 ? src.effects.map((eff) => ({ ...eff })) : [];
  return {
    ...src,
    effects,
  };
}

/** Interpolates between two unit direction vectors along the shortest angular arc. */
function interpolateUnitAngle(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  alpha: number
): { aimX: number; aimY: number } {
  if (alpha >= 1) return { aimX: x1, aimY: y1 };
  if (alpha <= 0) return { aimX: x0, aimY: y0 };
  const a0 = Math.atan2(y0, x0);
  const a1 = Math.atan2(y1, x1);
  let delta = a1 - a0;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  const angle = a0 + delta * alpha;
  return { aimX: Math.cos(angle), aimY: Math.sin(angle) };
}

export class ClientPrediction {
  private selfState: PlayerNetState | null = null;
  private localSimTime = 0;
  private baseCooldownMul = 1;
  private pendingInputs: BufferedInput[] = [];
  private prevSelfX = 0;
  private prevSelfY = 0;
  private prevAimX = 1;
  private prevAimY = 0;
  private lastRenderAlpha = 1;
  private errorX = 0;
  private errorY = 0;

  public reset(): void {
    this.selfState = null;
    this.localSimTime = 0;
    this.baseCooldownMul = 1;
    this.pendingInputs = [];
    this.prevSelfX = 0;
    this.prevSelfY = 0;
    this.prevAimX = 1;
    this.prevAimY = 0;
    this.lastRenderAlpha = 1;
    this.errorX = 0;
    this.errorY = 0;
  }

  public hasState(): boolean {
    return this.selfState !== null;
  }

  public getRawState(): PlayerNetState | null {
    return this.selfState;
  }

  /** Returns the current interpolated visual position without advancing error decay. */
  public peekVisualPosition(alpha: number = this.lastRenderAlpha): {
    x: number;
    y: number;
  } | null {
    if (!this.selfState) return null;
    const clampedAlpha = Math.max(0, Math.min(1, alpha));
    return {
      x:
        this.prevSelfX +
        (this.selfState.x - this.prevSelfX) * clampedAlpha +
        this.errorX,
      y:
        this.prevSelfY +
        (this.selfState.y - this.prevSelfY) * clampedAlpha +
        this.errorY,
    };
  }

  public getPendingCount(): number {
    return this.pendingInputs.length;
  }

  public applyLocalInput(input: PlayerInput, dt: number = TICK_DT): void {
    if (!this.selfState) return;

    this.prevSelfX = this.selfState.x;
    this.prevSelfY = this.selfState.y;
    this.prevAimX = this.selfState.aimX;
    this.prevAimY = this.selfState.aimY;

    this.pendingInputs.push({ input, dt });
    if (this.pendingInputs.length > MAX_PENDING_INPUTS) {
      this.pendingInputs.splice(0, this.pendingInputs.length - MAX_PENDING_INPUTS);
    }
    this.simulateStep(this.selfState, input, dt);
  }

  public reconcile(snapshot: SnapshotMessage): void {
    const hadPrevious = this.selfState !== null && !this.selfState.dead;
    const prevStepDx = this.selfState ? this.selfState.x - this.prevSelfX : 0;
    const prevStepDy = this.selfState ? this.selfState.y - this.prevSelfY : 0;
    const prevTargetX = this.selfState
      ? this.prevSelfX + prevStepDx * this.lastRenderAlpha
      : 0;
    const prevTargetY = this.selfState
      ? this.prevSelfY + prevStepDy * this.lastRenderAlpha
      : 0;
    const prevVisualX = prevTargetX + this.errorX;
    const prevVisualY = prevTargetY + this.errorY;
    const prevAimX = this.selfState ? this.prevAimX : snapshot.self.aimX;
    const prevAimY = this.selfState ? this.prevAimY : snapshot.self.aimY;

    this.pendingInputs = this.pendingInputs.filter(
      (entry) => entry.input.seq > snapshot.ackSeq
    );

    this.localSimTime = snapshot.serverTime;
    this.selfState = clonePlayerStateForPrediction(snapshot.self);
    const snapCooldownMul = this.selfState.cooldownMul ?? 1;
    const snapCdrMul = computeCdrMultiplier(this.selfState.effects);
    this.baseCooldownMul =
      snapCdrMul > 0 ? snapCooldownMul / snapCdrMul : snapCooldownMul;

    for (const entry of this.pendingInputs) {
      this.simulateStep(this.selfState, entry.input, entry.dt);
    }

    if (hadPrevious && !this.selfState.dead) {
      const newPrevX = this.selfState.x - prevStepDx;
      const newPrevY = this.selfState.y - prevStepDy;
      const newTargetX = newPrevX + prevStepDx * this.lastRenderAlpha;
      const newTargetY = newPrevY + prevStepDy * this.lastRenderAlpha;
      const dx = prevVisualX - newTargetX;
      const dy = prevVisualY - newTargetY;
      const errDist = Math.hypot(dx, dy);
      // Smoothly blend small prediction discrepancies; snap on large teleports/respawns
      if (errDist < 180) {
        this.prevSelfX = newPrevX;
        this.prevSelfY = newPrevY;
        this.prevAimX = prevAimX;
        this.prevAimY = prevAimY;
        this.errorX = dx;
        this.errorY = dy;
      } else {
        this.prevSelfX = this.selfState.x;
        this.prevSelfY = this.selfState.y;
        this.prevAimX = this.selfState.aimX;
        this.prevAimY = this.selfState.aimY;
        this.errorX = 0;
        this.errorY = 0;
      }
    } else {
      this.prevSelfX = this.selfState.x;
      this.prevSelfY = this.selfState.y;
      this.prevAimX = this.selfState.aimX;
      this.prevAimY = this.selfState.aimY;
      this.errorX = 0;
      this.errorY = 0;
    }
  }

  public getRenderSelf(
    frameDt: number,
    alpha: number = 1
  ): PlayerNetState | null {
    if (!this.selfState) return null;

    const clampedAlpha = Math.max(0, Math.min(1, alpha));
    this.lastRenderAlpha = clampedAlpha;

    const decay = Math.exp(-16 * Math.max(0, frameDt));
    this.errorX *= decay;
    this.errorY *= decay;
    if (Math.abs(this.errorX) < 0.05) this.errorX = 0;
    if (Math.abs(this.errorY) < 0.05) this.errorY = 0;

    const interpX =
      this.prevSelfX + (this.selfState.x - this.prevSelfX) * clampedAlpha;
    const interpY =
      this.prevSelfY + (this.selfState.y - this.prevSelfY) * clampedAlpha;
    const aim = interpolateUnitAngle(
      this.prevAimX,
      this.prevAimY,
      this.selfState.aimX,
      this.selfState.aimY,
      clampedAlpha
    );

    return {
      ...this.selfState,
      x: interpX + this.errorX,
      y: interpY + this.errorY,
      aimX: aim.aimX,
      aimY: aim.aimY,
    };
  }

  private simulateStep(
    state: PlayerNetState,
    input: PlayerInput,
    dt: number
  ): void {
    this.localSimTime = Math.round((this.localSimTime + dt) * 10000) / 10000;
    state.aimX = input.aimX;
    state.aimY = input.aimY;
    state.cd1Remaining = Math.max(0, state.cd1Remaining - dt);
    state.cd2Remaining = Math.max(0, state.cd2Remaining - dt);

    if (state.effects.length > 0) {
      let hadExpiredCdr = false;
      for (const eff of state.effects) {
        eff.remaining = Math.max(
          0,
          Math.round((eff.remaining - dt) * 1000000) / 1000000
        );
        if (eff.type === 'CDR' && eff.remaining <= 0) {
          hadExpiredCdr = true;
        }
      }
      state.effects = state.effects.filter((eff) => eff.remaining > 0);
      if (hadExpiredCdr) {
        state.cooldownMul =
          this.baseCooldownMul * computeCdrMultiplier(state.effects);
      }
    }

    if (state.dead) return;

    const moveSpeedMul = computeMoveSpeedMultiplier(state.effects);
    const stunned = state.effects.some(
      (e) => e.type === 'STUN' && e.remaining > 0
    );

    // 1. Movement runs first (matching GameWorld.step: movementSystem -> abilitySystem)
    stepMovement(state, {
      moveX: input.moveX,
      moveY: input.moveY,
      baseSpeed: state.speed,
      moveSpeedMul,
      dt,
      now: this.localSimTime,
      mapRadius: MAP_RADIUS,
      stunned,
    });

    // 2. Ability 2 (DD Phase-Dash impulse) runs after movementSystem
    if (
      !stunned &&
      state.role === 'DD' &&
      input.ability2 &&
      state.cd2Remaining <= 0
    ) {
      const cfg = ROLE_CONFIGS.DD.ability2;
      const cd = cfg.cooldown * (state.cooldownMul ?? 1);
      state.cd2Total = cd;
      state.cd2Remaining = cd;

      const dash = computeDashImpulse(
        input.moveX,
        input.moveY,
        input.aimX,
        input.aimY,
        cfg.dashSpeed
      );
      state.dashVx = dash.dashVx;
      state.dashVy = dash.dashVy;
      state.dashUntil = this.localSimTime + cfg.dashDuration;
    }
  }
}
