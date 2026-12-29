import type { PlayerNetState, WorldEvent } from '../../shared/types.js';
import { clamp01 } from './drawPrimitives.js';

export interface HitFlashEntry {
  ttl: number;
  maxTtl: number;
  color: string;
  intensity: number;
}

export interface VignetteState {
  lowHpAlpha: number;
  hitFlashAlpha: number;
  hitFlashColor: string;
  overdriveAlpha: number;
  overdriveColor: string;
  overdriveAccentColor: string;
  flowTunnelAlpha: number;
}

const MAX_SHAKE_OFFSET_PX = 12;
const TRAUMA_DECAY_PER_SEC = 3.2;
const MAX_SHAKE_DISTANCE = 920;

export function computeShakeDistanceAttenuation(
  worldX: number,
  worldY: number,
  listenerX: number,
  listenerY: number,
  maxDist: number = MAX_SHAKE_DISTANCE
): number {
  const dist = Math.hypot(worldX - listenerX, worldY - listenerY);
  if (dist <= 160) return 1;
  if (dist >= maxDist) return 0;
  const t = (dist - 160) / Math.max(1, maxDist - 160);
  return (1 - t) * (1 - t);
}

export class ScreenFeedbackController {
  private trauma = 0;
  private shakeTime = 0;
  private hitFlashMap = new Map<string, HitFlashEntry>();

  private selfDamageFlashTtl = 0;
  private selfDamageFlashMaxTtl = 0.24;
  private selfDamageFlashColor = '#ff2a55';

  public reset(): void {
    this.trauma = 0;
    this.shakeTime = 0;
    this.hitFlashMap.clear();
    this.selfDamageFlashTtl = 0;
  }

  public getTrauma(): number {
    return this.trauma;
  }

  public getEnemyHitFlashes(): ReadonlyMap<string, HitFlashEntry> {
    return this.hitFlashMap;
  }

  public addShakeTrauma(
    amount: number,
    worldX?: number,
    worldY?: number,
    listenerX?: number,
    listenerY?: number
  ): void {
    if (amount <= 0) return;
    let atten = 1;
    if (
      worldX !== undefined &&
      worldY !== undefined &&
      listenerX !== undefined &&
      listenerY !== undefined
    ) {
      atten = computeShakeDistanceAttenuation(
        worldX,
        worldY,
        listenerX,
        listenerY
      );
    }
    if (atten <= 0.02) return;
    this.trauma = Math.min(1, this.trauma + amount * atten);
  }

