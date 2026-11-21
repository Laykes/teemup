import type {
  NoiseScheduleParams,
  ToneScheduleParams,
} from './soundPatches.js';

export interface VoiceOutput {
  node: AudioNode;
  trackSource(source: AudioScheduledSourceNode, extraNodes: AudioNode[]): void;
}

export function safeDisconnect(node: AudioNode | null | undefined): void {
  if (!node || typeof node.disconnect !== 'function') return;
  try {
    node.disconnect();
  } catch {
    // Node may already be disconnected
  }
}

export function createVoiceOutput(
  ctx: AudioContext,
  masterDest: AudioNode,
  pan: number
): VoiceOutput {
  if (typeof ctx.createStereoPanner === 'function' && Math.abs(pan) > 0.02) {
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    panner.connect(masterDest);
    let activeSources = 0;
    return {
      node: panner,
      trackSource(source, extraNodes) {
        activeSources++;
        source.onended = () => {
          source.onended = null;
          safeDisconnect(source);
          for (let i = 0; i < extraNodes.length; i++) {
            safeDisconnect(extraNodes[i]);
          }
          activeSources--;
          if (activeSources <= 0) {
            safeDisconnect(panner);
          }
        };
      },
    };
  }

  return {
    node: masterDest,
    trackSource(source, extraNodes) {
      source.onended = () => {
        source.onended = null;
        safeDisconnect(source);
        for (let i = 0; i < extraNodes.length; i++) {
          safeDisconnect(extraNodes[i]);
        }
      };
    },
  };
}

export function scheduleTone(
  ctx: AudioContext,
  bus: VoiceOutput,
  params: ToneScheduleParams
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

  const extraNodes: AudioNode[] = [gain];
  if (params.filterFreq) {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(params.filterFreq, params.startTime);
    osc.connect(filter);
    filter.connect(gain);
    extraNodes.push(filter);
  } else {
    osc.connect(gain);
  }

  gain.connect(bus.node);
  bus.trackSource(osc, extraNodes);
  osc.start(params.startTime);
  osc.stop(params.startTime + params.duration + 0.02);
}

export function createWhiteNoiseBuffer(ctx: AudioContext): AudioBuffer | null {
  if (typeof ctx.createBuffer !== 'function') return null;
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.floor(sampleRate * 0.6);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

export function scheduleNoise(
  ctx: AudioContext,
  bus: VoiceOutput,
  buffer: AudioBuffer | null,
  params: NoiseScheduleParams
): void {
  if (!buffer || typeof ctx.createBufferSource !== 'function') return;

  const src = ctx.createBufferSource();
  src.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = params.filterType;
  filter.Q.value = params.q;
  filter.frequency.setValueAtTime(
    Math.max(40, params.freqStart),
    params.startTime
  );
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
  gain.connect(bus.node);
  bus.trackSource(src, [filter, gain]);
  src.start(params.startTime);
  src.stop(params.startTime + params.duration + 0.02);
}
