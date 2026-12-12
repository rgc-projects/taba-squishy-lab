import { afterEach, expect, it, vi } from 'vitest';
import { GameEngine } from '../src/core/GameEngine';
import type { PlatformBridge } from '../src/platform/PlatformBridge';
import { AsmrAudioEngine } from '../src/render/audio/AsmrAudioEngine';

// Record scheduled Web Audio nodes without needing a sound device in CI.
function audioGraph() {
  const node = { connect: (target: unknown) => target, disconnect() {} };
  const param = () => ({
    value: 0, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(),
  });
  const sources: { start: number; stop: number; playbackRate: { value: number }; frequency: ReturnType<typeof param> }[] = [];
  const filters: { type: string }[] = [];
  function source() {
    const timing = { start: 0, stop: 0, playbackRate: param(), frequency: param() };
    sources.push(timing);
    return { ...node, ...timing, start(t: number) { timing.start = t; }, stop(t: number) { timing.stop = t; } };
  }
  const clock = { currentTime: 0 };
  class Context {
    state = 'running';
    sampleRate = 48000;
    get currentTime() { return clock.currentTime; }
    createGain() { return { ...node, gain: param() }; }
    createDynamicsCompressor() { return { ...node, threshold: param(), ratio: param() }; }
    createBiquadFilter() {
      const filter = { ...node, type: '', frequency: param(), Q: param() };
      filters.push(filter);
      return filter;
    }
    createBufferSource = source;
    createOscillator = source;
    async decodeAudioData() { return { duration: 1 }; }
    async close() {}
  }
  vi.stubGlobal('window', { AudioContext: Context });
  vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
  return { clock, sources, filters };
}

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['dark_chocolate', 420, 240, .045],
  ['amber_tanghulu', 1450, 920, .038],
  ['frosted_icing', 720, 410, .040],
] as const)('schedules the tap, snap, collapse and ceramic ping for %s', async (style, from, to, duration) => {
  const { clock, sources, filters } = audioGraph();
  const game = new GameEngine(), vibrate = vi.fn();
  const audio = new AsmrAudioEngine(game.bus, { vibrate } as unknown as PlatformBridge);
  await audio.unlock();
  game.updateRecipe({ shellStyle: style, shellEnabled: true, bagEnabled: false });
  const pos = { x: 0, y: 1.68, z: 0 }, center = { x: 0, y: .87, z: 0 };
  game.beginFingerContact(1, pos, { x: 0, y: -1, z: 0 });
  expect(sources[0].frequency.setValueAtTime).toHaveBeenCalledWith(from, 0);
  expect(sources[0].frequency.exponentialRampToValueAtTime).toHaveBeenCalledWith(to, duration * .74);
  expect(sources[0].stop).toBe(duration);
  expect(sources[1].stop).toBe(.06);
  expect(vibrate.mock.calls).toEqual([['ui']]);
  const plate = game.shell.plates[0];
  function pressUntil(stage: typeof plate.stage) {
    for (let i = 0; i < 60 && plate.stage !== stage; i++) {
      clock.currentTime += 1 / 60;
      game.shell.stepShards(1 / 60);
      game.shell.applyPressure(pos, center, .9, 0, 1 / 60, game.bus);
    }
    expect(plate.stage).toBe(stage);
    expect(vibrate).toHaveBeenLastCalledWith(stage === 'shattered' ? 'shatter' : 'crack');
    return sources.filter(s => s.start >= clock.currentTime);
  }
  const [snap] = pressUntil('cracked');
  expect(filters.at(-1)?.type).toBe('highpass');
  expect(snap.stop - snap.start).toBeCloseTo(.14);
  const [crush, foam] = pressUntil('buckled');
  expect(crush.stop - crush.start).toBeCloseTo(.24);
  expect(crush.playbackRate.value).toBeLessThan(snap.playbackRate.value);
  expect(foam.stop - foam.start).toBeCloseTo(.17);
  const [, , ping] = pressUntil('shattered');
  expect(ping.start - clock.currentTime).toBeCloseTo(.14);
  expect(ping.stop - ping.start).toBeCloseTo(.18);
  expect(filters.at(-1)?.type).toBe('highpass');
  // Neighboring hairlines must not replace a heavy pulse on the same frame.
  game.bus.emit('shell:crack', { pos, styleId: style, audioKind: game.shell.audioKind, intensity: .42, plateId: 2 });
  expect(vibrate).toHaveBeenLastCalledWith('shatter');
  audio.dispose();
});
