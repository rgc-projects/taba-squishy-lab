import type { EventBus, GameEventMap } from '../../core/EventBus';
import type { GameSettings, ShellAudioKind, ToyDefinition } from '../../core/types';
import type { PlatformBridge } from '../../platform/PlatformBridge';

const samples = { bag: 2, crack: 4, foam: 2, peel: 3, pop: 4, silicone: 4, slime: 5 };
type Bank = keyof typeof samples;
type Profile = ToyDefinition['audioProfile'];
interface Voice {
  bank: Bank;
  type: 'lowpass' | 'bandpass' | 'highpass';
  hz: number;
  rate: number;
}
const voices: Record<Profile, Voice> = {
  silicone: { bank: 'silicone', type: 'lowpass', hz: 4300, rate: 1 },
  custard: { bank: 'slime', type: 'lowpass', hz: 2200, rate: .84 },
  crispy: { bank: 'crack', type: 'bandpass', hz: 4800, rate: 1.1 },
  slime: { bank: 'slime', type: 'lowpass', hz: 3610, rate: .96 },
  foam: { bank: 'foam', type: 'lowpass', hz: 2550, rate: .88 },
  biscuit: { bank: 'foam', type: 'bandpass', hz: 2300, rate: 1.16 },
};
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const shellVoices: Record<ShellAudioKind, Voice> = {
  choco: { ...voices.crispy, rate: voices.crispy.rate * .82, hz: 980 },
  sugar: { ...voices.crispy, rate: voices.crispy.rate * 1.15, hz: 6450 },
  icing: { ...voices.crispy, rate: voices.crispy.rate * .98, hz: 2650 },
};
const taps: Record<ShellAudioKind, [number, number, number]> = {
  choco: [420, 240, .045],
  sugar: [1450, 920, .038],
  icing: [720, 410, .040],
};
const random = Math.random;

export class AsmrAudioEngine {
  private ctx?: AudioContext;
  private master?: GainNode;
  private readonly samples = new Map<Bank,AudioBuffer[]>();
  private readonly off: (() => void)[];
  private readonly abort = new AbortController();
  private volume = .72;
  private nextGrain = 0;
  private nextCrack = 0;
  private nextShatter = 0;
  private suppressSquishUntil = 0;
  private nextPop = 0;
  private lastChord = -1;
  private loading = false;
  private disposed = false;

  constructor(bus: EventBus, private platform: PlatformBridge) {
    this.off = [
      bus.on('settings:changed', e => this.applySettings(e.settings)),
      bus.on('squish:impulse', e => {
        if (!e.shellContact) platform.vibrate('poke');
        const voice = voices[e.audioProfile];
        this.play(voice.bank, e.pos.x, .56 * e.intensity, e.intensity, .28, voice);
        if (e.bagEnabled) this.play('bag', e.pos.x, e.shellContact ? .055 : .21, e.intensity, .16);
        this.nextGrain = (this.ctx?.currentTime ?? 0) + .086;
      }),
      bus.on('squish:strain', e => this.strain(e)),
      bus.on('squish:release_wobble', e => {
        if (e.stretchAmount > .13) this.play('peel', e.pos.x, .37, clamp(e.stretchAmount), .38);
        const power = clamp(e.wobbleEnergy * 2.8);
        if (power > .005) {
          this.tone(0, 122 + power * 91, 89, .13 + power * .39, .085 * power, e.pos.x, 'sine', 14);
        }
      }),
      bus.on('bag:crinkle', e => this.play('bag', e.pos.x, .13 + .24 * e.intensity, e.intensity, .205)),
      bus.on('shell:tap', e => this.tap(e)),
      bus.on('shell:crack', e => this.crack(e)),
      bus.on('shell:buckle', e => this.buckle(e)),
      bus.on('shell:shatter', e => this.shatter(e)),
      bus.on('bubble:pop', e => {
        const now = this.ctx?.currentTime ?? 0;
        if (now < this.nextPop) return;
        this.nextPop = now + .024;
        platform.vibrate('pop');
        this.play('pop', e.pos.x, .69, e.intensity, .27, undefined, true);
      }),
      bus.on('craft:pour_fx', () => {
        platform.vibrate('pour');
        for (let i = 0; i < 9; i++) {
          const f = 102 + 8 * i + random() * 37;
          this.tone(i * .087, f, f * 2.12, .17, .094, Math.sin(i) * .39, 'triangle');
        }
      }),
      bus.on('craft:sprinkle_fx', () => {
        platform.vibrate('ui');
        for (let i = 0; i < 12; i++) {
          const f = [1318.51,1567.98,1975.53,2349.32][i % 4] * (1 + .01 * random());
          this.tone(i * .038 + random() * .03, f, f * .987, .155, .025, random() * 2 - 1);
        }
      }),
      bus.on('craft:completed', () => this.chord()),
      bus.on('order:completed', () => this.chord()),
    ];
  }

