import type { AudioBank } from './AudioBank';
import type { Bank } from './MaterialProfiles';
import type { SpatialMixer } from './SpatialMixer';

interface Options {
  rate?: number;
  rise?: number;
  filter?: [BiquadFilterType, number];
  accent?: boolean;
}

export class TransientPlayer {
  private readonly voices = new Map<AudioBufferSourceNode, boolean>();

  constructor(private readonly ctx: AudioContext, private readonly bank: AudioBank,
    private readonly mixer: SpatialMixer) {}

  play(bank: Bank, when: number, x: number, gain: number, options: Options = {}) {
    if (this.ctx.state !== 'running' || gain <= 0) return;
    if (this.voices.size >= 8 && options.accent) return;
    const buffer = this.bank.pick(bank);
    if (!buffer) return;
    if (this.voices.size >= 8) {
      // Retire a secondary detail before stealing a primary impact.
      const entries = [...this.voices];
      const [oldest] = entries.find(([, accent]) => accent) ?? entries[0];
      oldest.stop();
      this.voices.delete(oldest);
    }

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const rate = (options.rate ?? 1) * (.95 + Math.random() * .10);
    const rise = options.rise ?? 0;
    // A linear speed sweep consumes the clip at its mean playback rate.
    const length = buffer.duration / (rate * (1 + rise / 2));
    const end = when + length;
    source.playbackRate.setValueAtTime(rate, when);
    if (rise) source.playbackRate.linearRampToValueAtTime(rate * (1 + rise), end);

    const path = this.mixer.path(x);
    const level = this.ctx.createGain();
    const env = level.gain;
    env.setValueAtTime(0, when);
    env.linearRampToValueAtTime(gain, when + Math.min(.003, length / 4));
    env.setValueAtTime(gain, end - Math.min(.026, length / 2));
    env.linearRampToValueAtTime(0, end);
    const filter = options.filter && this.ctx.createBiquadFilter();
    if (filter && options.filter) {
      filter.type = options.filter[0];
      filter.frequency.value = options.filter[1];
      filter.Q.value = .65;
      source.connect(filter).connect(level);
    } else source.connect(level);
    level.connect(path.input);
    this.voices.set(source, !!options.accent);
    source.onended = () => {
      this.voices.delete(source);
      source.disconnect();
      filter?.disconnect();
      level.disconnect();
      path.dispose();
    };
    source.start(when);
  }

  dispose() {
    for (const source of this.voices.keys()) source.stop();
    this.voices.clear();
  }
}
