import type {
  MicroEventKind,
  PlayerNetState,
  RunPhase,
  WorldEvent,
  ZoneNetState,
} from '../../shared/types.js';
import {
  createVoiceOutput,
  createWhiteNoiseBuffer,
  safeDisconnect,
  scheduleNoise,
  scheduleTone,
} from './audioScheduler.js';
import * as patches from './soundPatches.js';
import type { SynthPatchVoice } from './soundPatches.js';

/** Ascending C-major pentatonic scale across ~2.5 octaves for addictive XP orb pickups. */
export const PENTATONIC_XP_FREQS: readonly number[] = [
  523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98,
  1760.0, 2093.0, 2349.32, 2637.02, 3135.96,
] as const;

export const XP_STREAK_WINDOW_MS = 920;
const MUTE_STORAGE_KEY = 'ta_audio_muted';
const MAX_AUDIO_DISTANCE = 1150;

export function getXpPickupFrequency(streak: number): number {
  const clamped = Math.max(
    0,
    Math.min(PENTATONIC_XP_FREQS.length - 1, Math.floor(streak))
  );
  return PENTATONIC_XP_FREQS[clamped];
}

export interface SpatialAudioParams {
  gain: number;
  pan: number;
}

export function computeSpatialAudioParams(
  eventX: number,
  eventY: number,
  listenerX: number,
  listenerY: number,
  maxDist: number = MAX_AUDIO_DISTANCE
): SpatialAudioParams {
  const dx = eventX - listenerX;
  const dy = eventY - listenerY;
  const dist = Math.hypot(dx, dy);
  if (dist >= maxDist) {
    return { gain: 0, pan: 0 };
  }
  const nearRadius = 150;
  let gain = 1;
  if (dist > nearRadius) {
    const t = (dist - nearRadius) / Math.max(1, maxDist - nearRadius);
    gain = Math.max(0, (1 - t) * (1 - t));
  }
  const pan = Math.max(-0.75, Math.min(0.75, dx / 520));
  return { gain, pan };
}

export interface SoundEngineOptions {
  createAudioContext?: () => AudioContext | null;
  nowMs?: () => number;
}

export interface AudioListenerContext {
  x: number;
  y: number;
  selfId: string | null;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private brightnessFilter: BiquadFilterNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private readonly createAudioContextFn: () => AudioContext | null;
  private readonly nowMsFn: () => number;

  private muted = false;
  private volume = 0.65;
  private flowIntensity = 0;
  private overdriveActive = false;

  // Dirty-tracking for AudioParams so 25 Hz syncWorldState skips redundant setTargetAtTime calls
  private lastBrightnessTarget: number | null = null;
  private lastMasterGainTarget: number | null = null;

  private xpStreak = 0;
  private lastXpPickupMs = -Infinity;
  private lastPlayedByCategory = new Map<string, number>();

  private seenBossTelegraphZoneIds = new Set<string>();
  private lastMicroAoeSoundAtMs = -Infinity;
  private readonly scratchActiveZoneIds = new Set<string>();
  private lastFlowTier = 0;
  private lastRunPhase: RunPhase | null = null;

