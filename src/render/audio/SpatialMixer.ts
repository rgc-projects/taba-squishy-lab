import { cancelAndHold, isAppleWebKit, isMobileDevice } from '../../platform/BrowserCompat';
import type { MasterChain } from './MasterChain';

export type AudioMixProfile = 'v31_classic' | 'v32_binaural';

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
const nearX = (x: number) => Math.max(-.34, Math.min(.34, x * .24));
const STATIC_PAN_STOPS = [-.55, -.275, 0, .275, .55] as const;

export class SpatialMixer {
  private readonly routes = new Set<SpatialPath & { refresh(): void }>();
  private readonly send: GainNode;
  private room?: ConvolverNode;
  private staticLanes?: { pan: number; input: AudioNode; dispose(): void }[];
  private quality = false;
  private profile: AudioMixProfile = 'v32_binaural';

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
    for (const route of this.routes) route.refresh();
  }

  setProfile(profile: AudioMixProfile) {
    if (this.profile === profile) return;
    this.profile = profile;
    for (const route of this.routes) route.refresh();
  }

  private get binaural() {
    if (isAppleWebKit() || isMobileDevice()) return false;
    return this.quality && this.profile === 'v32_binaural' && typeof this.ctx.createPanner === 'function';
  }

  /**
   * Static pan bus for one-shot transients. On Apple WebKit (iOS/iPadOS), reuse a
   * small set of pre-wired stereo lanes instead of allocating & detaching a new
   * StereoPannerNode + Convolver fan-in on every rapid shell crack.
   */
  transient(x: number): SpatialPath {
    if (!isAppleWebKit()) return this.path(x);
    if (!this.staticLanes) {
      this.staticLanes = STATIC_PAN_STOPS.map(stop => {
        const pan = this.ctx.createStereoPanner?.();
        const node = pan ?? this.ctx.createGain();
        if (pan) pan.pan.value = stop;
        node.connect(this.master.input);
        node.connect(this.send);
        return { pan: stop, input: node, dispose: () => node.disconnect() };
      });
    }
    const target = width(x);
    let best = this.staticLanes[2];
    let bestDist = Infinity;
    for (const lane of this.staticLanes) {
      const dist = Math.abs(lane.pan - target);
      if (dist < bestDist) { bestDist = dist; best = lane; }
    }
    return { input: best.input, move() {}, dispose() {} };
  }

  path(x: number): SpatialPath {
    // Keep a stable input for running beds and scheduled transients during A/B switches.
    const input = this.ctx.createGain();
    const bind = () => {
      const stage = this.binaural ? this.nearField(x) : this.stereo(x);
      input.connect(stage.input);
      stage.out.connect(this.master.input);
      stage.out.connect(this.send);
      return stage;
    };
    let stage = bind();
    const route = {
      input,
      refresh: () => {
        if (this.binaural === stage.binaural) return stage.updateDelay();
        input.disconnect();
        stage.dispose();
        stage = bind();
      },
      move(pos: number) {
        x = pos;
        stage.move(pos);
      },
      dispose: () => {
        if (!this.routes.delete(route)) return;
        input.disconnect();
        stage.dispose();
      },
    };
    this.routes.add(route);
    return route;
  }

  private nearField(x: number) {
    const ctx = this.ctx, pan = ctx.createPanner();
    pan.panningModel = 'HRTF';
    pan.distanceModel = 'inverse';
    pan.refDistance = .5;
    pan.rolloffFactor = 1;
    let p = nearX(x), lastMove = -1, lastPrune = ctx.currentTime;
    if (pan.positionX) {
      pan.positionX.value = p;
      pan.positionY.value = -.06;
      pan.positionZ.value = -.18;
    } else pan.setPosition(p, -.06, -.18);
    return {
      input: pan, out: pan, binaural: true, updateDelay() {},
      move(pos: number) {
        const next = nearX(pos);
        const now = ctx.currentTime;
        if (Math.abs(p - next) < .004 || (lastMove >= 0 && now - lastMove < .032)) return;
        p = next;
        lastMove = now;
        if (pan.positionX) {
          if (now - lastPrune >= .8) { cancelAndHold(pan.positionX, now); lastPrune = now; }
          pan.positionX.setTargetAtTime(p, now, .024);
        } else pan.setPosition(p, -.06, -.18);
      },
      dispose: () => pan.disconnect(),
    };
  }

  private stereo(x: number) {
    const ctx = this.ctx;
    const pan = ctx.createStereoPanner?.();
    const input = pan ?? ctx.createGain();
    const nodes: AudioNode[] = [input];
    let p = width(x), lastMove = -1, lastPrune = ctx.currentTime;
    if (pan) pan.pan.value = p;
    let out: AudioNode = input;
    let left: DelayNode | undefined, right: DelayNode | undefined;
    if (!isAppleWebKit() && pan && ctx.createChannelSplitter && ctx.createChannelMerger && ctx.createDelay) {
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
    return {
      input, out, binaural: false,
      updateDelay: () => {
        const now = ctx.currentTime;
        left?.delayTime.setTargetAtTime(this.quality ? delay(p) : 0, now, .032);
        right?.delayTime.setTargetAtTime(this.quality ? delay(-p) : 0, now, .032);
      },
      move(pos: number) {
        const next = width(pos);
        const now = ctx.currentTime;
        if (Math.abs(p - next) < .004 || (lastMove >= 0 && now - lastMove < .032)) return;
        p = next;
        lastMove = now;
        if (pan) {
          if (now - lastPrune >= .8) { cancelAndHold(pan.pan, now); lastPrune = now; }
          pan.pan.setTargetAtTime(p, now, .024);
        }
        this.updateDelay();
      },
      dispose: () => {
        for (const node of nodes) node.disconnect();
      },
    };
  }

  dispose() {
    for (const route of this.routes) route.dispose();
    if (this.staticLanes) {
      for (const lane of this.staticLanes) lane.dispose();
      this.staticLanes = undefined;
    }
    this.room?.disconnect();
    this.send.disconnect();
  }
}
