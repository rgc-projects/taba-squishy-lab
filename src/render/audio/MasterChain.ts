import { isAppleWebKit } from '../../platform/BrowserCompat';

export interface LevelMeter {
  sample(): { rms: number; peak: number; db: number };
  dispose(): void;
}

export class MasterChain {
  readonly input: BiquadFilterNode;
  private readonly master: GainNode;
  private readonly nodes: AudioNode[] = [];
  private meters?: Set<LevelMeter>;

  constructor(private readonly ctx: AudioContext, private volume: number) {
    const eq = (type: BiquadFilterType, hz: number, db: number) => {
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = hz;
      filter.gain.value = db;
      this.nodes.push(filter);
      return filter;
    };
    this.input = eq('highpass', 35, 0);
    this.input.Q.value = -3;
    const warmth = eq('lowshelf', 210, 1.2);
    const clarity = eq('peaking', 3700, -1);
    const air = eq('highshelf', 7600, -1.5);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 16;
    comp.ratio.value = 5;
    comp.attack.value = .0015;
    comp.release.value = .09;
    this.input.connect(warmth).connect(clarity).connect(air).connect(comp);
    this.master = ctx.createGain();
    this.master.gain.value = volume * .78;
    this.master.connect(ctx.destination);
    this.nodes.push(comp, this.master);
    // Keep the latency and peak ceiling constant across quality changes.
    // On Apple WebKit (iOS/iPadOS), '2x' oversampling triggers WaveShaperDSPKernel
    // dropouts under rapid mobile transients; keep the exact tanh curve at 'none'.
    const limiter = ctx.createWaveShaper();
    limiter.oversample = isAppleWebKit() ? 'none' : '2x';
    limiter.curve = Float32Array.from({ length: 4097 }, (_, i) => Math.tanh(i / 2048 - 1));
    comp.connect(limiter).connect(this.master);
    this.nodes.push(limiter);
  }

  configure(volume: number) {
    if (this.volume === volume) return;
    this.volume = volume;
    this.master.gain.setTargetAtTime(volume * .78, this.ctx.currentTime, .018);
  }

  attachMeter(): LevelMeter | null {
    const analyser = this.ctx.createAnalyser?.();
    if (!analyser?.getFloatTimeDomainData) return null;
    analyser.fftSize = 1024;
    const samples = new Float32Array(analyser.fftSize);
    this.master.connect(analyser);
    const meter: LevelMeter = {
      sample() {
        analyser.getFloatTimeDomainData(samples);
        let power = 0, peak = 0;
        for (const value of samples) {
          power += value * value;
          peak = Math.max(peak, Math.abs(value));
        }
        const rms = Math.sqrt(power / samples.length);
        return { rms, peak, db: 20 * Math.log10(Math.max(1e-6, rms)) };
      },
      dispose: () => {
        if (!this.meters?.delete(meter)) return;
        this.master.disconnect(analyser);
        analyser.disconnect();
      },
    };
    (this.meters ??= new Set()).add(meter);
    return meter;
  }

  dispose() {
    this.meters?.forEach(meter => meter.dispose());
    for (const node of this.nodes) node.disconnect();
  }
}
