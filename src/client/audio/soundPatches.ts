import type { MicroEventKind } from '../../shared/types.js';

export interface ToneScheduleParams {
  type: OscillatorType;
  freqStart: number;
  freqEnd: number;
  gainPeak: number;
  attack: number;
  duration: number;
  startTime: number;
  filterFreq?: number;
}

export interface NoiseScheduleParams {
  filterType: BiquadFilterType;
  freqStart: number;
  freqEnd: number;
  q: number;
  gainPeak: number;
  duration: number;
  startTime: number;
}

export interface SynthPatchVoice {
  readonly t: number;
  readonly flowIntensity: number;
  readonly overdriveActive: boolean;
  tone(params: ToneScheduleParams): void;
  noise(params: NoiseScheduleParams): void;
}

function scheduleChord(
  v: SynthPatchVoice,
  notes: readonly number[],
  opts: {
    type: OscillatorType;
    startMul?: number;
    endMul: number;
    gainPeak: number;
    attack: number;
    duration: number;
    stepSec: number;
    filterFreq?: number;
  }
): void {
  const startMul = opts.startMul ?? 1;
  for (let idx = 0; idx < notes.length; idx++) {
    const freq = notes[idx];
    v.tone({
      type: opts.type,
      freqStart: freq * startMul,
      freqEnd: freq * opts.endMul,
      gainPeak: opts.gainPeak,
      attack: opts.attack,
      duration: opts.duration,
      startTime: v.t + idx * opts.stepSec,
      filterFreq: opts.filterFreq,
    });
  }
}

export function playXpPickupPatch(
  v: SynthPatchVoice,
  baseFreq: number,
  xpStreak: number,
  isCorpseOrb: boolean
): void {
  if (isCorpseOrb) {
    scheduleChord(v, [523.25, 659.25, 1046.5], {
      type: 'triangle',
      endMul: 1.015,
      gainPeak: 0.2,
      attack: 0.006,
      duration: 0.24,
      stepSec: 0.045,
    });
    return;
  }

  const intensityBoost = 1 + v.flowIntensity * 0.22;
  v.tone({
    type: 'sine',
    freqStart: baseFreq,
    freqEnd: baseFreq * 1.025,
    gainPeak: 0.17 * intensityBoost,
    attack: 0.004,
    duration: 0.13,
    startTime: v.t,
  });

  if (xpStreak >= 4 || v.flowIntensity >= 0.45) {
    v.tone({
      type: 'triangle',
      freqStart: baseFreq * 2,
      freqEnd: baseFreq * 2.02,
      gainPeak: 0.065 * intensityBoost,
      attack: 0.004,
      duration: 0.09,
      startTime: v.t + 0.008,
    });
  }
}

export function playPlasmaSalvoPatch(v: SynthPatchVoice, gainMul: number): void {
  const pitchBoost =
    1 + v.flowIntensity * 0.14 + (v.overdriveActive ? 0.08 : 0);
  const jitter = 0.96 + Math.random() * 0.08;
  v.tone({
    type: 'sawtooth',
    freqStart: 690 * pitchBoost * jitter,
    freqEnd: 175 * jitter,
    gainPeak: 0.13 * gainMul,
    attack: 0.003,
    duration: 0.075,
    startTime: v.t,
    filterFreq: 2600 + v.flowIntensity * 1400,
  });
  v.tone({
    type: 'triangle',
    freqStart: 320 * pitchBoost,
    freqEnd: 95,
    gainPeak: 0.1 * gainMul,
    attack: 0.002,
    duration: 0.06,
    startTime: v.t,
  });
}

export function playPhaseDashPatch(v: SynthPatchVoice, gainMul: number): void {
  v.noise({
    filterType: 'bandpass',
    freqStart: 420,
    freqEnd: 2400,
    q: 2.2,
    gainPeak: 0.18 * gainMul,
    duration: 0.18,
    startTime: v.t,
  });
  v.tone({
    type: 'sine',
    freqStart: 240,
    freqEnd: 620,
    gainPeak: 0.12 * gainMul,
    attack: 0.008,
    duration: 0.15,
    startTime: v.t,
  });
}

