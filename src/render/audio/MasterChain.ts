export class MasterChain {
  readonly input: BiquadFilterNode;
  private readonly compressor: DynamicsCompressorNode;
  private readonly master: GainNode;
  private readonly nodes: AudioNode[] = [];
  private safetyLimiter?: WaveShaperNode;
  private highQuality?: boolean;

  constructor(private readonly ctx: AudioContext, volume: number, highQuality: boolean) {
    const eq = (type: BiquadFilterType, hz: number, db: number) => {
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = hz;
      filter.gain.value = db;
      this.nodes.push(filter);
      return filter;
    };
    this.input = eq('highpass', 35, 0);
    const warmth = eq('lowshelf', 150, 1.6);
    const clarity = eq('peaking', 340, -1);
    const air = eq('highshelf', 8500, .5);
    const comp = this.compressor = ctx.createDynamicsCompressor();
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
    this.configure(volume, highQuality);
  }

  configure(volume: number, highQuality: boolean) {
    this.master.gain.setTargetAtTime(volume * .78, this.ctx.currentTime, .018);
    if (this.highQuality === highQuality) return;
    this.highQuality = highQuality;
    this.compressor.disconnect();
    this.safetyLimiter?.disconnect();
    this.safetyLimiter = undefined;
    if (highQuality && this.ctx.createWaveShaper) {
      const shaper = this.safetyLimiter = this.ctx.createWaveShaper();
      shaper.oversample = '2x';
      shaper.curve = Float32Array.from({ length: 2049 }, (_, i) => {
        const x = i / 1024 - 1;
        return Math.tanh(.9 * x);
      });
      this.compressor.connect(shaper).connect(this.master);
    } else this.compressor.connect(this.master);
  }

  dispose() {
    this.safetyLimiter?.disconnect();
    for (const node of this.nodes) node.disconnect();
  }
}
