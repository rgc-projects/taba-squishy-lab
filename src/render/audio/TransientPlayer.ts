import { cancelAndHold, isAppleWebKit } from '../../platform/BrowserCompat';
import type { AudioBank } from './AudioBank';
import type { Bank } from './MaterialProfiles';
import type { SpatialMixer } from './SpatialMixer';

interface Options {
  rate?: number;
  fixedRate?: boolean;
  rise?: number;
  stroke?: number;
  filter?: [BiquadFilterType, number];
  accent?: boolean;
  priority?: boolean;
  recovery?: boolean;
}

interface Voice {
  bank: Bank;
  level: GainNode;
  accent: boolean;
  recovery: boolean;
  start: number;
  end: number;
  cleanup: () => void;
}

export class TransientPlayer {
  private readonly voices = new Map<AudioBufferSourceNode, Voice>();
  private generation = 0;

  constructor(private readonly ctx: AudioContext, private readonly bank: AudioBank,
    private readonly mixer: SpatialMixer) {}

  // A first workshop action can trigger its own downloads. Keep the relative
  // timing of its voices, but drop stale cues on slow networks or a toy switch.
  whenReady(banks: readonly Bank[], play: (start: number) => void): void {
    const now = this.ctx.currentTime;
    if (banks.every(id => this.bank.isReady(id))) return play(now);
    const generation = this.generation;
    void this.bank.ensure(banks).then(() => {
      if (generation !== this.generation || this.ctx.state !== 'running') return;
      if (this.ctx.currentTime - now < .35) play(this.ctx.currentTime);
    });
  }

  play(bank: Bank, when: number, x: number, gain: number, options: Options = {}): boolean {
    if (this.ctx.state !== 'running' || gain <= 0) return false;
    // A shatter can follow a neighbouring crack in the same simulation tick.
    // Avoid doubling their shared recording, including a queued buckle detail.
    for (const [source, voice] of this.voices) {
      if (voice.end <= this.ctx.currentTime) {
        this.voices.delete(source);
        continue;
      }
      if (voice.bank !== bank) continue;
      if (Math.abs(voice.start - when) < .025) {
        if (!options.priority && (options.accent || !voice.accent)) return true;
        this.retire(source, voice);
      } else if ((bank === 'foam_exhale' || bank === 'silicone_peel' || bank === 'pour') && !options.accent) {
        this.retire(source, voice, .012);
      }
    }
    const safari = isAppleWebKit();
    const maxVoices = 8;
    if (this.voices.size >= maxVoices && options.accent) return false;
    const buffer = this.bank.pick(bank);
    if (!buffer) return false;
    if (this.voices.size >= maxVoices) {
      // Retire a secondary detail before stealing a primary impact.
      const entries = [...this.voices];
      const [oldest, voice] = entries.find(([, v]) => v.accent) ?? entries[0];
      this.retire(oldest, voice);
    }

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const rawRate = (options.rate ?? 1) * (options.fixedRate ? 1 : .95 + Math.random() * .10);
    const rate = safari ? Math.fround(Math.max(.05, rawRate)) : Math.max(.05, rawRate);
    const rise = options.rise ?? 0;
    // A linear speed sweep consumes the clip at its mean playback rate.
    const duration = Math.min(options.stroke ?? buffer.duration, buffer.duration);
    const length = duration / (rate * (1 + rise / 2));
    // Wire the node chain BEFORE sampling ctx.currentTime so WebKit graph
    // setup cannot push a short shell transient behind the audio render clock.
    const path = this.mixer.transient(x);
    const level = this.ctx.createGain();
    const filter = options.filter && this.ctx.createBiquadFilter();
    if (filter && options.filter) {
      const [type, freq] = options.filter;
      filter.type = type;
      filter.frequency.value = freq;
      // Web Audio interprets Q in dB for lowpass/highpass, but strictly positive linear Q for bandpass/notch/peaking.
      filter.Q.value = type === 'lowpass' || type === 'highpass' ? -3 : .7;
      source.connect(filter).connect(level);
    } else source.connect(level);
    level.connect(path.input);

    const floor = safari ? this.ctx.currentTime + .005 : this.ctx.currentTime;
    when = Math.max(when, floor);
    const end = when + length;
    source.playbackRate.setValueAtTime(rate, when);
    if (rise) source.playbackRate.linearRampToValueAtTime(
      safari ? Math.fround(Math.max(.05, rate * (1 + rise))) : rate * (1 + rise), end);

    const env = level.gain;
    gain = Math.min(bank === 'silicone_peel' ? .54 : .62, gain);
    env.value = 0;
    env.setValueAtTime(0, when);
    const attack = options.stroke ? .009 : bank === 'silicone_peel' || bank === 'foam_exhale' ? .018 : .004;
    env.linearRampToValueAtTime(gain, when + Math.min(attack, length / 4));
    env.setValueAtTime(gain, options.stroke ? when + length * .23 : end - Math.min(.026, length / 2));
    env.linearRampToValueAtTime(0, end);
    let cleaned = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (fallbackTimer !== undefined) { clearTimeout(fallbackTimer); fallbackTimer = undefined; }
      this.voices.delete(source);
      source.disconnect();
      filter?.disconnect();
      level.disconnect();
      path.dispose();
    };
    this.voices.set(source, { bank, level, start: when, end, accent: !!options.accent, recovery: !!options.recovery, cleanup });
    source.onended = cleanup;
    if (typeof setTimeout !== 'undefined') {
      fallbackTimer = setTimeout(cleanup, Math.min(15000, Math.ceil((end - this.ctx.currentTime + .6) * 1000)));
    }
    if (options.stroke) {
      // Stay clear of the deck's initial offset and the encoded loop boundary.
      source.start(when, (buffer.duration - duration) * (.55 + Math.random() * .35), duration);
    } else source.start(when);
    return true;
  }

  private retire(source: AudioBufferSourceNode, voice: Voice, tau = .004) {
    const now = this.ctx.currentTime;
    const env = voice.level.gain;
    // Cancel future attacks as well as releases, including on older Safari.
    cancelAndHold(env, now);
    env.setTargetAtTime(0, now, tau);
    try { source.stop(now + tau * 4.5); } catch { /* already stopped */ }
    this.voices.delete(source);
  }

  fadeAll() {
    this.generation++;
    for (const [source, voice] of this.voices) this.retire(source, voice);
  }

  fadeShell() {
    for (const [source, voice] of this.voices) {
      if (/^(tap_|choco_|sugar_|icing_|ceramic_clink)/.test(voice.bank)) this.retire(source, voice);
    }
  }

  fadeRecovery() {
    for (const [source, voice] of this.voices) {
      if (voice.recovery) this.retire(source, voice, .008);
    }
  }

  dispose() {
    this.generation++;
    for (const [source, voice] of [...this.voices]) {
      try { source.stop(); } catch { /* already stopped */ }
      voice.cleanup();
    }
    this.voices.clear();
  }
}