export function playShadowMineDetonationPatch(
  v: SynthPatchVoice,
  gainMul: number
): void {
  v.tone({
    type: 'sine',
    freqStart: 145,
    freqEnd: 32,
    gainPeak: 0.34 * gainMul,
    attack: 0.004,
    duration: 0.3,
    startTime: v.t,
  });
  v.noise({
    filterType: 'lowpass',
    freqStart: 1900,
    freqEnd: 240,
    q: 1.4,
    gainPeak: 0.24 * gainMul,
    duration: 0.26,
    startTime: v.t,
  });
  v.tone({
    type: 'square',
    freqStart: 880,
    freqEnd: 220,
    gainPeak: 0.07 * gainMul,
    attack: 0.003,
    duration: 0.11,
    startTime: v.t,
    filterFreq: 2200,
  });
}

export function playCritImpactPatch(v: SynthPatchVoice, gainMul: number): void {
  v.tone({
    type: 'triangle',
    freqStart: 1320,
    freqEnd: 1760,
    gainPeak: 0.2 * gainMul,
    attack: 0.002,
    duration: 0.16,
    startTime: v.t,
  });
  v.tone({
    type: 'sine',
    freqStart: 1980,
    freqEnd: 2640,
    gainPeak: 0.12 * gainMul,
    attack: 0.002,
    duration: 0.14,
    startTime: v.t + 0.012,
  });
  v.tone({
    type: 'sine',
    freqStart: 170,
    freqEnd: 48,
    gainPeak: 0.24 * gainMul,
    attack: 0.002,
    duration: 0.13,
    startTime: v.t,
  });
}

export function playSeismicCleavePatch(
  v: SynthPatchVoice,
  gainMul: number
): void {
  v.tone({
    type: 'sine',
    freqStart: 118,
    freqEnd: 26,
    gainPeak: 0.36 * gainMul,
    attack: 0.004,
    duration: 0.36,
    startTime: v.t,
  });
  v.tone({
    type: 'sawtooth',
    freqStart: 165,
    freqEnd: 42,
    gainPeak: 0.16 * gainMul,
    attack: 0.004,
    duration: 0.24,
    startTime: v.t,
    filterFreq: 520,
  });
  v.noise({
    filterType: 'lowpass',
    freqStart: 1200,
    freqEnd: 180,
    q: 1.8,
    gainPeak: 0.22 * gainMul,
    duration: 0.3,
    startTime: v.t,
  });
}

export function playTankCleavePatch(v: SynthPatchVoice, gainMul: number): void {
  v.tone({
    type: 'triangle',
    freqStart: 185,
    freqEnd: 58,
    gainPeak: 0.22 * gainMul,
    attack: 0.004,
    duration: 0.14,
    startTime: v.t,
  });
  v.noise({
    filterType: 'bandpass',
    freqStart: 900,
    freqEnd: 280,
    q: 1.5,
    gainPeak: 0.12 * gainMul,
    duration: 0.11,
    startTime: v.t,
  });
}

export function playTauntNovaPatch(v: SynthPatchVoice, gainMul: number): void {
  v.tone({
    type: 'sawtooth',
    freqStart: 280,
    freqEnd: 92,
    gainPeak: 0.18 * gainMul,
    attack: 0.01,
    duration: 0.26,
    startTime: v.t,
    filterFreq: 950,
  });
  v.tone({
    type: 'triangle',
    freqStart: 440,
    freqEnd: 660,
    gainPeak: 0.13 * gainMul,
    attack: 0.015,
    duration: 0.22,
    startTime: v.t + 0.05,
  });
}

export function playHealBoltCastPatch(
  v: SynthPatchVoice,
  gainMul: number
): void {
  v.tone({
    type: 'sine',
    freqStart: 620,
    freqEnd: 880,
    gainPeak: 0.11 * gainMul,
    attack: 0.004,
    duration: 0.09,
    startTime: v.t,
  });
}

export function playHealChimePatch(
  v: SynthPatchVoice,
  gainMul: number,
  radiant: boolean
): void {
  scheduleChord(
    v,
    radiant ? [659.25, 987.77, 1318.51] : [587.33, 880.0],
    {
      type: 'sine',
      endMul: 1.01,
      gainPeak: (radiant ? 0.12 : 0.11) * gainMul,
      attack: 0.008,
      duration: radiant ? 0.26 : 0.2,
      stepSec: 0.032,
    }
  );
}

export function playOverchargeNovaPatch(
  v: SynthPatchVoice,
  gainMul: number
): void {
  scheduleChord(v, [523.25, 659.25, 783.99, 1046.5], {
    type: 'triangle',
    endMul: 1.02,
    gainPeak: 0.12 * gainMul,
    attack: 0.01,
    duration: 0.3,
    stepSec: 0.028,
  });
}

