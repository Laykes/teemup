import type {
  MicroEventKind,
  PlayerNetState,
  RunPhase,
  WorldEvent,
  ZoneNetState,
} from '../../shared/types.js';

/** Ascending C-major pentatonic scale across ~2.5 octaves for addictive XP orb pickups. */
export const PENTATONIC_XP_FREQS: readonly number[] = [
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.0,  // A5
  1046.5, // C6
  1174.66, // D6
  1318.51, // E6
  1567.98, // G6
  1760.0, // A6
  2093.0, // C7
  2349.32, // D7
  2637.02, // E7
  3135.96, // G7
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

  private xpStreak = 0;
  private lastXpPickupMs = -Infinity;
  private lastPlayedByCategory = new Map<string, number>();

  private seenBossTelegraphZoneIds = new Set<string>();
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

  /** Must be called from a user gesture (pointerdown / keydown) to satisfy browser autoplay policy. */
  public unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  public setFlowIntensity(intensity: number, overdriveActive: boolean): void {
    this.flowIntensity = Math.max(0, Math.min(1, intensity));
    this.overdriveActive = overdriveActive;

    if (this.ctx && this.brightnessFilter) {
      const now = this.ctx.currentTime;
      const targetFreq = overdriveActive
        ? 18500
        : 7600 + this.flowIntensity * 9400;
      this.brightnessFilter.frequency.setTargetAtTime(targetFreq, now, 0.12);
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

    // Detect newly spawned boss telegraph hazard zones for deep sub-bass braam
    const activeIds = new Set<string>();
    for (const z of zones) {
      activeIds.add(z.id);
      if (
        z.kind === 'HAZARD_ZONE' &&
        (z.variant === 'BOSS_HEAVY_CRUSH' || z.variant === 'BOSS_VOID_PULSE') &&
        !this.seenBossTelegraphZoneIds.has(z.id)
      ) {
        this.seenBossTelegraphZoneIds.add(z.id);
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
            z.variant === 'BOSS_VOID_PULSE'
          );
        }
      }
    }

    for (const oldId of this.seenBossTelegraphZoneIds) {
      if (!activeIds.has(oldId)) {
        this.seenBossTelegraphZoneIds.delete(oldId);
      }
    }
  }

  public processEvents(
    events: readonly WorldEvent[],
    listener: AudioListenerContext
  ): void {
    for (const ev of events) {
      this.handleEvent(ev, listener);
    }
  }

  public handleEvent(ev: WorldEvent, listener: AudioListenerContext): void {
    if (ev.type === 'micro_event') {
      if (ev.phase === 'STARTED') {
        this.playMicroEventStart(ev.kind);
      } else if (ev.phase === 'COMPLETED') {
        this.playMicroEventComplete(ev.kind);
      } else {
        this.playMicroEventFail();
      }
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
      case 'xp_pickup': {
        if (listener.selfId && ev.playerId !== listener.selfId) {
          // Only play subtle nearby ally pickups at very low gain; full pentatonic climb for self!
          return;
        }
        this.playXpPickup(Boolean(ev.isCorpseOrb));
        break;
      }

      case 'ability_cast': {
        const gain = isSelfInvolved ? 1.0 : spatial.gain * 0.45;
        if (ev.role === 'DD' && ev.slot === 1) {
          this.playPlasmaSalvo(gain, spatial.pan);
        } else if (ev.role === 'DD' && ev.slot === 2) {
          this.playPhaseDash(gain, spatial.pan);
        } else if (ev.role === 'TANK' && ev.slot === 1) {
          this.playTankCleave(gain, spatial.pan);
        } else if (ev.role === 'TANK' && ev.slot === 2) {
          this.playTauntNova(gain, spatial.pan);
        } else if (ev.role === 'HEAL' && ev.slot === 1) {
          this.playHealBoltCast(gain, spatial.pan);
        } else if (ev.role === 'HEAL' && ev.slot === 2) {
          this.playOverchargeNova(gain, spatial.pan);
        }
        break;
      }

      case 'zone_detonate': {
        if (ev.kind === 'DD_SHADOW_MINE') {
          this.playShadowMineDetonation(spatial.gain, spatial.pan);
        } else if (
          ev.variant === 'BOSS_HEAVY_CRUSH' ||
          ev.variant === 'BOSS_VOID_PULSE'
        ) {
          this.playBossSlamDetonation(
            Math.max(0.55, spatial.gain),
            spatial.pan,
            ev.variant === 'BOSS_VOID_PULSE'
          );
        } else {
          this.playEnemyHazardDetonation(spatial.gain * 0.75, spatial.pan);
        }
        break;
      }

      case 'perk_fx': {
        const gain = isSelfInvolved ? 1.0 : spatial.gain * 0.6;
        switch (ev.fxKind) {
          case 'EXECUTE_CRIT':
            this.playCritImpact(gain, spatial.pan);
            break;
          case 'SEISMIC_CLEAVE':
            this.playSeismicCleave(gain, spatial.pan);
            break;
          case 'OVERHEAL_BEAM':
            this.playHealChime(gain * 0.85, spatial.pan, true);
            break;
          case 'CHAIN_LIGHTNING':
            this.playChainLightning(gain * 0.8, spatial.pan);
            break;
          case 'AOE_SPLASH':
            this.playAoeSplash(gain * 0.8, spatial.pan);
            break;
          case 'THORNS_NOVA':
            this.playThornsNova(gain * 0.85, spatial.pan);
            break;
        }
        break;
      }

      case 'heal': {
        if (ev.effectiveHeal <= 0) return;
        const gain = isSelfInvolved ? 0.75 : spatial.gain * 0.3;
        this.playHealChime(gain, spatial.pan, false);
        break;
      }

      case 'damage': {
        if (ev.absorbed > 0 && isSelfInvolved) {
          this.playShieldBlock(0.75, spatial.pan);
        } else if (listener.selfId && ev.targetId === listener.selfId && ev.amount > 0) {
          this.playPlayerHit(0.8);
        } else if (listener.selfId && ev.sourceId === listener.selfId && !ev.isProc) {
          this.playEnemyHitTick(0.45, spatial.pan);
        }
        break;
      }

      case 'death': {
        if (!ev.isPlayer) {
          const gain = isSelfInvolved ? 0.85 : spatial.gain * 0.35;
          this.playEnemyDeath(gain, spatial.pan);
        } else if (listener.selfId && ev.targetId === listener.selfId) {
          this.playPlayerDeath();
        }
        break;
      }

      case 'flow_overdrive': {
        this.playOverdriveIgnite(ev.isTrinity, isSelfInvolved ? 1.0 : spatial.gain * 0.75);
        break;
      }

      case 'projectile_spawn':
      case 'projectile_destroy':
        break;
    }
  }

  public playXpPickup(isCorpseOrb = false): number {
    const nowMs = this.nowMsFn();
    if (nowMs - this.lastXpPickupMs <= XP_STREAK_WINDOW_MS) {
      this.xpStreak = Math.min(PENTATONIC_XP_FREQS.length - 1, this.xpStreak + 1);
    } else {
      this.xpStreak = 0;
    }
    this.lastXpPickupMs = nowMs;

    const baseFreq = getXpPickupFrequency(this.xpStreak);
    if (!this.canPlay('xp_pickup', 28)) return baseFreq;

    const ctx = this.getReadyContext();
    if (!ctx) return baseFreq;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, 0);

    if (isCorpseOrb) {
      // Triumphant 3-note ascending golden recovery chime
      const chord = [523.25, 659.25, 1046.5];
      chord.forEach((freq, idx) => {
        const start = t + idx * 0.045;
        this.scheduleTone(ctx, bus, {
          type: 'triangle',
          freqStart: freq,
          freqEnd: freq * 1.015,
          gainPeak: 0.2,
          attack: 0.006,
          duration: 0.24,
          startTime: start,
        });
      });
      return baseFreq;
    }

    const intensityBoost = 1 + this.flowIntensity * 0.22;
    this.scheduleTone(ctx, bus, {
      type: 'sine',
      freqStart: baseFreq,
      freqEnd: baseFreq * 1.025,
      gainPeak: 0.17 * intensityBoost,
      attack: 0.004,
      duration: 0.13,
      startTime: t,
    });

    // Sparkling harmonic overtone at higher vacuum streaks or high Flow
    if (this.xpStreak >= 4 || this.flowIntensity >= 0.45) {
      this.scheduleTone(ctx, bus, {
        type: 'triangle',
        freqStart: baseFreq * 2,
        freqEnd: baseFreq * 2.02,
        gainPeak: 0.065 * intensityBoost,
        attack: 0.004,
        duration: 0.09,
        startTime: t + 0.008,
      });
    }

    return baseFreq;
  }

  public playPlasmaSalvo(gainMul = 1, pan = 0): void {
    if (!this.canPlay('plasma', 42)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);
    const pitchBoost = 1 + this.flowIntensity * 0.14 + (this.overdriveActive ? 0.08 : 0);
    const jitter = 0.96 + Math.random() * 0.08;

    this.scheduleTone(ctx, bus, {
      type: 'sawtooth',
      freqStart: 690 * pitchBoost * jitter,
      freqEnd: 175 * jitter,
      gainPeak: 0.13 * gainMul,
      attack: 0.003,
      duration: 0.075,
      startTime: t,
      filterFreq: 2600 + this.flowIntensity * 1400,
    });

    this.scheduleTone(ctx, bus, {
      type: 'triangle',
      freqStart: 320 * pitchBoost,
      freqEnd: 95,
      gainPeak: 0.1 * gainMul,
      attack: 0.002,
      duration: 0.06,
      startTime: t,
    });
  }

  public playPhaseDash(gainMul = 1, pan = 0): void {
    if (!this.canPlay('dash', 70)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);
    this.scheduleNoise(ctx, bus, {
      filterType: 'bandpass',
      freqStart: 420,
      freqEnd: 2400,
      q: 2.2,
      gainPeak: 0.18 * gainMul,
      duration: 0.18,
      startTime: t,
    });
    this.scheduleTone(ctx, bus, {
      type: 'sine',
      freqStart: 240,
      freqEnd: 620,
      gainPeak: 0.12 * gainMul,
      attack: 0.008,
      duration: 0.15,
      startTime: t,
    });
  }

  public playShadowMineDetonation(gainMul = 1, pan = 0): void {
    if (!this.canPlay('shadow_mine', 55)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);

    // Punchy sub boom
    this.scheduleTone(ctx, bus, {
      type: 'sine',
      freqStart: 145,
      freqEnd: 32,
      gainPeak: 0.34 * gainMul,
      attack: 0.004,
      duration: 0.3,
      startTime: t,
    });
    // Filtered blast noise
    this.scheduleNoise(ctx, bus, {
      filterType: 'lowpass',
      freqStart: 1900,
      freqEnd: 240,
      q: 1.4,
      gainPeak: 0.24 * gainMul,
      duration: 0.26,
      startTime: t,
    });
    // Cyan plasma crackle
    this.scheduleTone(ctx, bus, {
      type: 'square',
      freqStart: 880,
      freqEnd: 220,
      gainPeak: 0.07 * gainMul,
      attack: 0.003,
      duration: 0.11,
      startTime: t,
      filterFreq: 2200,
    });
  }

  public playCritImpact(gainMul = 1, pan = 0): void {
    if (!this.canPlay('crit', 45)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);

    // Sharp metallic crystalline crit ping
    this.scheduleTone(ctx, bus, {
      type: 'triangle',
      freqStart: 1320,
      freqEnd: 1760,
      gainPeak: 0.2 * gainMul,
      attack: 0.002,
      duration: 0.16,
      startTime: t,
    });
    this.scheduleTone(ctx, bus, {
      type: 'sine',
      freqStart: 1980,
      freqEnd: 2640,
      gainPeak: 0.12 * gainMul,
      attack: 0.002,
      duration: 0.14,
      startTime: t + 0.012,
    });
    // Tight punchy sub kick
    this.scheduleTone(ctx, bus, {
      type: 'sine',
      freqStart: 170,
      freqEnd: 48,
      gainPeak: 0.24 * gainMul,
      attack: 0.002,
      duration: 0.13,
      startTime: t,
    });
  }

  public playSeismicCleave(gainMul = 1, pan = 0): void {
    if (!this.canPlay('seismic', 70)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);

    // Deep tectonic earth slam
    this.scheduleTone(ctx, bus, {
      type: 'sine',
      freqStart: 118,
      freqEnd: 26,
      gainPeak: 0.36 * gainMul,
      attack: 0.004,
      duration: 0.36,
      startTime: t,
    });
    this.scheduleTone(ctx, bus, {
      type: 'sawtooth',
      freqStart: 165,
      freqEnd: 42,
      gainPeak: 0.16 * gainMul,
      attack: 0.004,
      duration: 0.24,
      startTime: t,
      filterFreq: 520,
    });
    this.scheduleNoise(ctx, bus, {
      filterType: 'lowpass',
      freqStart: 1200,
      freqEnd: 180,
      q: 1.8,
      gainPeak: 0.22 * gainMul,
      duration: 0.3,
      startTime: t,
    });
  }

  public playTankCleave(gainMul = 1, pan = 0): void {
    if (!this.canPlay('tank_cleave', 55)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);
    this.scheduleTone(ctx, bus, {
      type: 'triangle',
      freqStart: 185,
      freqEnd: 58,
      gainPeak: 0.22 * gainMul,
      attack: 0.004,
      duration: 0.14,
      startTime: t,
    });
    this.scheduleNoise(ctx, bus, {
      filterType: 'bandpass',
      freqStart: 900,
      freqEnd: 280,
      q: 1.5,
      gainPeak: 0.12 * gainMul,
      duration: 0.11,
      startTime: t,
    });
  }

  public playTauntNova(gainMul = 1, pan = 0): void {
    if (!this.canPlay('taunt_nova', 80)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);
    // Magnetic implosion pull + metallic shield lock ring
    this.scheduleTone(ctx, bus, {
      type: 'sawtooth',
      freqStart: 280,
      freqEnd: 92,
      gainPeak: 0.18 * gainMul,
      attack: 0.01,
      duration: 0.26,
      startTime: t,
      filterFreq: 950,
    });
    this.scheduleTone(ctx, bus, {
      type: 'triangle',
      freqStart: 440,
      freqEnd: 660,
      gainPeak: 0.13 * gainMul,
      attack: 0.015,
      duration: 0.22,
      startTime: t + 0.05,
    });
  }

  public playHealBoltCast(gainMul = 1, pan = 0): void {
    if (!this.canPlay('heal_cast', 50)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);
    this.scheduleTone(ctx, bus, {
      type: 'sine',
      freqStart: 620,
      freqEnd: 880,
      gainPeak: 0.11 * gainMul,
      attack: 0.004,
      duration: 0.09,
      startTime: t,
    });
  }

  public playHealChime(gainMul = 1, pan = 0, radiant = false): void {
    if (!this.canPlay('heal_chime', 75)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);
    const notes = radiant ? [659.25, 987.77, 1318.51] : [587.33, 880.0];
    notes.forEach((freq, idx) => {
      this.scheduleTone(ctx, bus, {
        type: 'sine',
        freqStart: freq,
        freqEnd: freq * 1.01,
        gainPeak: (radiant ? 0.12 : 0.11) * gainMul,
        attack: 0.008,
        duration: radiant ? 0.26 : 0.2,
        startTime: t + idx * 0.032,
      });
    });
  }

  public playOverchargeNova(gainMul = 1, pan = 0): void {
    if (!this.canPlay('overcharge_nova', 90)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((freq, idx) => {
      this.scheduleTone(ctx, bus, {
        type: 'triangle',
        freqStart: freq,
        freqEnd: freq * 1.02,
        gainPeak: 0.12 * gainMul,
        attack: 0.01,
        duration: 0.3,
        startTime: t + idx * 0.028,
      });
    });
  }

  public playBossTelegraph(
    gainMul = 1,
    pan = 0,
    isVoidPulse = false
  ): void {
    if (!this.canPlay('boss_telegraph', 220)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);
    const dur = isVoidPulse ? 1.05 : 0.82;

    // Deep ominous sub-bass swell
    this.scheduleTone(ctx, bus, {
      type: 'sine',
      freqStart: isVoidPulse ? 48 : 56,
      freqEnd: isVoidPulse ? 28 : 34,
      gainPeak: 0.36 * gainMul,
      attack: 0.09,
      duration: dur,
      startTime: t,
    });
    // Detuned cinematic braam saws through dark lowpass
    this.scheduleTone(ctx, bus, {
      type: 'sawtooth',
      freqStart: 62,
      freqEnd: 38,
      gainPeak: 0.15 * gainMul,
      attack: 0.08,
      duration: dur,
      startTime: t,
      filterFreq: 310,
    });
    this.scheduleTone(ctx, bus, {
      type: 'sawtooth',
      freqStart: 63.4,
      freqEnd: 38.9,
      gainPeak: 0.13 * gainMul,
      attack: 0.08,
      duration: dur,
      startTime: t,
      filterFreq: 290,
    });
  }

  public playBossSlamDetonation(
    gainMul = 1,
    pan = 0,
    isVoidPulse = false
  ): void {
    if (!this.canPlay('boss_slam', 120)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);
    this.scheduleTone(ctx, bus, {
      type: 'sine',
      freqStart: isVoidPulse ? 95 : 110,
      freqEnd: 22,
      gainPeak: 0.42 * gainMul,
      attack: 0.004,
      duration: 0.48,
      startTime: t,
    });
    this.scheduleNoise(ctx, bus, {
      filterType: 'lowpass',
      freqStart: 1350,
      freqEnd: 130,
      q: 1.3,
      gainPeak: 0.28 * gainMul,
      duration: 0.44,
      startTime: t,
    });
  }

  public playEnemyHazardDetonation(gainMul = 1, pan = 0): void {
    if (!this.canPlay('enemy_hazard', 70)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);
    this.scheduleTone(ctx, bus, {
      type: 'triangle',
      freqStart: 130,
      freqEnd: 42,
      gainPeak: 0.2 * gainMul,
      attack: 0.004,
      duration: 0.2,
      startTime: t,
    });
    this.scheduleNoise(ctx, bus, {
      filterType: 'lowpass',
      freqStart: 950,
      freqEnd: 180,
      q: 1.0,
      gainPeak: 0.14 * gainMul,
      duration: 0.18,
      startTime: t,
    });
  }

  public playChainLightning(gainMul = 1, pan = 0): void {
    if (!this.canPlay('lightning', 50)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);
    this.scheduleNoise(ctx, bus, {
      filterType: 'highpass',
      freqStart: 2200,
      freqEnd: 4800,
      q: 2.0,
      gainPeak: 0.14 * gainMul,
      duration: 0.09,
      startTime: t,
    });
    this.scheduleTone(ctx, bus, {
      type: 'sawtooth',
      freqStart: 1450,
      freqEnd: 520,
      gainPeak: 0.08 * gainMul,
      attack: 0.002,
      duration: 0.085,
      startTime: t,
    });
  }

  public playAoeSplash(gainMul = 1, pan = 0): void {
    if (!this.canPlay('aoe_splash', 55)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);
    this.scheduleTone(ctx, bus, {
      type: 'triangle',
      freqStart: 360,
      freqEnd: 95,
      gainPeak: 0.16 * gainMul,
      attack: 0.003,
      duration: 0.14,
      startTime: t,
    });
  }

  public playThornsNova(gainMul = 1, pan = 0): void {
    if (!this.canPlay('thorns_nova', 70)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);
    this.scheduleTone(ctx, bus, {
      type: 'sawtooth',
      freqStart: 520,
      freqEnd: 180,
      gainPeak: 0.15 * gainMul,
      attack: 0.003,
      duration: 0.18,
      startTime: t,
      filterFreq: 1900,
    });
  }

  public playShieldBlock(gainMul = 1, pan = 0): void {
    if (!this.canPlay('shield_block', 65)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);
    this.scheduleTone(ctx, bus, {
      type: 'triangle',
      freqStart: 740,
      freqEnd: 520,
      gainPeak: 0.16 * gainMul,
      attack: 0.002,
      duration: 0.12,
      startTime: t,
    });
  }

  public playEnemyHitTick(gainMul = 1, pan = 0): void {
    if (!this.canPlay('hit_tick', 38)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);
    const pitch = 220 + this.flowIntensity * 90 + Math.random() * 35;
    this.scheduleTone(ctx, bus, {
      type: 'triangle',
      freqStart: pitch,
      freqEnd: pitch * 0.55,
      gainPeak: 0.09 * gainMul,
      attack: 0.002,
      duration: 0.045,
      startTime: t,
    });
  }

  public playEnemyDeath(gainMul = 1, pan = 0): void {
    if (!this.canPlay('enemy_death', 48)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, pan);
    const bright = 1 + this.flowIntensity * 0.35;
    this.scheduleTone(ctx, bus, {
      type: 'triangle',
      freqStart: 310 * bright,
      freqEnd: 78,
      gainPeak: 0.16 * gainMul,
      attack: 0.003,
      duration: 0.12,
      startTime: t,
    });
    this.scheduleNoise(ctx, bus, {
      filterType: 'bandpass',
      freqStart: 1400 * bright,
      freqEnd: 420,
      q: 1.2,
      gainPeak: 0.1 * gainMul,
      duration: 0.09,
      startTime: t,
    });
  }

  public playPlayerHit(gainMul = 1): void {
    if (!this.canPlay('player_hit', 100)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, 0);
    this.scheduleTone(ctx, bus, {
      type: 'sawtooth',
      freqStart: 155,
      freqEnd: 55,
      gainPeak: 0.22 * gainMul,
      attack: 0.003,
      duration: 0.14,
      startTime: t,
      filterFreq: 680,
    });
  }

  public playPlayerDeath(): void {
    if (!this.canPlay('player_death', 250)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, 0);
    this.scheduleTone(ctx, bus, {
      type: 'sawtooth',
      freqStart: 240,
      freqEnd: 38,
      gainPeak: 0.28,
      attack: 0.01,
      duration: 0.52,
      startTime: t,
      filterFreq: 900,
    });
  }

  public playFlowTierUp(tier: number): void {
    if (!this.canPlay('flow_tier', 150)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, 0);
    const notes = tier >= 3 ? [659.25, 987.77, 1318.51] : [523.25, 783.99];
    notes.forEach((freq, idx) => {
      this.scheduleTone(ctx, bus, {
        type: 'triangle',
        freqStart: freq,
        freqEnd: freq * 1.015,
        gainPeak: 0.14,
        attack: 0.006,
        duration: 0.2,
        startTime: t + idx * 0.045,
      });
    });
  }

  public playOverdriveIgnite(isTrinity: boolean, gainMul = 1): void {
    if (!this.canPlay('overdrive', 220)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, 0);

    // Deep sub ignition hit
    this.scheduleTone(ctx, bus, {
      type: 'sine',
      freqStart: 130,
      freqEnd: 38,
      gainPeak: 0.34 * gainMul,
      attack: 0.005,
      duration: 0.38,
      startTime: t,
    });

    // Exhilarating ascending neon chord (Trinity adds octave brilliance!)
    const chord = isTrinity
      ? [392.0, 523.25, 659.25, 783.99, 1046.5, 1318.51]
      : [440.0, 554.37, 659.25, 880.0];
    chord.forEach((freq, idx) => {
      this.scheduleTone(ctx, bus, {
        type: isTrinity ? 'sawtooth' : 'triangle',
        freqStart: freq,
        freqEnd: freq * 1.01,
        gainPeak: (isTrinity ? 0.11 : 0.13) * gainMul,
        attack: 0.012,
        duration: isTrinity ? 0.55 : 0.42,
        startTime: t + idx * 0.036,
        filterFreq: isTrinity ? 3600 : 2800,
      });
    });
  }

  public playMicroEventStart(kind: MicroEventKind): void {
    if (!this.canPlay('micro_event_start', 200)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, 0);

    if (kind === 'RIFT_RUNNER') {
      // Shimmering crystalline loot-goblin sparkle arpeggio
      const notes = [880.0, 1174.66, 1567.98, 2093.0];
      notes.forEach((freq, idx) => {
        this.scheduleTone(ctx, bus, {
          type: 'triangle',
          freqStart: freq,
          freqEnd: freq * 1.04,
          gainPeak: 0.16,
          attack: 0.005,
          duration: 0.22,
          startTime: t + idx * 0.055,
        });
      });
      return;
    }

    if (kind === 'SWARM_FRENZY') {
      // High-energy urgent double synth pulse for 2x XP carnage
      this.scheduleTone(ctx, bus, {
        type: 'sawtooth',
        freqStart: 220,
        freqEnd: 440,
        gainPeak: 0.18,
        attack: 0.01,
        duration: 0.24,
        startTime: t,
        filterFreq: 1800,
      });
      this.scheduleTone(ctx, bus, {
        type: 'sawtooth',
        freqStart: 330,
        freqEnd: 660,
        gainPeak: 0.18,
        attack: 0.01,
        duration: 0.3,
        startTime: t + 0.14,
        filterFreq: 2400,
      });
      return;
    }

    // OVERCHARGE_SHRINE: resonant neon beacon power-up chord
    const notes = [261.63, 392.0, 523.25, 783.99];
    notes.forEach((freq, idx) => {
      this.scheduleTone(ctx, bus, {
        type: 'sine',
        freqStart: freq * 0.96,
        freqEnd: freq * 1.02,
        gainPeak: 0.16,
        attack: 0.02,
        duration: 0.45,
        startTime: t + idx * 0.04,
      });
    });
  }

  public playMicroEventComplete(kind: MicroEventKind): void {
    if (!this.canPlay('micro_event_complete', 200)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, 0);

    // Celebratory sub impact + ascending triumphant fanfare
    this.scheduleTone(ctx, bus, {
      type: 'sine',
      freqStart: 135,
      freqEnd: 44,
      gainPeak: 0.3,
      attack: 0.005,
      duration: 0.34,
      startTime: t,
    });
    const chord =
      kind === 'OVERCHARGE_SHRINE'
        ? [523.25, 659.25, 783.99, 1046.5, 1318.51]
        : [587.33, 739.99, 880.0, 1174.66];
    chord.forEach((freq, idx) => {
      this.scheduleTone(ctx, bus, {
        type: 'triangle',
        freqStart: freq,
        freqEnd: freq * 1.015,
        gainPeak: 0.16,
        attack: 0.008,
        duration: 0.42,
        startTime: t + idx * 0.045,
      });
    });
  }

  public playMicroEventFail(): void {
    if (!this.canPlay('micro_event_fail', 200)) return;
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const t = ctx.currentTime;
    const bus = this.createVoiceOutput(ctx, 0);
    this.scheduleTone(ctx, bus, {
      type: 'triangle',
      freqStart: 392,
      freqEnd: 175,
      gainPeak: 0.18,
      attack: 0.01,
      duration: 0.42,
      startTime: t,
    });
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
    brightnessFilter.frequency.value = 7600 + this.flowIntensity * 9400;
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
    const intensityLift = 1 + this.flowIntensity * 0.15 + (this.overdriveActive ? 0.08 : 0);
    const target = this.muted ? 0 : Math.min(1, this.volume * intensityLift);
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.03);
  }

  private createVoiceOutput(ctx: AudioContext, pan: number): AudioNode {
    const dest = this.masterGain ?? ctx.destination;
    if (typeof ctx.createStereoPanner === 'function' && Math.abs(pan) > 0.02) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      panner.connect(dest);
      return panner;
    }
    return dest;
  }

  private scheduleTone(
    ctx: AudioContext,
    dest: AudioNode,
    params: {
      type: OscillatorType;
      freqStart: number;
      freqEnd: number;
      gainPeak: number;
      attack: number;
      duration: number;
      startTime: number;
      filterFreq?: number;
    }
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = params.type;

    const startFreq = Math.max(20, params.freqStart);
    const endFreq = Math.max(20, params.freqEnd);
    osc.frequency.setValueAtTime(startFreq, params.startTime);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(
        endFreq,
        params.startTime + params.duration
      );
    }

    const peak = Math.max(0.001, params.gainPeak);
    gain.gain.setValueAtTime(0.0001, params.startTime);
    gain.gain.linearRampToValueAtTime(peak, params.startTime + params.attack);
    gain.gain.exponentialRampToValueAtTime(
      0.0001,
      params.startTime + params.duration
    );

    if (params.filterFreq) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(params.filterFreq, params.startTime);
      osc.connect(filter);
      filter.connect(gain);
    } else {
      osc.connect(gain);
    }

    gain.connect(dest);
    osc.start(params.startTime);
    osc.stop(params.startTime + params.duration + 0.02);
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer | null {
    if (this.noiseBuffer) return this.noiseBuffer;
    if (typeof ctx.createBuffer !== 'function') return null;
    const sampleRate = ctx.sampleRate || 44100;
    const length = Math.floor(sampleRate * 0.6);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  private scheduleNoise(
    ctx: AudioContext,
    dest: AudioNode,
    params: {
      filterType: BiquadFilterType;
      freqStart: number;
      freqEnd: number;
      q: number;
      gainPeak: number;
      duration: number;
      startTime: number;
    }
  ): void {
    const buffer = this.getNoiseBuffer(ctx);
    if (!buffer || typeof ctx.createBufferSource !== 'function') return;

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = params.filterType;
    filter.Q.value = params.q;
    filter.frequency.setValueAtTime(Math.max(40, params.freqStart), params.startTime);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(40, params.freqEnd),
      params.startTime + params.duration
    );

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0.001, params.gainPeak), params.startTime);
    gain.gain.exponentialRampToValueAtTime(
      0.0001,
      params.startTime + params.duration
    );

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.start(params.startTime);
    src.stop(params.startTime + params.duration + 0.02);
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
