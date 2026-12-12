import type { MasterChain } from './MasterChain';

// A diffuse tabletop return, with no direct impulse or repeated tap spacing.
function tabletop(ctx: AudioContext) {
  const rate = ctx.sampleRate;
  const ir = ctx.createBuffer(2, Math.round(rate * .068), rate);
  let seed = 7283;
  for (let ear = 0; ear < 2; ear++) {
    const data = ir.getChannelData(ear);
    const start = Math.round(rate * (.0028 + ear * .00019));
    const envelope = new Float32Array(data.length);
    let low = 0, sum = 0, weight = 0;
    for (let i = start; i < data.length; i++) {
      const t = (i - start) / rate;
      const cutoff = 1200 + 6100 * Math.exp(-62 * t);
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      low += (seed / 2147483648 - 1 - low) * (1 - Math.exp(-2 * Math.PI * cutoff / rate));
      const edge = Math.min(1, t / .0015, (data.length - 1 - i) / (.006 * rate));
      envelope[i] = edge * Math.exp(-79 * t);
      data[i] = low * envelope[i];
      sum += data[i];
      weight += envelope[i];
    }
    // Remove the weighted mean without introducing a pedestal in the tail.
    let energy = 0;
    for (let i = start; i < data.length; i++) {
      data[i] -= envelope[i] * sum / weight;
      energy += data[i] ** 2;
    }
    const scale = .85 / Math.sqrt(energy);
    for (let i = start; i < data.length; i++) data[i] *= scale;
  }
  return ir;
}

export interface SpatialPath {
  input: AudioNode;
  move(x: number): void;
  dispose(): void;
}

const width = (x: number) => Math.max(-.55, Math.min(.55, x * .36));
const delay = (p: number) => Math.max(0, p) * (.0004 / .55);

export class SpatialMixer {
  private readonly routes = new Set<SpatialPath & { updateDelay(): void }>();
  private readonly send: GainNode;
  private room?: ConvolverNode;
  private quality = false;

  constructor(private readonly ctx: AudioContext, private readonly master: MasterChain, highQuality: boolean) {
    this.send = ctx.createGain();
    this.send.gain.value = 0;
    this.configure(highQuality);
  }

  configure(highQuality: boolean) {
    if (this.quality === highQuality) return;
    this.quality = highQuality;
    if (highQuality && !this.room && this.ctx.createConvolver) {
      this.room = this.ctx.createConvolver();
      this.room.normalize = false;
      this.room.buffer = tabletop(this.ctx);
      this.send.connect(this.room).connect(this.master.input);
    }
    // Leave the dry graph intact and let the last room tail decay naturally.
    this.send.gain.setTargetAtTime(highQuality ? .04 : 0, this.ctx.currentTime, .012);
    for (const route of this.routes) route.updateDelay();
  }

  path(x: number): SpatialPath {
    const ctx = this.ctx;
    const pan = ctx.createStereoPanner?.();
    const input = pan ?? ctx.createGain();
    const nodes: AudioNode[] = [input];
    let p = width(x);
    if (pan) pan.pan.value = p;
    let out: AudioNode = input;
    let left: DelayNode | undefined, right: DelayNode | undefined;
    if (pan && ctx.createChannelSplitter && ctx.createChannelMerger && ctx.createDelay) {
      // StereoPanner expands mono before the split. Only delay the far ear.
      const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
      left = ctx.createDelay(.001);
      right = ctx.createDelay(.001);
      left.delayTime.value = this.quality ? delay(p) : 0;
      right.delayTime.value = this.quality ? delay(-p) : 0;
      input.connect(split);
      split.connect(left, 0).connect(merge, 0, 0);
      split.connect(right, 1).connect(merge, 0, 1);
      nodes.push(split, left, right, merge);
      out = merge;
    }
    out.connect(this.master.input);
    out.connect(this.send);
    const route = {
      input,
      updateDelay: () => {
        const now = ctx.currentTime;
        left?.delayTime.setTargetAtTime(this.quality ? delay(p) : 0, now, .032);
        right?.delayTime.setTargetAtTime(this.quality ? delay(-p) : 0, now, .032);
      },
      move(pos: number) {
        if (p === width(pos)) return;
        p = width(pos);
        pan?.pan.setTargetAtTime(p, ctx.currentTime, .024);
        route.updateDelay();
      },
      dispose: () => {
        for (const node of nodes) node.disconnect();
        this.routes.delete(route);
      },
    };
    this.routes.add(route);
    return route;
  }

  dispose() {
    for (const route of this.routes) route.dispose();
    this.room?.disconnect();
    this.send.disconnect();
  }
}
