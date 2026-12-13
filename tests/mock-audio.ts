import { vi } from 'vitest';
import { GameEngine } from '../src/core/GameEngine';
import type { PlatformBridge } from '../src/platform/PlatformBridge';
import { AsmrAudioEngine } from '../src/render/audio/AsmrAudioEngine';

class Param {
  value = 0;
  setValueAtTime = vi.fn((value: number, _when: number) => { this.value = value; });
  setTargetAtTime = vi.fn((_value: number, _when: number, _tau: number) => {});
  linearRampToValueAtTime = vi.fn((_value: number, _when: number) => {});
  exponentialRampToValueAtTime = vi.fn((_value: number, _when: number) => {});
  setValueCurveAtTime = vi.fn((_values: Float32Array, _when: number, _duration: number) => {});
  cancelScheduledValues = vi.fn();
  cancelAndHoldAtTime = vi.fn((_when: number) => {});
}

class Node {
  outputs: Node[] = [];
  connect<T extends Node>(dest: T) {
    this.outputs.push(dest);
    return dest;
  }
  disconnect = vi.fn(() => { this.outputs.length = 0; });
}

interface Clip { name: string; duration: number }

class Filter extends Node {
  type = '';
  frequency = new Param();
  gain = new Param();
  Q = new Param();
}

class Gain extends Node {
  gain = new Param();
}

class Source extends Node {
  buffer!: Clip;
  loop = false;
  playbackRate = new Param();
  start = vi.fn((_when: number, _offset?: number, _duration?: number) => {});
  stop = vi.fn((_when?: number) => {});
  onended?: () => void;
  get when() { return this.start.mock.calls[0][0]; }
  get name() { return this.buffer.name; }
  get bank() { return this.name.replace(/_\d+\.mp3$/, ''); }
  get filter() { return this.outputs[0] instanceof Filter ? this.outputs[0] : undefined; }
  get envelope(): Param {
    const level = this.filter ? this.filter.outputs[0] : this.outputs[0];
    if (!(level instanceof Gain)) throw new Error('Missing source gain');
    return level.gain;
  }
}

export class MockAudio {
  currentTime = 0;
  state = 'running';
  sampleRate = 48000;
  destination = new Node();
  sources: Source[] = [];
  suspend = vi.fn(async () => { this.state = 'suspended'; });
  resume = vi.fn(async () => { this.state = 'running'; });
  close = vi.fn(async () => { this.state = 'closed'; });
  createOscillator = vi.fn(() => { throw new Error('Unexpected synthesized audio'); });
  createBufferSource = () => {
    const source = new Source();
    this.sources.push(source);
    return source;
  };
  createBuffer = vi.fn((channels: number, length: number, rate: number) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { name: 'noise', duration: length / rate, getChannelData: (i: number) => data[i] };
  });
  createGain = vi.fn(() => new Gain());
  createStereoPanner = vi.fn(() => Object.assign(new Node(), { pan: new Param() }));
  createChannelSplitter = vi.fn(() => new Node());
  createChannelMerger = vi.fn(() => new Node());
  createDelay = vi.fn(() => Object.assign(new Node(), { delayTime: new Param() }));
  createWaveShaper = vi.fn(() => Object.assign(new Node(), { curve: null as Float32Array | null, oversample: 'none' }));
  createConvolver = vi.fn(() => Object.assign(new Node(), { buffer: null }));
  createDynamicsCompressor = vi.fn(() => Object.assign(new Node(), {
    threshold: new Param(), ratio: new Param(), knee: new Param(), attack: new Param(), release: new Param(),
  }));
  createBiquadFilter = vi.fn(() => new Filter());
  decodeAudioData = vi.fn(async (bytes: ArrayBuffer) => {
    const name = new TextDecoder().decode(bytes).split('/').pop()!;
    return { name, duration: name.includes('loop') ? 2.8 : .65 };
  });

  get samples() { return this.sources.filter(s => s.name !== 'noise'); }
  get loops() { return this.sources.filter(s => s.loop); }
  get gains() { return this.createGain.mock.results.map(r => r.value.gain as Param); }
  get filters() { return this.createBiquadFilter.mock.results.map(r => r.value as ReturnType<MockAudio['createBiquadFilter']>); }
  get delays() { return this.createDelay.mock.results.map(r => r.value.delayTime as Param); }
  get pans() { return this.createStereoPanner.mock.results.map(r => r.value.pan as Param); }
}

export function mockAudio(available = true) {
  const ctx = new MockAudio();
  const fetch = vi.fn(async (url: string, _options: { signal: AbortSignal }) => ({
    ok: available,
    arrayBuffer: async () => new TextEncoder().encode(url).buffer,
  }));
  vi.stubGlobal('window', { AudioContext: class { constructor() { return ctx; } } });
  vi.stubGlobal('fetch', fetch);
  return { ctx, fetch };
}

export const pos = { x: 0, y: 1.68, z: 0 }, down = { x: 0, y: -1, z: 0 };
export const touch = { pos, audioProfile: 'silicone', bagEnabled: true, shellIntact: 0 } as const;
export const pop = { pos, intensity: .9, bubbleId: 0, remaining: 0 };

export function setup(available = true) {
  const { ctx, fetch } = mockAudio(available);
  const game = new GameEngine({ sandboxMode: true });
  const platform = { vibrate: vi.fn(), hapticsEnabled: true };
  const audio = new AsmrAudioEngine(game.bus, platform as unknown as PlatformBridge);
  const strain = { ...game.telemetry, ...touch, isInteracting: true, fingerSpeed: .25,
    activeFingerCount: 1, peakCompression: .8, strainEnergy: .6, addin: 'none' as const };
  return { ctx, fetch, game, bus: game.bus, platform, audio, strain };
}
