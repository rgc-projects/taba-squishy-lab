import type { AmbientPresetId } from '../../core/types';
import { unit } from './MaterialProfiles';

type Bed = Exclude<AmbientPresetId, 'off'>;
const buffers = new WeakMap<AudioContext, Partial<Record<Bed, AudioBuffer>>>();

function fillAir(data: Float32Array, rate: number, rain: boolean) {
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  let brown = 0, low = 0, sub = 0;
  const slow = 1 - Math.exp(-2 * Math.PI * 70 / rate);
  const fast = 1 - Math.exp(-2 * Math.PI * 380 / rate);
  const warmth = 4 * Math.sqrt(rate / 48000);
  for (let i = 0; i < data.length; i++) {
    // Paul Kellet's pink filter, with independent input and history per ear.
    const white = Math.random() * 2 - 1;
    b0 = .99886 * b0 + white * .0555179;
    b1 = .99332 * b1 + white * .0750759;
    b2 = .969 * b2 + white * .153852;
    b3 = .8665 * b3 + white * .3104856;
    b4 = .55 * b4 + white * .5329522;
    b5 = -.7616 * b5 - white * .016898;
    const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * .5362;
    b6 = white * .115926;
    if (rain) data[i] = pink * .096;
    else {
      // A leaky integrator rolls off the hearth above 70 Hz. Remove sub-bass
      // and soften the top at 380 Hz, leaving a trace of pink room air.
      brown += slow * (white - brown);
      low += fast * (brown - low);
      sub += slow * (low - sub);
      data[i] = warmth * (low - sub) + .018 * pink;
    }
  }
}

function scatter(left: Float32Array, right: Float32Array, rate: number, rain: boolean) {
  const count = left.length / rate * (rain ? 105 : 8);
  for (let n = 0; n < count; n++) {
    const start = Math.floor(Math.random() * left.length);
    const pan = Math.random(), l = Math.sqrt(1 - pan), r = Math.sqrt(pan);
    const decay = rate * (rain ? .006 : .002) * (1 + Math.random() * 2);
    const fall = Math.exp(-1 / decay);
    const hz = (rain ? 750 : 1450) * (1 + Math.random() * 1.6);
    const cutoff = 1 - Math.exp(-2 * Math.PI * hz / rate);
    const end = Math.min(left.length, start + 6 * decay);
    let noise = 0, level = (rain ? .36 : .47) * (.35 + .65 * Math.random());
    for (let i = start; i < end; i++) {
      noise += cutoff * (Math.random() * 2 - 1 - noise);
      const grain = noise * level * Math.min(1, (i - start) / (.12 * decay));
      left[i] += l * grain;
      right[i] += r * grain;
      level *= fall;
    }
  }
}

function bufferFor(ctx: AudioContext, preset: Bed) {
  const cache = buffers.get(ctx) ?? {};
  if (cache[preset]) return cache[preset];
  const rate = ctx.sampleRate, length = Math.round(rate * 6), overlap = Math.round(rate * .35);
  const buffer = ctx.createBuffer(2, length, rate);
  const channels = [new Float32Array(length + overlap), new Float32Array(length + overlap)];
  for (const data of channels) fillAir(data, rate, preset === 'rain');
  scatter(channels[0], channels[1], rate, preset === 'rain');
  channels.forEach((data, ear) => {
    // Wrap the extra tail over the head with equal power. Sample zero follows
    // the last sample naturally, even when a drop crosses the loop boundary.
    const out = buffer.getChannelData(ear);
    out.set(data.subarray(0, length));
    for (let i = 0; i < overlap; i++) {
      const angle = i / overlap * Math.PI / 2;
      out[i] = data[length + i] * Math.cos(angle) + data[i] * Math.sin(angle);
    }
    // A finite noise loop can carry a small DC offset, especially after the
    // brown integration. Remove it uniformly to preserve the seam.
    let sum = 0;
    for (let i = 0; i < length; i++) sum += out[i];
    const bias = sum / length;
    for (let i = 0; i < length; i++) out[i] -= bias;
  });
  buffers.set(ctx, cache);
  return cache[preset] = buffer;
}

interface Voice {
  preset: Bed;
  source: AudioBufferSourceNode;
  gain: AudioParam;
  disconnect(): void;
}

export class AmbientBedLayer {
  private current?: Voice;
  private readonly voices = new Set<Voice>();

  constructor(private readonly ctx: AudioContext) {}

  private start(preset: Bed) {
    const ctx = this.ctx;
    const source = ctx.createBufferSource(), level = ctx.createGain();
    source.buffer = bufferFor(ctx, preset);
    source.loop = true;
    level.gain.value = 0;
    const rain = preset === 'rain';
    const color = ctx.createBiquadFilter(), soften = ctx.createBiquadFilter();
    color.type = rain ? 'highpass' : 'lowshelf';
    color.frequency.value = rain ? 180 : 220;
    color.Q.value = -3;
    if (!rain) color.gain.value = 1.8;
    soften.type = 'lowpass';
    soften.frequency.value = rain ? 3400 : 1850;
    soften.Q.value = -3;
    // Separate from the ASMR slider and its master gain. The whole graph
    // shares one context, including its visibility suspend/resume lifecycle.
    source.connect(level).connect(color).connect(soften).connect(ctx.destination);
    const voice = { preset, source, gain: level.gain, disconnect: () => {
      this.voices.delete(voice);
      for (const node of [source, level, color, soften]) node.disconnect();
    } };
    this.voices.add(voice);
    source.onended = voice.disconnect;
    source.start(ctx.currentTime);
    return voice;
  }

  configure(preset: AmbientPresetId, masterVolume: number, ambientVolume: number) {
    const gain = unit(masterVolume) * unit(ambientVolume) * .22;
    if (this.current && (this.current.preset !== preset || !gain)) {
      const now = this.ctx.currentTime;
      this.current.gain.setTargetAtTime(0, now, .14);
      this.current.source.stop(now + 1.12);
      this.current = undefined;
    }
    if (preset === 'off' || !gain) return;
    this.current ??= this.start(preset);
    this.current.gain.setTargetAtTime(gain, this.ctx.currentTime, .14);
  }

  dispose() {
    for (const voice of this.voices) {
      voice.source.stop();
      voice.disconnect();
    }
    this.current = undefined;
  }
}