  constructor(options: SoundEngineOptions = {}) {
    this.createAudioContextFn =
      options.createAudioContext ?? defaultCreateAudioContext;
    this.nowMsFn = options.nowMs ?? (() => performance.now());

    try {
      if (typeof localStorage !== 'undefined') {
        this.muted = localStorage.getItem(MUTE_STORAGE_KEY) === '1';
      }
    } catch {
      this.muted = false;
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
      }
    } catch {
      // Ignore storage errors
    }
    this.syncMasterGain();
  }

  public toggleMuted(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.unlock();
    }
    return this.muted;
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.syncMasterGain();
  }

  public getXpStreak(): number {
    return this.xpStreak;
  }

  public getFlowIntensity(): number {
    return this.flowIntensity;
  }

  public resetSessionState(): void {
    this.xpStreak = 0;
    this.lastXpPickupMs = -Infinity;
    this.seenBossTelegraphZoneIds.clear();
    this.lastFlowTier = 0;
    this.lastRunPhase = null;
    this.setFlowIntensity(0, false);
  }

  public destroy(): void {
    this.resetSessionState();
    this.lastPlayedByCategory.clear();
    safeDisconnect(this.masterGain);
    safeDisconnect(this.brightnessFilter);
    safeDisconnect(this.compressor);
    if (this.ctx && typeof this.ctx.close === 'function') {
      this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.masterGain = null;
    this.brightnessFilter = null;
    this.compressor = null;
    this.noiseBuffer = null;
    this.lastBrightnessTarget = null;
    this.lastMasterGainTarget = null;
  }

  /** Must be called from a user gesture (pointerdown / keydown) to satisfy browser autoplay policy. */
  public unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  public setFlowIntensity(intensity: number, overdriveActive: boolean): void {
    const nextIntensity = Math.max(0, Math.min(1, intensity));
    const stateUnchanged =
      Math.abs(nextIntensity - this.flowIntensity) < 1e-4 &&
      overdriveActive === this.overdriveActive;

    this.flowIntensity = nextIntensity;
    this.overdriveActive = overdriveActive;

    if (!this.ctx || !this.brightnessFilter) return;

    const targetFreq = overdriveActive
      ? 18500
      : 7600 + this.flowIntensity * 9400;

    if (
      stateUnchanged &&
      this.lastBrightnessTarget !== null &&
      Math.abs(targetFreq - this.lastBrightnessTarget) < 1e-2
    ) {
      return;
    }

    if (
      this.lastBrightnessTarget === null ||
      Math.abs(targetFreq - this.lastBrightnessTarget) >= 1e-2
    ) {
      this.brightnessFilter.frequency.setTargetAtTime(
        targetFreq,
        this.ctx.currentTime,
        0.12
      );
      this.lastBrightnessTarget = targetFreq;
    }
    this.syncMasterGain();
  }

  /** Tracks self flow tier-ups, boss telegraph zone spawns, and boss awakening transitions. */
  public syncWorldState(
    self: PlayerNetState | null,
    zones: readonly ZoneNetState[],
    runPhase: RunPhase | null,
    listener: AudioListenerContext
  ): void {
    if (self?.flow && !self.dead) {
      const overdrive = self.flow.overdriveRemaining > 0;
      this.setFlowIntensity(self.flow.audioIntensity, overdrive);
      if (self.flow.tier > this.lastFlowTier && self.flow.tier >= 2) {
        this.playFlowTierUp(self.flow.tier);
      }
      this.lastFlowTier = self.flow.tier;
    } else {
      this.setFlowIntensity(0, false);
      this.lastFlowTier = 0;
    }

    if (runPhase === 'BOSS_INCOMING' && this.lastRunPhase !== 'BOSS_INCOMING') {
      this.playBossTelegraph(1.0, 0, true);
    }
    this.lastRunPhase = runPhase;

    if (zones.length === 0 && this.seenBossTelegraphZoneIds.size === 0) {
      return;
    }

    this.scratchActiveZoneIds.clear();
    const nowMs = this.nowMsFn();
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (
        z.kind === 'HAZARD_ZONE' &&
        z.variant?.startsWith('BOSS_') &&
        z.variant !== 'BOSS_LABYRINTH_ARC' &&
        z.variant !== 'BOSS_LABYRINTH_WALL'
      ) {
        this.scratchActiveZoneIds.add(z.id);
        if (!this.seenBossTelegraphZoneIds.has(z.id)) {
          this.seenBossTelegraphZoneIds.add(z.id);
          if (z.variant === 'BOSS_MICRO_AOE') {
            if (nowMs - this.lastMicroAoeSoundAtMs < 120) continue;
            this.lastMicroAoeSoundAtMs = nowMs;
          }
          const spatial = computeSpatialAudioParams(
            z.x,
            z.y,
            listener.x,
            listener.y,
            1500
          );
          if (spatial.gain > 0.04) {
            this.playBossTelegraph(
              Math.max(0.45, spatial.gain),
              spatial.pan,
              z.variant === 'BOSS_VOID_PULSE' ||
                z.variant === 'BOSS_LABYRINTH_PULSE'
            );
          }
        }
      }
    }

    if (this.seenBossTelegraphZoneIds.size > 0) {
      for (const oldId of this.seenBossTelegraphZoneIds) {
        if (!this.scratchActiveZoneIds.has(oldId)) {
          this.seenBossTelegraphZoneIds.delete(oldId);
        }
      }
    }
    this.scratchActiveZoneIds.clear();
  }

  public processEvents(
    events: readonly WorldEvent[],
    listener: AudioListenerContext
  ): void {
    for (let i = 0; i < events.length; i++) {
      this.handleEvent(events[i], listener);
    }
  }

  public handleEvent(ev: WorldEvent, listener: AudioListenerContext): void {
    if (ev.type === 'micro_event') {
      if (ev.phase === 'STARTED') this.playMicroEventStart(ev.kind);
      else if (ev.phase === 'COMPLETED') this.playMicroEventComplete(ev.kind);
      else this.playMicroEventFail();
      return;
    }

    const isSelfInvolved =
      listener.selfId !== null &&
      (('playerId' in ev && ev.playerId === listener.selfId) ||
        ('sourceId' in ev && ev.sourceId === listener.selfId) ||
        ('targetId' in ev && ev.targetId === listener.selfId) ||
        ('killerId' in ev && ev.killerId === listener.selfId));

    const spatial = isSelfInvolved
      ? { gain: 1.0, pan: 0 }
      : computeSpatialAudioParams(ev.x, ev.y, listener.x, listener.y);

    if (spatial.gain <= 0.03) return;

    switch (ev.type) {
      case 'xp_pickup':
        if (listener.selfId && ev.playerId !== listener.selfId) return;
        this.playXpPickup(Boolean(ev.isCorpseOrb));
        break;

      case 'ability_cast': {
        const gain = isSelfInvolved ? 1.0 : spatial.gain * 0.45;
        if (ev.role === 'DD' && ev.slot === 1) this.playPlasmaSalvo(gain, spatial.pan);
        else if (ev.role === 'DD' && ev.slot === 2) this.playPhaseDash(gain, spatial.pan);
        else if (ev.role === 'TANK' && ev.slot === 1) this.playTankCleave(gain, spatial.pan);
        else if (ev.role === 'TANK' && ev.slot === 2) this.playTauntNova(gain, spatial.pan);
        else if (ev.role === 'HEAL' && ev.slot === 1) this.playHealBoltCast(gain, spatial.pan);
        else if (ev.role === 'HEAL' && ev.slot === 2) this.playOverchargeNova(gain, spatial.pan);
        break;
      }

      case 'zone_detonate':
        if (ev.kind === 'DD_SHADOW_MINE') {
          this.playShadowMineDetonation(spatial.gain, spatial.pan);
        } else if (ev.variant === 'BOSS_MICRO_AOE') {
          const nowMs = this.nowMsFn();
          if (nowMs - this.lastMicroAoeSoundAtMs >= 120) {
            this.lastMicroAoeSoundAtMs = nowMs;
            this.playEnemyHazardDetonation(Math.max(0.45, spatial.gain * 0.85), spatial.pan);
          }
        } else if (ev.variant?.startsWith('BOSS_')) {
          this.playBossSlamDetonation(
            Math.max(0.55, spatial.gain),
            spatial.pan,
            ev.variant === 'BOSS_VOID_PULSE' ||
              ev.variant === 'BOSS_LABYRINTH_PULSE'
          );
        } else {
          this.playEnemyHazardDetonation(spatial.gain * 0.75, spatial.pan);
        }
        break;

      case 'perk_fx': {
        const gain = isSelfInvolved ? 1.0 : spatial.gain * 0.6;
        if (ev.fxKind === 'EXECUTE_CRIT') this.playCritImpact(gain, spatial.pan);
        else if (ev.fxKind === 'SEISMIC_CLEAVE') this.playSeismicCleave(gain, spatial.pan);
        else if (ev.fxKind === 'OVERHEAL_BEAM') this.playHealChime(gain * 0.85, spatial.pan, true);
        else if (ev.fxKind === 'CHAIN_LIGHTNING') this.playChainLightning(gain * 0.8, spatial.pan);
        else if (ev.fxKind === 'AOE_SPLASH') this.playAoeSplash(gain * 0.8, spatial.pan);
        else if (ev.fxKind === 'THORNS_NOVA') this.playThornsNova(gain * 0.85, spatial.pan);
        break;
      }

      case 'heal':
        if (ev.effectiveHeal <= 0) return;
        this.playHealChime(isSelfInvolved ? 0.75 : spatial.gain * 0.3, spatial.pan, false);
        break;

      case 'damage':
        if (ev.absorbed > 0 && isSelfInvolved) this.playShieldBlock(0.75, spatial.pan);
        else if (listener.selfId && ev.targetId === listener.selfId && ev.amount > 0) this.playPlayerHit(0.8);
        else if (listener.selfId && ev.sourceId === listener.selfId && !ev.isProc) this.playEnemyHitTick(0.45, spatial.pan);
        break;

      case 'death':
        if (!ev.isPlayer) this.playEnemyDeath(isSelfInvolved ? 0.85 : spatial.gain * 0.35, spatial.pan);
        else if (listener.selfId && ev.targetId === listener.selfId) this.playPlayerDeath();
        break;

      case 'flow_overdrive':
        this.playOverdriveIgnite(ev.isTrinity, isSelfInvolved ? 1.0 : spatial.gain * 0.75);
        break;

      case 'projectile_spawn':
      case 'projectile_destroy':
        break;
    }
  }

  public playXpPickup(isCorpseOrb = false): number {
    const nowMs = this.nowMsFn();
    this.xpStreak =
      nowMs - this.lastXpPickupMs <= XP_STREAK_WINDOW_MS
        ? Math.min(PENTATONIC_XP_FREQS.length - 1, this.xpStreak + 1)
        : 0;
    this.lastXpPickupMs = nowMs;

    const baseFreq = getXpPickupFrequency(this.xpStreak);
    this.withVoice('xp_pickup', 28, 0, (v) =>
      patches.playXpPickupPatch(v, baseFreq, this.xpStreak, isCorpseOrb)
    );
    return baseFreq;
  }

  public playPlasmaSalvo(gainMul = 1, pan = 0): void {
    this.withVoice('plasma', 42, pan, (v) => patches.playPlasmaSalvoPatch(v, gainMul));
  }
  public playPhaseDash(gainMul = 1, pan = 0): void {
    this.withVoice('dash', 70, pan, (v) => patches.playPhaseDashPatch(v, gainMul));
  }
  public playShadowMineDetonation(gainMul = 1, pan = 0): void {
    this.withVoice('shadow_mine', 55, pan, (v) => patches.playShadowMineDetonationPatch(v, gainMul));
  }
  public playCritImpact(gainMul = 1, pan = 0): void {
    this.withVoice('crit', 45, pan, (v) => patches.playCritImpactPatch(v, gainMul));
  }
  public playSeismicCleave(gainMul = 1, pan = 0): void {
    this.withVoice('seismic', 70, pan, (v) => patches.playSeismicCleavePatch(v, gainMul));
  }
  public playTankCleave(gainMul = 1, pan = 0): void {
    this.withVoice('tank_cleave', 55, pan, (v) => patches.playTankCleavePatch(v, gainMul));
  }
  public playTauntNova(gainMul = 1, pan = 0): void {
    this.withVoice('taunt_nova', 80, pan, (v) => patches.playTauntNovaPatch(v, gainMul));
  }
  public playHealBoltCast(gainMul = 1, pan = 0): void {
    this.withVoice('heal_cast', 50, pan, (v) => patches.playHealBoltCastPatch(v, gainMul));
  }
  public playHealChime(gainMul = 1, pan = 0, radiant = false): void {
    this.withVoice('heal_chime', 75, pan, (v) => patches.playHealChimePatch(v, gainMul, radiant));
  }
  public playOverchargeNova(gainMul = 1, pan = 0): void {
    this.withVoice('overcharge_nova', 90, pan, (v) => patches.playOverchargeNovaPatch(v, gainMul));
  }
  public playBossTelegraph(gainMul = 1, pan = 0, isVoidPulse = false): void {
    this.withVoice('boss_telegraph', 220, pan, (v) => patches.playBossTelegraphPatch(v, gainMul, isVoidPulse));
  }
  public playBossSlamDetonation(gainMul = 1, pan = 0, isVoidPulse = false): void {
    this.withVoice('boss_slam', 120, pan, (v) => patches.playBossSlamDetonationPatch(v, gainMul, isVoidPulse));
  }
  public playEnemyHazardDetonation(gainMul = 1, pan = 0): void {
    this.withVoice('enemy_hazard', 70, pan, (v) => patches.playEnemyHazardDetonationPatch(v, gainMul));
  }
  public playChainLightning(gainMul = 1, pan = 0): void {
    this.withVoice('lightning', 50, pan, (v) => patches.playChainLightningPatch(v, gainMul));
  }
  public playAoeSplash(gainMul = 1, pan = 0): void {
    this.withVoice('aoe_splash', 55, pan, (v) => patches.playAoeSplashPatch(v, gainMul));
  }
  public playThornsNova(gainMul = 1, pan = 0): void {
    this.withVoice('thorns_nova', 70, pan, (v) => patches.playThornsNovaPatch(v, gainMul));
  }
  public playShieldBlock(gainMul = 1, pan = 0): void {
    this.withVoice('shield_block', 65, pan, (v) => patches.playShieldBlockPatch(v, gainMul));
  }
  public playEnemyHitTick(gainMul = 1, pan = 0): void {
    this.withVoice('hit_tick', 38, pan, (v) => patches.playEnemyHitTickPatch(v, gainMul));
  }
  public playEnemyDeath(gainMul = 1, pan = 0): void {
    this.withVoice('enemy_death', 48, pan, (v) => patches.playEnemyDeathPatch(v, gainMul));
  }
  public playPlayerHit(gainMul = 1): void {
    this.withVoice('player_hit', 100, 0, (v) => patches.playPlayerHitPatch(v, gainMul));
  }
  public playPlayerDeath(): void {
    this.withVoice('player_death', 250, 0, (v) => patches.playPlayerDeathPatch(v));
  }
  public playFlowTierUp(tier: number): void {
    this.withVoice('flow_tier', 150, 0, (v) => patches.playFlowTierUpPatch(v, tier));
  }
  public playOverdriveIgnite(isTrinity: boolean, gainMul = 1): void {
    this.withVoice('overdrive', 220, 0, (v) => patches.playOverdriveIgnitePatch(v, isTrinity, gainMul));
  }
  public playMicroEventStart(kind: MicroEventKind): void {
    this.withVoice('micro_event_start', 200, 0, (v) => patches.playMicroEventStartPatch(v, kind));
  }
  public playMicroEventComplete(kind: MicroEventKind): void {
    this.withVoice('micro_event_complete', 200, 0, (v) => patches.playMicroEventCompletePatch(v, kind));
  }
  public playMicroEventFail(): void {
    this.withVoice('micro_event_fail', 200, 0, (v) => patches.playMicroEventFailPatch(v));
  }

  private withVoice(
    category: string,
    minIntervalMs: number,
    pan: number,
    run: (voice: SynthPatchVoice) => void
  ): void {
    if (!this.canPlay(category, minIntervalMs)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const bus = createVoiceOutput(ctx, this.masterGain ?? ctx.destination, pan);
    const voice: SynthPatchVoice = {
      t: ctx.currentTime,
      flowIntensity: this.flowIntensity,
      overdriveActive: this.overdriveActive,
      tone: (params) => scheduleTone(ctx, bus, params),
      noise: (params) => {
        if (!this.noiseBuffer) {
          this.noiseBuffer = createWhiteNoiseBuffer(ctx);
        }
        scheduleNoise(ctx, bus, this.noiseBuffer, params);
      },
    };
    run(voice);
  }

  private canPlay(category: string, minIntervalMs: number): boolean {
    const nowMs = this.nowMsFn();
    const last = this.lastPlayedByCategory.get(category) ?? -Infinity;
    if (nowMs - last < minIntervalMs) {
      return false;
    }
    this.lastPlayedByCategory.set(category, nowMs);
    return true;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const ctx = this.createAudioContextFn();
    if (!ctx) return null;

    const masterGain = ctx.createGain();
    const brightnessFilter = ctx.createBiquadFilter();
    brightnessFilter.type = 'lowpass';
    const initialFreq = this.overdriveActive
      ? 18500
      : 7600 + this.flowIntensity * 9400;
    brightnessFilter.frequency.value = initialFreq;
    brightnessFilter.Q.value = 0.7;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.knee.value = 18;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.12;

    masterGain.connect(brightnessFilter);
    brightnessFilter.connect(compressor);
    compressor.connect(ctx.destination);

    this.ctx = ctx;
    this.masterGain = masterGain;
    this.brightnessFilter = brightnessFilter;
    this.compressor = compressor;
    this.lastBrightnessTarget = initialFreq;
    this.lastMasterGainTarget = null;
    this.syncMasterGain();
    return ctx;
  }

  private getReadyContext(): AudioContext | null {
    if (this.muted) return null;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state === 'suspended') {
      return null;
    }
    return ctx;
  }

  private syncMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const intensityLift =
      1 + this.flowIntensity * 0.15 + (this.overdriveActive ? 0.08 : 0);
    const target = this.muted ? 0 : Math.min(1, this.volume * intensityLift);
    if (
      this.lastMasterGainTarget !== null &&
      Math.abs(target - this.lastMasterGainTarget) < 1e-4
    ) {
      return;
    }
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.03);
    this.lastMasterGainTarget = target;
  }
}

function defaultCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    return new AudioCtx();
  } catch {
    return null;
  }
}