  public pushEvents(
    events: readonly WorldEvent[],
    listenerX: number,
    listenerY: number,
    selfId: string | null
  ): void {
    // Track crit coordinates in this batch so matching enemy hit-flashes glow gold
    const critPoints: Array<{ x: number; y: number }> = [];
    for (const ev of events) {
      if (ev.type === 'perk_fx' && ev.fxKind === 'EXECUTE_CRIT') {
        critPoints.push({ x: ev.x, y: ev.y });
      }
    }

    for (const ev of events) {
      switch (ev.type) {
        case 'damage': {
          const isCritPos = critPoints.some(
            (cp) => Math.hypot(cp.x - ev.x, cp.y - ev.y) < 18
          );
          if (selfId && ev.targetId === selfId) {
            if (ev.amount > 0) {
              this.selfDamageFlashMaxTtl = 0.24;
              this.selfDamageFlashTtl = 0.24;
              this.selfDamageFlashColor = '#ff2a55';
              this.addShakeTrauma(0.34);
            } else if (ev.absorbed > 0) {
              this.selfDamageFlashMaxTtl = 0.18;
              this.selfDamageFlashTtl = 0.18;
              this.selfDamageFlashColor = '#00a8ff';
              this.addShakeTrauma(0.16);
            }
          } else {
            // Enemy hit-flash
            const duration = isCritPos ? 0.145 : 0.105;
            const prev = this.hitFlashMap.get(ev.targetId);
            const intensity = isCritPos ? 1.0 : ev.isProc ? 0.72 : 0.92;
            this.hitFlashMap.set(ev.targetId, {
              ttl: Math.max(prev?.ttl ?? 0, duration),
              maxTtl: duration,
              color: isCritPos ? '#fef08a' : '#ffffff',
              intensity: Math.max(prev?.intensity ?? 0, intensity),
            });
          }
          break;
        }

        case 'perk_fx': {
          if (ev.fxKind === 'EXECUTE_CRIT') {
            const isSelf = selfId !== null && ev.sourceId === selfId;
            this.addShakeTrauma(
              isSelf ? 0.36 : 0.22,
              ev.x,
              ev.y,
              listenerX,
              listenerY
            );
          } else if (ev.fxKind === 'SEISMIC_CLEAVE') {
            this.addShakeTrauma(0.56, ev.x, ev.y, listenerX, listenerY);
          } else if (ev.fxKind === 'AOE_SPLASH') {
            this.addShakeTrauma(0.24, ev.x, ev.y, listenerX, listenerY);
          } else if (ev.fxKind === 'THORNS_NOVA') {
            this.addShakeTrauma(0.32, ev.x, ev.y, listenerX, listenerY);
          }
          break;
        }

        case 'zone_detonate': {
          if (ev.kind === 'DD_SHADOW_MINE') {
            this.addShakeTrauma(0.45, ev.x, ev.y, listenerX, listenerY);
          } else if (ev.kind === 'BOSS_SOAK_ZONE') {
            this.addShakeTrauma(0.6, ev.x, ev.y, listenerX, listenerY);
          } else if (ev.variant === 'BOSS_HEAVY_CRUSH') {
            this.addShakeTrauma(0.84, ev.x, ev.y, listenerX, listenerY);
          } else if (ev.variant === 'BOSS_VOID_PULSE') {
            this.addShakeTrauma(0.76, ev.x, ev.y, listenerX, listenerY);
          } else if (ev.variant === 'BOSS_MICRO_AOE') {
            this.addShakeTrauma(0.22, ev.x, ev.y, listenerX, listenerY);
          } else if (ev.variant === 'BOSS_RING_OUTER') {
            this.addShakeTrauma(0.72, ev.x, ev.y, listenerX, listenerY);
          } else if (ev.variant === 'BOSS_BEAM_LANE') {
            this.addShakeTrauma(0.56, ev.x, ev.y, listenerX, listenerY);
          } else if (ev.variant === 'BOSS_SECTOR_SWEEP') {
            this.addShakeTrauma(0.5, ev.x, ev.y, listenerX, listenerY);
          } else if (ev.variant === 'BOSS_SINGULARITY') {
            this.addShakeTrauma(0.82, ev.x, ev.y, listenerX, listenerY);
          } else if (ev.variant === 'BOSS_LABYRINTH_PULSE') {
            this.addShakeTrauma(0.84, ev.x, ev.y, listenerX, listenerY);
          } else {
            this.addShakeTrauma(0.28, ev.x, ev.y, listenerX, listenerY);
          }
          break;
        }

        case 'ability_cast': {
          if (selfId && ev.playerId === selfId) {
            if (ev.role === 'TANK' && ev.slot === 1) {
              this.addShakeTrauma(0.16);
            } else if (ev.role === 'TANK' && ev.slot === 2) {
              this.addShakeTrauma(0.28);
            } else if (ev.role === 'DD' && ev.slot === 2) {
              this.addShakeTrauma(0.18);
            }
          }
          break;
        }

        case 'death': {
          if (!ev.isPlayer && selfId && ev.killerId === selfId) {
            this.addShakeTrauma(0.16, ev.x, ev.y, listenerX, listenerY);
          }
          break;
        }

        case 'flow_overdrive': {
          const isSelf = selfId !== null && ev.playerId === selfId;
          const amount = ev.isTrinity ? 0.68 : isSelf ? 0.5 : 0.3;
          this.addShakeTrauma(amount, ev.x, ev.y, listenerX, listenerY);
          break;
        }

        case 'micro_event': {
          if (ev.phase === 'STARTED') {
            this.addShakeTrauma(0.28);
          } else if (ev.phase === 'COMPLETED') {
            this.addShakeTrauma(0.54, ev.x, ev.y, listenerX, listenerY);
            this.addShakeTrauma(0.22);
          }
          break;
        }

        default:
          break;
      }
    }
  }

  public step(dt: number): { offsetX: number; offsetY: number } {
    const safeDt = Math.max(0, Math.min(0.1, dt));
    this.shakeTime += safeDt;

    if (this.selfDamageFlashTtl > 0) {
      this.selfDamageFlashTtl = Math.max(0, this.selfDamageFlashTtl - safeDt);
    }

    for (const [id, entry] of this.hitFlashMap.entries()) {
      entry.ttl -= safeDt;
      if (entry.ttl <= 0) {
        this.hitFlashMap.delete(id);
      }
    }

    if (this.trauma <= 0.0001) {
      this.trauma = 0;
      return { offsetX: 0, offsetY: 0 };
    }

    const shakeMag = this.trauma * this.trauma * MAX_SHAKE_OFFSET_PX;
    const t = this.shakeTime * 58;
    const offsetX = (Math.sin(t * 1.13) * 0.65 + Math.cos(t * 2.41) * 0.35) * shakeMag;
    const offsetY = (Math.cos(t * 1.37) * 0.65 + Math.sin(t * 2.19) * 0.35) * shakeMag;

    this.trauma = Math.max(0, this.trauma - TRAUMA_DECAY_PER_SEC * safeDt);
    return { offsetX, offsetY };
  }

