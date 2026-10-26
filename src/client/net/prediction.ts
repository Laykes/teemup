import {
  MAP_RADIUS,
  ROLE_CONFIGS,
  TICK_DT,
} from '../../shared/config.js';
import type { SnapshotMessage } from '../../shared/protocol.js';
import { stepMovement } from '../../shared/sim/movement.js';
import type { PlayerInput, PlayerNetState } from '../../shared/types.js';

interface BufferedInput {
  input: PlayerInput;
  dt: number;
}

export class ClientPrediction {
  private selfState: PlayerNetState | null = null;
  private localSimTime = 0;
  private pendingInputs: BufferedInput[] = [];
  private errorX = 0;
  private errorY = 0;

  public hasState(): boolean {
    return this.selfState !== null;
  }

  public getRawState(): PlayerNetState | null {
    return this.selfState;
  }

  public getPendingCount(): number {
    return this.pendingInputs.length;
  }

  public applyLocalInput(input: PlayerInput, dt: number = TICK_DT): void {
    if (!this.selfState) return;

    this.pendingInputs.push({ input, dt });
    this.simulateStep(this.selfState, input, dt);
  }

  public reconcile(snapshot: SnapshotMessage): void {
    const hadPrevious = this.selfState !== null && !this.selfState.dead;
    const prevVisualX = this.selfState ? this.selfState.x + this.errorX : 0;
    const prevVisualY = this.selfState ? this.selfState.y + this.errorY : 0;

    this.pendingInputs = this.pendingInputs.filter(
      (entry) => entry.input.seq > snapshot.ackSeq
    );

    this.localSimTime = snapshot.serverTime;
    this.selfState = structuredClone(snapshot.self);

    for (const entry of this.pendingInputs) {
      this.simulateStep(this.selfState, entry.input, entry.dt);
    }

    if (hadPrevious && !this.selfState.dead) {
      const dx = prevVisualX - this.selfState.x;
      const dy = prevVisualY - this.selfState.y;
      const errDist = Math.hypot(dx, dy);
      // Smoothly blend small prediction discrepancies; snap on large teleports/respawns
      if (errDist < 180) {
        this.errorX = dx;
        this.errorY = dy;
      } else {
        this.errorX = 0;
        this.errorY = 0;
      }
    } else {
      this.errorX = 0;
      this.errorY = 0;
    }
  }

  public getRenderSelf(frameDt: number): PlayerNetState | null {
    if (!this.selfState) return null;

    const decay = Math.exp(-18 * Math.max(0, frameDt));
    this.errorX *= decay;
    this.errorY *= decay;
    if (Math.abs(this.errorX) < 0.05) this.errorX = 0;
    if (Math.abs(this.errorY) < 0.05) this.errorY = 0;

    return {
      ...this.selfState,
      x: this.selfState.x + this.errorX,
      y: this.selfState.y + this.errorY,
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

    if (state.dead) return;

    const moveSpeedMul = this.computeMoveSpeedMultiplier(state);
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
      state.cd2Total = cfg.cooldown;
      state.cd2Remaining = cfg.cooldown;

      let dirX = input.moveX;
      let dirY = input.moveY;
      const len = Math.hypot(dirX, dirY);
      if (len > 0.1) {
        dirX /= len;
        dirY /= len;
      } else {
        dirX = input.aimX;
        dirY = input.aimY;
      }
      state.dashVx = dirX * cfg.dashSpeed;
      state.dashVy = dirY * cfg.dashSpeed;
      state.dashUntil = this.localSimTime + cfg.dashDuration;
    }
  }

  private computeMoveSpeedMultiplier(state: PlayerNetState): number {
    let mul = 1;
    for (const eff of state.effects) {
      if (eff.remaining <= 0) continue;
      if (eff.type === 'OVERCHARGE') {
        mul *= 1 + ROLE_CONFIGS.HEAL.ability2.overchargeMoveSpeedBonus;
      } else if (eff.type === 'SLOW') {
        mul *= 1 - ROLE_CONFIGS.TANK.ability1.slowMagnitude;
      }
    }
    return mul;
  }
}
