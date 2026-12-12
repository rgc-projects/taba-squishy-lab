export class MasterChain {
  readonly input: BiquadFilterNode;
  private readonly air: BiquadFilterNode;
  private readonly compressor: DynamicsCompressorNode;
  private readonly master: GainNode;
  private readonly nodes: AudioNode[] = [];
  private shaper?: WaveShaperNode;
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
    const warmth = eq('lowshelf', 160, 1.8);
    const clarity = eq('peaking', 350, -1.2);
    this.air = eq('highshelf', 7500, 2);
    this.input.connect(warmth).connect(clarity).connect(this.air);
    const comp = this.compressor = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 12;
    comp.ratio.value = 2.5;
    comp.attack.value = .008;
    comp.release.value = .11;
    this.master = ctx.createGain();
    this.master.gain.value = volume;
    comp.connect(this.master).connect(ctx.destination);
    this.nodes.push(comp, this.master);
    this.configure(volume, highQuality);
  }

  configure(volume: number, highQuality: boolean) {
    this.master.gain.setTargetAtTime(volume, this.ctx.currentTime, .018);
    if (this.highQuality === highQuality) return;
    this.highQuality = highQuality;
    this.air.disconnect();
    this.shaper?.disconnect();
    this.shaper = undefined;
    if (highQuality && this.ctx.createWaveShaper) {
      const shaper = this.shaper = this.ctx.createWaveShaper();
      shaper.curve = Float32Array.from({ length: 2049 }, (_, i) => {
        const x = i / 1024 - 1;
        return Math.tanh(.62 * x) / .62;
      });
      this.air.connect(shaper).connect(this.compressor);
    } else this.air.connect(this.compressor);
  }

  dispose() {
    this.shaper?.disconnect();
    for (const node of this.nodes) node.disconnect();
  }
}
