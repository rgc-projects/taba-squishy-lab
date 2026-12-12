import type { MasterChain } from './MasterChain';

// Sparse, asymmetric early reflections. Keep the direct sound out of the wet path.
function tabletop(ctx: AudioContext) {
  const ir = ctx.createBuffer(2, Math.round(ctx.sampleRate * .085), ctx.sampleRate);
  for (let ear = 0; ear < 2; ear++) {
    const data = ir.getChannelData(ear);
    for (let i = 0; i < 52; i++) {
      const t = .003 + (i + Math.random()) * .081 / 52;
      data[Math.floor(t * ctx.sampleRate)] = (i % 2 ? -1 : 1) * .48 * Math.exp(-t * 48);
    }
  }
  return ir;
}

export interface SpatialPath {
  input: AudioNode;
  move(x: number): void;
  dispose(): void;
}

export class SpatialMixer {
  private readonly routes = new Set<SpatialPath & { wire(): void }>();
  private send?: GainNode;
  private room?: ConvolverNode;
  private quality?: boolean;

  constructor(private readonly ctx: AudioContext, private readonly master: MasterChain, highQuality: boolean) {
    this.configure(highQuality);
  }

  configure(highQuality: boolean) {
    if (this.quality === highQuality) return;
    this.quality = highQuality;
    this.send?.disconnect();
    this.room?.disconnect();
    this.send = this.room = undefined;
    if (highQuality && this.ctx.createConvolver) {
      const room = this.room = this.ctx.createConvolver();
      room.normalize = false;
      room.buffer = tabletop(this.ctx);
      this.send = this.ctx.createGain();
      this.send.gain.value = .045;
      this.send.connect(room).connect(this.master.input);
    }
    for (const route of this.routes) route.wire();
  }

  path(x: number): SpatialPath {
    const ctx = this.ctx;
    const pan = ctx.createStereoPanner?.();
    const input = pan ?? ctx.createGain();
    const nodes: AudioNode[] = [input];
    let left: DelayNode | undefined, right: DelayNode | undefined;
    const width = (pos: number) => Math.max(-.55, Math.min(.55, pos * .36));
    let p = width(x);
    if (pan) pan.pan.value = p;

    const disconnect = () => {
      for (const node of nodes) node.disconnect();
      nodes.length = 1;
      left = right = undefined;
    };
    const route = {
      input,
      wire: () => {
        disconnect();
        let out: AudioNode = input;
        if (this.quality && pan && ctx.createChannelSplitter && ctx.createChannelMerger && ctx.createDelay) {
          const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
          left = ctx.createDelay(.001);
          right = ctx.createDelay(.001);
          left.delayTime.value = Math.max(0, p) * (.0004 / .55);
          right.delayTime.value = Math.max(0, -p) * (.0004 / .55);
          input.connect(split);
          split.connect(left, 0).connect(merge, 0, 0);
          split.connect(right, 1).connect(merge, 0, 1);
          nodes.push(split, left, right, merge);
          out = merge;
        }
        out.connect(this.master.input);
        if (this.send) out.connect(this.send);
      },
      move(pos: number) {
        p = width(pos);
        const now = ctx.currentTime;
        pan?.pan.setTargetAtTime(p, now, .024);
        left?.delayTime.setTargetAtTime(Math.max(0, p) * (.0004 / .55), now, .024);
        right?.delayTime.setTargetAtTime(Math.max(0, -p) * (.0004 / .55), now, .024);
      },
      dispose: () => {
        disconnect();
        this.routes.delete(route);
      },
    };
    route.wire();
    this.routes.add(route);
    return route;
  }

  dispose() {
    for (const route of this.routes) route.dispose();
    this.room?.disconnect();
    this.send?.disconnect();
  }
}