  public computeVignetteState(
    self: PlayerNetState | null,
    nowMs: number
  ): VignetteState {
    let lowHpAlpha = 0;
    let overdriveAlpha = 0;
    let overdriveColor = 'rgba(245, 158, 11, ';
    let overdriveAccentColor = 'rgba(34, 211, 238, ';
    let flowTunnelAlpha = 0;

    if (self && !self.dead) {
      const hpRatio = self.maxHp > 0 ? self.hp / self.maxHp : 1;
      if (hpRatio < 0.35) {
        const severity = clamp01((0.35 - hpRatio) / 0.35);
        // Heartbeat-like double pulse
        const heartbeat = 0.65 + 0.35 * Math.sin(nowMs * 0.009);
        lowHpAlpha = (0.14 + severity * 0.28) * heartbeat;
      }

      const flow = self.flow;
      if (flow) {
        if (flow.overdriveRemaining > 0) {
          const pulse = 0.72 + 0.28 * Math.sin(nowMs * 0.011);
          overdriveAlpha = (flow.trinityActive ? 0.34 : 0.24) * pulse;
          if (flow.trinityActive) {
            // Cycle smoothly through Trinity neon triad accents
            const phase = (nowMs * 0.0022) % 3;
            if (phase < 1) {
              overdriveColor = 'rgba(255, 42, 85, ';
              overdriveAccentColor = 'rgba(0, 168, 255, ';
            } else if (phase < 2) {
              overdriveColor = 'rgba(0, 168, 255, ';
              overdriveAccentColor = 'rgba(0, 255, 136, ';
            } else {
              overdriveColor = 'rgba(0, 255, 136, ';
              overdriveAccentColor = 'rgba(250, 204, 21, ';
            }
          } else {
            overdriveColor = 'rgba(245, 158, 11, ';
            overdriveAccentColor = 'rgba(56, 189, 248, ';
          }
        } else if (flow.tier >= 2) {
          const pulse = 0.78 + 0.22 * Math.sin(nowMs * 0.006);
          flowTunnelAlpha = (flow.tier === 3 ? 0.14 : 0.08) * pulse;
        }
      }
    }

    const hitFlashAlpha =
      this.selfDamageFlashTtl > 0
        ? clamp01(this.selfDamageFlashTtl / this.selfDamageFlashMaxTtl) * 0.3
        : 0;

    return {
      lowHpAlpha,
      hitFlashAlpha,
      hitFlashColor: this.selfDamageFlashColor,
      overdriveAlpha,
      overdriveColor,
      overdriveAccentColor,
      flowTunnelAlpha,
    };
  }

  public renderScreenVignette(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    self: PlayerNetState | null,
    nowMs: number
  ): void {
    const v = this.computeVignetteState(self, nowMs);
    if (
      v.lowHpAlpha <= 0.005 &&
      v.hitFlashAlpha <= 0.005 &&
      v.overdriveAlpha <= 0.005 &&
      v.flowTunnelAlpha <= 0.005
    ) {
      return;
    }

    const cx = width / 2;
    const cy = height / 2;
    const outerR = Math.hypot(cx, cy);
    const innerR = outerR * 0.56;

    const drawRadialGlow = (edgeColor: string, midColor: string): void => {
      ctx.save();
      const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
      grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      grad.addColorStop(0.7, midColor);
      grad.addColorStop(1, edgeColor);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    };

    if (v.flowTunnelAlpha > 0.005) {
      drawRadialGlow(
        `rgba(56, 189, 248, ${v.flowTunnelAlpha.toFixed(3)})`,
        `rgba(56, 189, 248, ${(v.flowTunnelAlpha * 0.25).toFixed(3)})`
      );
    }

    if (v.overdriveAlpha > 0.005) {
      drawRadialGlow(
        `${v.overdriveColor}${v.overdriveAlpha.toFixed(3)})`,
        `${v.overdriveAccentColor}${(v.overdriveAlpha * 0.32).toFixed(3)})`
      );
    }

    if (v.lowHpAlpha > 0.005) {
      drawRadialGlow(
        `rgba(255, 42, 85, ${v.lowHpAlpha.toFixed(3)})`,
        `rgba(255, 42, 85, ${(v.lowHpAlpha * 0.28).toFixed(3)})`
      );
    }

    if (v.hitFlashAlpha > 0.005) {
      const rgb =
        v.hitFlashColor === '#00a8ff' ? '0, 168, 255' : '255, 42, 85';
      drawRadialGlow(
        `rgba(${rgb}, ${v.hitFlashAlpha.toFixed(3)})`,
        `rgba(${rgb}, ${(v.hitFlashAlpha * 0.25).toFixed(3)})`
      );
    }
  }
}