  applySettings(settings: GameSettings) {
    this.volume = clamp(settings.masterVolume) * clamp(settings.asmrVolume);
    this.platform.hapticsEnabled = settings.hapticsEnabled;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, .018);
    }
  }

  async unlock(): Promise<void> {
    if (this.disposed || typeof window === 'undefined') return;
    try {
      if (!this.ctx) {
        const Context = window.AudioContext ??
          (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Context) return;
        const ctx = this.ctx = new Context();
        this.master = ctx.createGain();
        this.master.gain.value = this.volume;
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -13;
        limiter.ratio.value = 6;
        this.master.connect(limiter).connect(ctx.destination);
      }
      const ctx = this.ctx;
      if (ctx.state !== 'running') await ctx.resume();
      if (this.disposed || this.loading || this.samples.size === Object.keys(samples).length) return;
      this.loading = true;
      try {
        await Promise.all((Object.keys(samples) as Bank[]).map(async bank => {
          if (this.samples.has(bank)) return;
          const loaded: AudioBuffer[] = [];
          for (let i = 1; i <= samples[bank] && !this.disposed; i++) {
            try {
              const res = await fetch(`./audio/asmr/${bank}_${i}.mp3`, { signal: this.abort.signal });
              if (!res.ok) continue;
              const buffer = await ctx.decodeAudioData(await res.arrayBuffer());
              if (!this.disposed) {
                loaded.push(buffer);
                this.samples.set(bank, loaded);
              }
            } catch { /* An unavailable slice leaves the rest of the bank playable. */ }
          }
        }));
      } finally { this.loading = false; }
    } catch { /* A later user gesture can resume a blocked context. */ }
  }

  private strain(e: GameEventMap['squish:strain']) {
    if (!e.isInteracting) return;
    const speed = clamp(Math.abs(e.strainRate) * .29 + e.strainEnergy * .48 + e.peakCompression * .36);
    if (speed < .045) return;
    if (this.ctx && this.ctx.currentTime < this.suppressSquishUntil) return;
    if (speed > .32) this.platform.vibrate('squish');
    if (!this.ctx || this.ctx.currentTime < this.nextGrain) return;
    const voice = voices[e.audioProfile];
    const bank = e.audioProfile === 'crispy' && e.shellIntact < .25 ? 'silicone' : voice.bank;
    this.nextGrain = this.ctx.currentTime + .173 - .108 * speed + random() * .021;
    this.play(bank, e.contactPos.x, (.086 + speed * .28) * (e.bagEnabled ? .76 : 1),
      speed, .174 + random() * .091, voice);
  }

  private shellPulse(kind: 'ui' | 'crack' | 'shatter', duration: number) {
    this.platform.vibrate(kind);
    const now = this.ctx?.currentTime ?? 0;
    if (kind !== 'ui') this.nextCrack = now + .038;
    this.suppressSquishUntil = Math.max(this.suppressSquishUntil, now + duration);
  }

  private tap({ pos, intensity, audioKind }: GameEventMap['shell:tap']) {
    this.shellPulse('ui', .085);
    const [from, to, duration] = taps[audioKind];
    this.tone(0, from, to, duration, .08 + .14 * intensity, pos.x, audioKind === 'choco' ? 'triangle' : 'sine');
    this.play('crack', pos.x, .12 + .11 * intensity, intensity, .06, shellVoices[audioKind], true);
  }

  private crack({ pos, intensity, audioKind }: GameEventMap['shell:crack']) {
    // Coalesce radiating hairlines without muting the next collapse or snap.
    if (this.ctx && this.ctx.currentTime < this.nextCrack) return;
    this.shellPulse('crack', .095);
    const voice = shellVoices[audioKind];
    this.play('crack', pos.x, .48 * intensity, intensity, .14,
      { ...voice, type: 'highpass', hz: voice.hz * .61 }, true);
  }

  private buckle({ pos, intensity, audioKind }: GameEventMap['shell:buckle']) {
    this.shellPulse('crack', .16);
    const voice = shellVoices[audioKind];
    this.play('crack', pos.x, .58, intensity, .24,
      { ...voice, rate: voice.rate * .68, hz: voice.hz * .66 }, true);
    this.play('foam', pos.x, .24, intensity, .17, { ...voices.foam, rate: .68, hz: 970 });
  }

  private shatter({ pos, audioKind }: GameEventMap['shell:shatter']) {
    if (this.ctx && this.ctx.currentTime < this.nextShatter) return;
    this.nextShatter = (this.ctx?.currentTime ?? 0) + .038;
    this.shellPulse('shatter', .19);
    const voice = shellVoices[audioKind];
    this.play('crack', pos.x, .72, 1, .23, voice, true);
    this.play('crack', pos.x, .28, 1, .079, { ...voices.crispy, type: 'highpass', hz: 2700 }, true);
    const pitch = 3100 + random() * 820;
    this.tone(.14, pitch, pitch * .97, .18, .043, pos.x, 'sine', 0, true);
  }

  private route(source: AudioScheduledSourceNode, when: number, length: number, volume: number,
    x: number, hz: number, type: BiquadFilterType, attack: number) {
    const ctx = this.ctx!, filter = ctx.createBiquadFilter(), gain = ctx.createGain();
    filter.type = type;
    filter.frequency.value = Math.min(ctx.sampleRate * .46, hz);
    filter.Q.value = type === 'bandpass' ? .58 : .39;
    gain.gain.setValueAtTime(.00001, when);
    gain.gain.linearRampToValueAtTime(Math.max(.0001, volume), when + Math.min(length * .24, attack));
    gain.gain.exponentialRampToValueAtTime(.00001, when + length);
    source.connect(filter).connect(gain);
    const pan = ctx.createStereoPanner?.();
    if (pan) {
      pan.pan.value = Math.tanh(x * .51) * .81;
      gain.connect(pan).connect(this.master!);
    } else gain.connect(this.master!);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
      pan?.disconnect();
    };
    return filter;
  }

  private play(bank: Bank, x: number, volume: number, velocity: number, duration: number,
    voice?: Voice, transient = false) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.volume || this.disposed) return;
    const buffers = this.samples.get(bank);
    if (!buffers?.length) {
      const pitch = bank === 'pop' ? 480 : bank === 'crack' ? (voice?.hz ?? 4400) * .2 : 141;
      this.tone(0, pitch, pitch * .57, Math.min(duration, .126), .12 * volume, x);
      return;
    }
    const source = ctx.createBufferSource();
    const buffer = source.buffer = buffers[Math.floor(random() * buffers.length)];
    const rate = source.playbackRate.value = (voice?.rate ?? 1) * (.78 + .38 * velocity + random() * .13);
    const length = Math.min(duration, buffer.duration / rate);
    const offset = (buffer.duration - length * rate) * (transient ? 0 : random());
    const now = ctx.currentTime;
    this.route(source,now,length,volume,x,(voice?.hz ?? 7600) * (.77 + .46 * velocity),
      voice?.type ?? 'lowpass', transient ? .002 : .012);
    source.start(now, Math.max(0,offset));
    source.stop(now + length);
  }

  private tone(delay: number, from: number, to: number, duration: number, volume: number, x: number,
    type: OscillatorType = 'sine', flutter = 0, highpass = false) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.volume || this.disposed) return;
    const osc = ctx.createOscillator(), start = ctx.currentTime + delay;
    osc.type = type;
    osc.frequency.setValueAtTime(from, start);
    osc.frequency.exponentialRampToValueAtTime(to, start + duration * .74);
    if (flutter) {
      for (let i = 0; i <= 12; i++) {
        osc.detune.linearRampToValueAtTime(184 * Math.sin(i * duration * flutter) * (1 - i / 12),
          start + duration * i / 12);
      }
    }
    const filter = this.route(osc, start, duration, volume, x, highpass ? 1800 : from * 4,
      highpass ? 'highpass' : 'lowpass', highpass ? .002 : .006);
    if (!highpass) filter.frequency.exponentialRampToValueAtTime(Math.max(220, to * 1.32), start + duration);
    osc.start(start);
    osc.stop(start + duration);
  }

  private chord() {
    const now = this.ctx?.currentTime ?? 0;
    if (now - this.lastChord < .22) return;
    this.lastChord = now;
    this.platform.vibrate('craft');
    [349.23,440,523.25,659.25].forEach((f,i) => {
      const x = (i - 1.5) * .37;
      this.tone(.058 * i, f * 1.008, f, 1.36, .133, x);
      this.tone(.058 * i, f * 3.99, f * 4, .25, .031, x);
    });
  }

  dispose() {
    this.disposed = true;
    this.abort.abort();
    for (const off of this.off) off();
    this.samples.clear();
    this.master?.disconnect();
    void this.ctx?.close().catch(() => {});
  }
}