export function playBossTelegraphPatch(
  v: SynthPatchVoice,
  gainMul: number,
  isVoidPulse: boolean
): void {
  const dur = isVoidPulse ? 1.05 : 0.82;
  v.tone({
    type: 'sine',
    freqStart: isVoidPulse ? 48 : 56,
    freqEnd: isVoidPulse ? 28 : 34,
    gainPeak: 0.36 * gainMul,
    attack: 0.09,
    duration: dur,
    startTime: v.t,
  });
  v.tone({
    type: 'sawtooth',
    freqStart: 62,
    freqEnd: 38,
    gainPeak: 0.15 * gainMul,
    attack: 0.08,
    duration: dur,
    startTime: v.t,
    filterFreq: 310,
  });
  v.tone({
    type: 'sawtooth',
    freqStart: 63.4,
    freqEnd: 38.9,
    gainPeak: 0.13 * gainMul,
    attack: 0.08,
    duration: dur,
    startTime: v.t,
    filterFreq: 290,
  });
}

export function playBossSlamDetonationPatch(
  v: SynthPatchVoice,
  gainMul: number,
  isVoidPulse: boolean
): void {
  v.tone({
    type: 'sine',
    freqStart: isVoidPulse ? 95 : 110,
    freqEnd: 22,
    gainPeak: 0.42 * gainMul,
    attack: 0.004,
    duration: 0.48,
    startTime: v.t,
  });
  v.noise({
    filterType: 'lowpass',
    freqStart: 1350,
    freqEnd: 130,
    q: 1.3,
    gainPeak: 0.28 * gainMul,
    duration: 0.44,
    startTime: v.t,
  });
}

export function playEnemyHazardDetonationPatch(
  v: SynthPatchVoice,
  gainMul: number
): void {
  v.tone({
    type: 'triangle',
    freqStart: 130,
    freqEnd: 42,
    gainPeak: 0.2 * gainMul,
    attack: 0.004,
    duration: 0.2,
    startTime: v.t,
  });
  v.noise({
    filterType: 'lowpass',
    freqStart: 950,
    freqEnd: 180,
    q: 1.0,
    gainPeak: 0.14 * gainMul,
    duration: 0.18,
    startTime: v.t,
  });
}

export function playChainLightningPatch(
  v: SynthPatchVoice,
  gainMul: number
): void {
  v.noise({
    filterType: 'highpass',
    freqStart: 2200,
    freqEnd: 4800,
    q: 2.0,
    gainPeak: 0.14 * gainMul,
    duration: 0.09,
    startTime: v.t,
  });
  v.tone({
    type: 'sawtooth',
    freqStart: 1450,
    freqEnd: 520,
    gainPeak: 0.08 * gainMul,
    attack: 0.002,
    duration: 0.085,
    startTime: v.t,
  });
}

export function playAoeSplashPatch(v: SynthPatchVoice, gainMul: number): void {
  v.tone({
    type: 'triangle',
    freqStart: 360,
    freqEnd: 95,
    gainPeak: 0.16 * gainMul,
    attack: 0.003,
    duration: 0.14,
    startTime: v.t,
  });
}

export function playThornsNovaPatch(v: SynthPatchVoice, gainMul: number): void {
  v.tone({
    type: 'sawtooth',
    freqStart: 520,
    freqEnd: 180,
    gainPeak: 0.15 * gainMul,
    attack: 0.003,
    duration: 0.18,
    startTime: v.t,
    filterFreq: 1900,
  });
}

export function playShieldBlockPatch(v: SynthPatchVoice, gainMul: number): void {
  v.tone({
    type: 'triangle',
    freqStart: 740,
    freqEnd: 520,
    gainPeak: 0.16 * gainMul,
    attack: 0.002,
    duration: 0.12,
    startTime: v.t,
  });
}

export function playEnemyHitTickPatch(
  v: SynthPatchVoice,
  gainMul: number
): void {
  const pitch = 220 + v.flowIntensity * 90 + Math.random() * 35;
  v.tone({
    type: 'triangle',
    freqStart: pitch,
    freqEnd: pitch * 0.55,
    gainPeak: 0.09 * gainMul,
    attack: 0.002,
    duration: 0.045,
    startTime: v.t,
  });
}

export function playEnemyDeathPatch(v: SynthPatchVoice, gainMul: number): void {
  const bright = 1 + v.flowIntensity * 0.35;
  v.tone({
    type: 'triangle',
    freqStart: 310 * bright,
    freqEnd: 78,
    gainPeak: 0.16 * gainMul,
    attack: 0.003,
    duration: 0.12,
    startTime: v.t,
  });
  v.noise({
    filterType: 'bandpass',
    freqStart: 1400 * bright,
    freqEnd: 420,
    q: 1.2,
    gainPeak: 0.1 * gainMul,
    duration: 0.09,
    startTime: v.t,
  });
}

