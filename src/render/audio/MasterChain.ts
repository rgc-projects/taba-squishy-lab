export class MasterChain {
  readonly input: BiquadFilterNode;
  private readonly master: GainNode;
  private readonly nodes: AudioNode[] = [];

  constructor(private readonly ctx: AudioContext, volume: number) {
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
    const limiter = ctx.createWaveShaper();
    limiter.oversample = '2x';
    limiter.curve = Float32Array.from({ length: 4097 }, (_, i) => Math.tanh(i / 2048 - 1));
    comp.connect(limiter).connect(this.master);
    this.nodes.push(limiter);
  }

  configure(volume: number) {
    this.master.gain.setTargetAtTime(volume * .78, this.ctx.currentTime, .018);
  }

  dispose() {
    for (const node of this.nodes) node.disconnect();
  }
}
