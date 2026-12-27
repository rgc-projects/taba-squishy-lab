import type { SpatialMixer } from './SpatialMixer';

const noiseBuffers = new WeakMap<AudioContext, AudioBuffer>();

function noiseFor(ctx: AudioContext) {
  let buffer = noiseBuffers.get(ctx);
  if (!buffer) {
    buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    // Pan a single point source coherently with its matching mono recording.
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    noiseBuffers.set(ctx, buffer);
  }
  return buffer;
}

export class PhysicalFoley {
  private readonly active = new Set<AudioBufferSourceNode>();

  constructor(private readonly ctx: AudioContext, private readonly mixer: SpatialMixer) {}

  private burst(when: number, x: number, duration: number, filters: BiquadFilterNode[],
    envelope: (gain: AudioParam, start: number) => void, tilt?: BiquadFilterNode) {
    const source = this.ctx.createBufferSource(), level = this.ctx.createGain();
    source.buffer = noiseFor(this.ctx);
    const path = this.mixer.transient(x);
    if (tilt) source.connect(tilt).connect(level);
    else source.connect(level);
    for (const filter of filters) level.connect(filter).connect(path.input);
    this.active.add(source);
    source.onended = () => {
      this.active.delete(source);
      source.disconnect();
      tilt?.disconnect();
      level.disconnect();
      for (const filter of filters) filter.disconnect();
      path.dispose();
    };
    // The very first buffer allocation can take longer than the entire attack.
    const start = Math.max(when, this.ctx.currentTime);
    envelope(level.gain, start);
    source.start(start, Math.random() * (2 - duration), duration);
  }

  excite(when: number, x: number, bands: readonly number[], durationMs: number, gain: number) {
    if (this.ctx.state !== 'running') return;
    const duration = Math.min(8, Math.max(4, durationMs)) / 1000;
    const tilt = this.ctx.createBiquadFilter();
    tilt.type = 'lowpass';
    tilt.frequency.value = 2600;
    tilt.Q.value = -3;
    const filters = bands.slice(0, 3).map(hz => {
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = hz;
      filter.Q.value = 1.6 + Math.random() * 1.6;
      return filter;
    });
    this.burst(when, x, duration, filters, (env, start) => {
      env.setValueAtTime(0, start);
      env.linearRampToValueAtTime(gain * .045, start + .003);
      env.linearRampToValueAtTime(0, start + duration);
    }, tilt);
  }

  exhale(when: number, x: number, duration: number, gain: number) {
    if (this.ctx.state !== 'running') return;
    duration = Math.max(.45, Math.min(.95, duration));
    // Approximate a pink spectral slope across the swept band.
    const tilt = this.ctx.createBiquadFilter();
    tilt.type = 'highshelf';
    tilt.frequency.value = 2350;
    tilt.gain.value = -8;
    const air = this.ctx.createBiquadFilter();
    air.type = 'bandpass';
    air.Q.value = .55;
    this.burst(when, x, duration, [air], (env, start) => {
      air.frequency.setValueAtTime(3200, start);
      air.frequency.exponentialRampToValueAtTime(1000, start + duration);
      env.setValueAtTime(0, start);
      env.linearRampToValueAtTime(Math.min(.018, gain), start + duration * .16);
      env.exponentialRampToValueAtTime(.0001, start + duration - .01);
      env.linearRampToValueAtTime(0, start + duration);
    }, tilt);
  }

  dispose() {
    for (const source of this.active) source.stop();
    this.active.clear();
  }
}