export function playPlayerHitPatch(v: SynthPatchVoice, gainMul: number): void {
  v.tone({
    type: 'sawtooth',
    freqStart: 155,
    freqEnd: 55,
    gainPeak: 0.22 * gainMul,
    attack: 0.003,
    duration: 0.14,
    startTime: v.t,
    filterFreq: 680,
  });
}

export function playPlayerDeathPatch(v: SynthPatchVoice): void {
  v.tone({
    type: 'sawtooth',
    freqStart: 240,
    freqEnd: 38,
    gainPeak: 0.28,
    attack: 0.01,
    duration: 0.52,
    startTime: v.t,
    filterFreq: 900,
  });
}

export function playFlowTierUpPatch(v: SynthPatchVoice, tier: number): void {
  scheduleChord(
    v,
    tier >= 3 ? [659.25, 987.77, 1318.51] : [523.25, 783.99],
    {
      type: 'triangle',
      endMul: 1.015,
      gainPeak: 0.14,
      attack: 0.006,
      duration: 0.2,
      stepSec: 0.045,
    }
  );
}

export function playOverdriveIgnitePatch(
  v: SynthPatchVoice,
  isTrinity: boolean,
  gainMul: number
): void {
  v.tone({
    type: 'sine',
    freqStart: 130,
    freqEnd: 38,
    gainPeak: 0.34 * gainMul,
    attack: 0.005,
    duration: 0.38,
    startTime: v.t,
  });
  scheduleChord(
    v,
    isTrinity
      ? [392.0, 523.25, 659.25, 783.99, 1046.5, 1318.51]
      : [440.0, 554.37, 659.25, 880.0],
    {
      type: isTrinity ? 'sawtooth' : 'triangle',
      endMul: 1.01,
      gainPeak: (isTrinity ? 0.11 : 0.13) * gainMul,
      attack: 0.012,
      duration: isTrinity ? 0.55 : 0.42,
      stepSec: 0.036,
      filterFreq: isTrinity ? 3600 : 2800,
    }
  );
}

export function playMicroEventStartPatch(
  v: SynthPatchVoice,
  kind: MicroEventKind
): void {
  if (kind === 'RIFT_RUNNER') {
    scheduleChord(v, [880.0, 1174.66, 1567.98, 2093.0], {
      type: 'triangle',
      endMul: 1.04,
      gainPeak: 0.16,
      attack: 0.005,
      duration: 0.22,
      stepSec: 0.055,
    });
    return;
  }
  if (kind === 'SWARM_FRENZY') {
    v.tone({
      type: 'sawtooth',
      freqStart: 220,
      freqEnd: 440,
      gainPeak: 0.18,
      attack: 0.01,
      duration: 0.24,
      startTime: v.t,
      filterFreq: 1800,
    });
    v.tone({
      type: 'sawtooth',
      freqStart: 330,
      freqEnd: 660,
      gainPeak: 0.18,
      attack: 0.01,
      duration: 0.3,
      startTime: v.t + 0.14,
      filterFreq: 2400,
    });
    return;
  }
  scheduleChord(v, [261.63, 392.0, 523.25, 783.99], {
    type: 'sine',
    startMul: 0.96,
    endMul: 1.02,
    gainPeak: 0.16,
    attack: 0.02,
    duration: 0.45,
    stepSec: 0.04,
  });
}

export function playMicroEventCompletePatch(
  v: SynthPatchVoice,
  kind: MicroEventKind
): void {
  v.tone({
    type: 'sine',
    freqStart: 135,
    freqEnd: 44,
    gainPeak: 0.3,
    attack: 0.005,
    duration: 0.34,
    startTime: v.t,
  });
  scheduleChord(
    v,
    kind === 'OVERCHARGE_SHRINE'
      ? [523.25, 659.25, 783.99, 1046.5, 1318.51]
      : [587.33, 739.99, 880.0, 1174.66],
    {
      type: 'triangle',
      endMul: 1.015,
      gainPeak: 0.16,
      attack: 0.008,
      duration: 0.42,
      stepSec: 0.045,
    }
  );
}

export function playMicroEventFailPatch(v: SynthPatchVoice): void {
  v.tone({
    type: 'triangle',
    freqStart: 392,
    freqEnd: 175,
    gainPeak: 0.18,
    attack: 0.01,
    duration: 0.42,
    startTime: v.t,
  });
}
