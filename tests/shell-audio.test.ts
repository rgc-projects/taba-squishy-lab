import { afterEach, expect, it, vi } from 'vitest';
import { SHELL_STYLES, TOY_CATALOG } from '../src/core/data/toys';
import { GameEngine } from '../src/core/GameEngine';
import type { PlatformBridge } from '../src/platform/PlatformBridge';
import { AsmrAudioEngine } from '../src/render/audio/AsmrAudioEngine';
import { AudioBank } from '../src/render/audio/AudioBank';
import { mockAudio } from './mock-audio';

const pos = { x: 0, y: 1.68, z: 0 }, down = { x: 0, y: -1, z: 0 };
const touch = { pos, audioProfile: 'silicone', bagEnabled: true, shellIntact: 0 } as const;
const contact = { pos, intensity: .9, styleId: 'dark_chocolate', audioKind: 'choco', plateId: 0 } as const;
const pop = { pos, intensity: .9, bubbleId: 0, remaining: 0 };

function setup(available = true) {
  const { ctx, fetch } = mockAudio(available);
  const game = new GameEngine({ sandboxMode: true });
  const platform = { vibrate: vi.fn(), hapticsEnabled: true };
  const audio = new AsmrAudioEngine(game.bus, platform as unknown as PlatformBridge);
  const strain = { ...game.telemetry, ...touch, isInteracting: true, fingerSpeed: .25,
    activeFingerCount: 1, peakCompression: .8, strainEnergy: .6, addin: 'none' as const };
  return { ctx, fetch, game, bus: game.bus, platform, audio, strain };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('leaves ASMR contact sounds on while silencing order fanfare in cinema mode', async () => {
  const { ctx, audio, game, bus, platform } = setup();
  await audio.unlock();
  bus.emit('cinema:changed', { enabled: true });
  bus.emit('order:completed', { def: game.progress.getCurrentOrderDef(), coins: 35 });
  expect(ctx.samples).toHaveLength(0);
  expect(platform.vibrate).not.toHaveBeenCalled();
  bus.emit('bubble:pop', pop);
  expect(ctx.samples.map(s => s.bank)).toEqual(['slime_pop']);
  bus.emit('cinema:changed', { enabled: false });
  game.deliverCustomerOrder();
  expect(ctx.samples.map(s => s.bank)).toContain('tray_set');
  audio.dispose();
});

it('retires active and scheduled sounds on mute, recoat and rapid toy replacement', async () => {
  const { ctx, audio, game, bus } = setup();
  await audio.unlock();
  for (const toy of TOY_CATALOG) {
    ctx.currentTime += .5;
    game.selectToy(toy.id);
    game.updateRecipe({ shellEnabled: false, bagEnabled: true });
    const start = ctx.sources.length;
    for (let id = 0; id < 5; id++) game.beginFingerContact(id, pos, down);
    game.stepFixed();
    expect(ctx.sources.slice(start).some(s => s.loop && s.bank === 'bag_loop')).toBe(true);
    game.updateSettings({ highQuality: false });
    game.updateRecipe({ bagEnabled: false, shellEnabled: true });
    game.moveFingerContact(1, pos, down, { x: 1, y: 0, z: 0 });
    game.stepFixed();
    const wrapper = ctx.sources.slice(start).find(s => s.loop && s.bank === 'bag_loop');
    expect(wrapper?.stop.mock.calls.at(-1)?.[0]).toBeCloseTo(ctx.currentTime + .14);
    bus.emit('shell:shatter', { ...contact, normal: down, color: '#fff', shatteredCount: 1, totalPlates: 28 });
    const flakes = ctx.sources.filter(s => s.when > ctx.currentTime);
    expect(flakes.length).toBeGreaterThan(0);
    game.recoatShell();
    for (const s of flakes) expect(s.stop.mock.calls.at(-1)?.[0]).toBeLessThan(s.when);
    bus.emit('craft:sprinkle_fx', { addin: 'star_charms' });
    game.updateSettings({ masterVolume: 0, highQuality: true });
    expect(ctx.sources.slice(start).every(s => s.stop.mock.calls.length > 0)).toBe(true);
    const muted = ctx.sources.length;
    ctx.currentTime += .4;
    bus.emit('bubble:pop', pop);
    bus.emit('shell:tap', contact);
    bus.emit('craft:pour_fx', { paletteId: 'test' });
    game.stepFixed();
    expect(ctx.sources).toHaveLength(muted);
    game.updateSettings({ masterVolume: 1 });
    bus.emit('bubble:pop', pop);
    expect(ctx.samples.at(-1)?.bank).toBe('slime_pop');
    expect(ctx.sources.at(-1)?.when).toBe(ctx.currentTime);
    game.selectToy('taba_paw');
    expect(ctx.sources.at(-1)?.stop).toHaveBeenCalled();
    for (const s of ctx.sources.slice(start)) s.onended?.();
  }
  audio.dispose();
  expect(ctx.close).toHaveBeenCalledOnce();
});

it('reports the fastest active finger in 3D on each fixed step, including idle', () => {
  const game = new GameEngine();
  const speeds: number[] = [];
  game.bus.on('squish:strain', e => speeds.push(e.fingerSpeed));
  expect(game.telemetry.fingerSpeed).toBe(0);
  game.beginFingerContact(1, pos, down);
  game.beginFingerContact(2, pos, down);
  game.moveFingerContact(1, pos, down, { x: 2, y: -3, z: 6 });
  game.moveFingerContact(2, pos, down, { x: 0, y: 0, z: -2 });
  game.stepFixed();
  game.endFingerContact(1);
  game.stepFixed();
  game.clearAllFingers();
  game.stepFixed();
  expect(speeds).toEqual([7, 2, 0]);
});

it('loads the 63 relative URLs once and shuffles full rounds without boundary repeats', async () => {
  const { ctx, fetch } = mockAudio();
  const bank = new AudioBank(ctx as unknown as AudioContext);
  expect(fetch).not.toHaveBeenCalled();
  expect(bank.pick('bag_snap')).toBeUndefined();
  const loading = bank.load();
  expect(fetch).toHaveBeenCalledTimes(63);
  await Promise.all([loading, bank.load()]);
  const urls = fetch.mock.calls.map(([url]) => url);
  expect(new Set(urls).size).toBe(63);
  for (const [name, count] of Object.entries({ tap_choco: 4, tap_sugar: 3, choco_flake: 4 })) {
    expect(urls.filter(url => url.includes('/' + name + '_'))).toEqual(
      Array.from({ length: count }, (_, i) => `./audio/asmr/${name}_${i + 1}.mp3`));
  }
  expect(urls.every(url => /^\.\/audio\/asmr\/[a-z_]+_[1-5]\.mp3$/.test(url))).toBe(true);
  expect(ctx.decodeAudioData).toHaveBeenCalledTimes(63);
  const picks = Array.from({ length: 100 }, () => bank.pick('bag_snap'));
  for (let i = 0; i < picks.length; i += 5) expect(new Set(picks.slice(i, i + 5)).size).toBe(5);
  expect(picks.some((p, i) => i && picks[i - 1] === p)).toBe(false);
  expect(bank.pick('foam_loop')).toBe(bank.pick('foam_loop'));
  bank.dispose();
  expect(bank.pick('foam_loop')).toBeUndefined();
});

it.each([true, false])('uses only samples or physical noise across every event (loaded %s)', async available => {
  const { ctx, audio, game, bus, strain } = setup(available);
  await audio.unlock();
  bus.emit('shell:tap', contact);
  ctx.currentTime = .15;
  bus.emit('shell:crack', contact);
  ctx.currentTime = .35;
  bus.emit('shell:buckle', contact);
  ctx.currentTime = .6;
  bus.emit('shell:shatter', { ...contact, normal: down, color: '#fff', shatteredCount: 1, totalPlates: 12 });
  ctx.currentTime = 1;
  bus.emit('squish:impulse', { ...touch, intensity: .6 });
  bus.emit('squish:strain', strain);
  bus.emit('squish:release_wobble', { ...touch, stretchAmount: .7, wobbleEnergy: .2 });
  ctx.currentTime = 1.4;
  bus.emit('squish:release_wobble', { ...touch, audioProfile: 'foam', stretchAmount: 0, wobbleEnergy: 0 });
  bus.emit('bag:crinkle', { pos, intensity: 1 });
  bus.emit('bubble:pop', pop);
  bus.emit('craft:pour_fx', { paletteId: 'test' });
  bus.emit('craft:sprinkle_fx', { addin: 'star_charms' });
  bus.emit('craft:completed', { creation: game.saveCurrentToShowcase() });
  ctx.currentTime = 2;
  bus.emit('order:completed', { def: game.progress.getCurrentOrderDef(), coins: 1 });
  expect(ctx.createOscillator).not.toHaveBeenCalled();
  expect(ctx.samples.length > 0).toBe(available);
  const noise = ctx.sources.filter(s => s.name === 'noise');
  // Noise is reserved for missing recordings.
  expect(noise).toHaveLength(available ? 0 : 6);
  if (!available) {
    expect(new Set(noise.map(s => s.buffer)).size).toBe(1);
    expect(ctx.createBuffer).toHaveBeenCalledWith(1, 96000, 48000);
    expect(noise.at(-1)!.envelope.linearRampToValueAtTime.mock.calls[0][0]).toBeLessThanOrEqual(.018);
    const tap = noise[0];
    expect(tap.start.mock.calls[0][2]).toBeCloseTo(.005);
    expect(tap.filter?.type).toBe('lowpass');
    expect(tap.filter?.frequency.value).toBe(2600);
    expect(tap.envelope.linearRampToValueAtTime.mock.calls[0]).toEqual([(.22 + .2 * .9) * .045, .003]);
  }
  audio.dispose();
});

it.each([
  ['dark_chocolate', 'tap_choco', 'choco_crack', 'choco_buckle'],
  ['amber_tanghulu', 'tap_sugar', 'sugar_crack', 'sugar_crack'],
  ['frosted_icing', 'tap_choco', 'icing_crack', 'icing_crack'],
] as const)('plays the four pressure stages with material-specific scatter for %s', async (style, tap, crack, buckle) => {
  const { ctx, game, audio, platform } = setup();
  await audio.unlock();
  game.updateRecipe({ shellStyle: style, shellEnabled: true, bagEnabled: false });
  game.beginFingerContact(1, pos, down);
  expect(ctx.samples.map(s => s.bank)).toEqual([tap]);
  expect(platform.vibrate.mock.calls).toEqual([['ui']]);
  const plate = game.shell.plates[0];
  function pressUntil(stage: typeof plate.stage) {
    for (let i = 0; i < 60 && plate.stage !== stage; i++) {
      ctx.currentTime += 1 / 60;
      game.shell.stepShards(1 / 60);
      game.shell.applyPressure(pos, { x: 0, y: .87, z: 0 }, .9, 0, 1 / 60, game.bus);
    }
    expect(plate.stage).toBe(stage);
    expect(platform.vibrate).toHaveBeenLastCalledWith(stage === 'shattered' ? 'shatter' : 'crack');
    return ctx.samples.filter(s => s.when >= ctx.currentTime);
  }
  expect(pressUntil('cracked')[0].bank).toBe(crack);
  const collapse = pressUntil('buckled');
  const chocolate = style === 'dark_chocolate', sugar = style === 'amber_tanghulu';
  expect(collapse.map(s => s.bank)).toEqual(chocolate ? [buckle, crack] : [buckle]);
  if (chocolate) expect(collapse[1].when - ctx.currentTime).toBeCloseTo(.042, 5);
  const [primary, ...scatter] = pressUntil('shattered');
  expect(primary.bank).toBe(crack);
  expect(primary.playbackRate.value).toBe(chocolate ? .84 : sugar ? .98 : .94);
  expect(primary.envelope.linearRampToValueAtTime.mock.calls[0][0]).toBe(chocolate ? .54 : .48);
  expect(scatter.length).toBeGreaterThanOrEqual(2);
  expect(scatter.length).toBeLessThanOrEqual(chocolate ? 4 : 3);
  if (!sugar) expect(ctx.samples.map(s => s.bank)).not.toContain('ceramic_clink');
  scatter.forEach((s, i) => {
    expect(s.bank).toBe(sugar ? 'ceramic_clink' : 'choco_flake');
    expect(s.filter?.type).toBe(sugar ? 'highpass' : 'lowpass');
    expect(s.filter?.frequency.value).toBe(chocolate ? 1750 : sugar ? 1600 : 2200);
    if (chocolate) expect(s.playbackRate.value).toBe(.88);
    expect(s.envelope.linearRampToValueAtTime.mock.calls[0][0]).toBeCloseTo(
      chocolate ? .18 - i * .025 : sugar ? .08 - i * .015 : .13, 5);
    expect(s.when).toBeGreaterThanOrEqual(ctx.currentTime + .055);
    expect(s.when).toBeLessThanOrEqual(ctx.currentTime + .24);
    if (i) expect(s.when).toBeGreaterThan(scatter[i - 1].when);
  });
  game.bus.emit('shell:crack', { ...contact, styleId: style, audioKind: game.shell.audioKind });
  expect(platform.vibrate).toHaveBeenLastCalledWith('shatter');
  audio.dispose();
});

it('smooths active 60 Hz movement without cancelling gain or scheduling future fades', async () => {
  vi.useFakeTimers();
  const { ctx, audio, bus, strain } = setup();
  await audio.unlock();
  for (let frame = 0; frame < 60; frame++) {
    ctx.currentTime = frame / 60;
    bus.emit('squish:strain', strain);
    vi.advanceTimersByTime(16);
  }
  for (const gain of ctx.gains) {
    expect(gain.cancelScheduledValues).not.toHaveBeenCalled();
    expect(gain.cancelAndHoldAtTime).not.toHaveBeenCalled();
  }
  const levels = ctx.gains.filter(g => g.setTargetAtTime.mock.calls.length === 60);
  expect(levels).toHaveLength(2);
  for (const level of levels) {
    expect(level.setTargetAtTime.mock.calls.every(([gain, time, tau], frame) =>
      gain > 0 && time === frame / 60 && tau === .042)).toBe(true);
  }

  // Exercise both browser implementations when the final frame times out.
  Object.assign(levels[1], { cancelAndHoldAtTime: undefined });
  vi.advanceTimersByTime(203);
  expect(levels[0].cancelAndHoldAtTime).not.toHaveBeenCalled();
  ctx.currentTime += .22;
  vi.advanceTimersByTime(1);
  expect(levels[0].cancelAndHoldAtTime).toHaveBeenCalledWith(ctx.currentTime);
  for (const level of levels) {
    expect(level.cancelScheduledValues).not.toHaveBeenCalled();
    expect(level.setTargetAtTime).toHaveBeenLastCalledWith(0, ctx.currentTime, .025);
  }
  for (const deck of ctx.loops) {
    expect(deck.stop).toHaveBeenLastCalledWith(ctx.currentTime + .14);
    deck.onended?.();
  }
  ctx.currentTime += .15;
  bus.emit('squish:strain', strain);
  expect(ctx.loops).toHaveLength(4);
  audio.dispose();
  expect(vi.getTimerCount()).toBe(0);
});

it('runs dual decks for toy and wrapper, then silences even a heavily compressed stationary hold', async () => {
  const { ctx, audio, bus, strain } = setup();
  await audio.unlock();
  bus.emit('squish:strain', strain);
  expect(ctx.loops.map(s => s.bank)).toEqual(['silicone_loop', 'bag_loop']);
  for (let i = 1; i <= 135; i++) {
    ctx.currentTime = i / 60;
    bus.emit('squish:strain', strain);
  }
  expect(ctx.loops).toHaveLength(4);
  for (const name of ['silicone_loop', 'bag_loop']) {
    const [a, b] = ctx.loops.filter(s => s.bank === name);
    expect(a.name).not.toBe(b.name);
    const [first, start, duration] = a.envelope.setValueCurveAtTime.mock.calls[0];
    expect([first[0], first.at(-1), start, duration]).toEqual([0, 1, 0, .025]);
    expect(b.when).toBeGreaterThanOrEqual(1.8);
    expect(b.when).toBeLessThanOrEqual(2.2);
    expect(a.stop).toHaveBeenCalledWith(b.when + .18);
    const curves = ctx.gains.flatMap(g => g.setValueCurveAtTime.mock.calls).filter(([, t]) => t === b.when);
    const outgoing = curves.find(([c]) => c[0] === 1)!;
    const incoming = curves.find(([c]) => c[0] === 0)!;
    expect(incoming[2]).toBe(.18);
    outgoing[0].forEach((v, i) => expect(v * v + incoming[0][i] ** 2).toBeCloseTo(1, 5));
    expect(b.playbackRate.setTargetAtTime).toHaveBeenCalled();
  }
  bus.emit('squish:strain', { ...strain, fingerSpeed: 0 });
  expect(ctx.gains.filter(g => g.setTargetAtTime.mock.calls.at(-1)?.[1] === ctx.currentTime)).toHaveLength(2);
  for (const s of ctx.loops) expect(s.stop).toHaveBeenLastCalledWith(ctx.currentTime + .14);
  ctx.currentTime += .2;
  bus.emit('squish:strain', { ...strain, fingerSpeed: 0 });
  expect(ctx.loops).toHaveLength(4);
  bus.emit('squish:strain', { ...strain, bagEnabled: false });
  expect(ctx.loops).toHaveLength(5);
  bus.emit('toy:changed', { toyId: 'cloud_bear' });
  expect(ctx.loops[4].stop).toHaveBeenLastCalledWith(ctx.currentTime + .14);
  audio.dispose();
});

it('uses a single recorded breath after a sticky release on slow-rise finishes', async () => {
  const { ctx, game, bus, audio, strain } = setup();
  await audio.unlock();
  bus.emit('bag:crinkle', { pos, intensity: .86 });
  bus.emit('bag:crinkle', { pos, intensity: .86 });
  expect(ctx.samples.map(s => s.bank)).toEqual(['bag_snap']);
  bus.emit('squish:strain', strain);
  bus.emit('squish:release_wobble', { ...touch, stretchAmount: .8, wobbleEnergy: 0 });
  expect(ctx.samples.at(-1)?.bank).toBe('silicone_peel');
  expect(ctx.loops.every(s => s.stop.mock.calls.at(-1)?.[0] === .14)).toBe(true);
  ctx.currentTime = .5;
  game.updateRecipe({ finish: 'memory_foam' });
  game.beginFingerContact(1, pos, down);
  game.endFingerContact(1);
  expect(ctx.samples.at(-1)?.bank).toBe('foam_exhale');
  expect(ctx.samples.filter(s => s.bank === 'foam_exhale')).toHaveLength(1);
  expect(ctx.samples.at(-1)?.envelope.linearRampToValueAtTime.mock.calls[0][1]).toBeCloseTo(.518);
  audio.dispose();
});

it('pours with rising pitch, separates sprinkles and coalesces order and tray completions', async () => {
  const { ctx, game, bus, platform, audio } = setup();
  await audio.unlock();
  bus.emit('craft:pour_fx', { paletteId: 'peach_sakura' });
  bus.emit('craft:sprinkle_fx', { addin: 'star_charms' });
  bus.emit('craft:completed', { creation: game.saveCurrentToShowcase() });
  bus.emit('order:completed', { def: game.progress.getCurrentOrderDef(), coins: 1 });
  expect(ctx.samples.map(s => s.bank)).toEqual(['pour', 'sprinkle', 'sprinkle', 'tray_set', 'ceramic_clink', 'ceramic_clink']);
  const [pour, a, b, , first, second] = ctx.samples;
  expect(pour.playbackRate.linearRampToValueAtTime.mock.calls[0][0]).toBeGreaterThan(pour.playbackRate.value);
  expect(a.name).not.toBe(b.name);
  expect(ctx.pans[1].value * ctx.pans[2].value).toBeLessThan(0);
  expect([first.when, second.when]).toEqual([.07, .155]);
  expect(platform.vibrate.mock.calls).toEqual([['pour'], ['ui'], ['craft']]);
  audio.dispose();
});

it('fades a stolen voice before its delayed stop and keeps eight active transients', async () => {
  const { ctx, bus, audio } = setup();
  await audio.unlock();
  for (let i = 0; i < 9; i++) {
    ctx.currentTime = i * .03;
    bus.emit('bubble:pop', { ...pop, intensity: 1 });
  }
  expect(ctx.samples).toHaveLength(9);
  expect(ctx.samples.filter(s => !s.stop.mock.calls.length)).toHaveLength(8);
  const stolen = ctx.samples[0];
  expect(stolen.envelope.cancelAndHoldAtTime).toHaveBeenCalledWith(ctx.currentTime);
  expect(stolen.envelope.setTargetAtTime).toHaveBeenCalledWith(0, ctx.currentTime, .004);
  expect(stolen.stop.mock.calls).toEqual([[ctx.currentTime + .018]]);
  const last = ctx.samples.at(-1)!;
  expect(last.bank).toBe('slime_pop');
  const end = last.when + last.buffer.duration / last.playbackRate.value;
  const env = ctx.gains.at(-1)!;
  expect(env.linearRampToValueAtTime.mock.calls[0]).toEqual([.5, last.when + .004]);
  expect(env.setValueAtTime.mock.calls[1][1]).toBeCloseTo(end - .026, 5);
  expect(env.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, end);
  last.onended?.();
  expect(last.disconnect).toHaveBeenCalled();
  audio.dispose();
  expect(last.stop).not.toHaveBeenCalled();
});

it('keeps the compressor and oversampled peak ceiling connected at both quality levels', async () => {
  const { ctx, game, audio } = setup();
  game.updateSettings({ highQuality: true, masterVolume: 1, asmrVolume: 1 });
  await audio.unlock();
  const comp = ctx.createDynamicsCompressor.mock.results[0].value;
  const limiter = ctx.createWaveShaper.mock.results[0].value;
  const master = ctx.createGain.mock.results[0].value;
  expect(ctx.filters[3].outputs).toEqual([comp]);
  expect([comp.threshold.value, comp.knee.value, comp.ratio.value, comp.attack.value, comp.release.value])
    .toEqual([-14, 16, 5, .0015, .09]);
  expect(comp.outputs).toEqual([limiter]);
  expect(limiter.oversample).toBe('2x');
  expect(limiter.curve.at(-1)).toBeCloseTo(Math.tanh(1), 6);
  expect(limiter.outputs).toEqual([master]);
  expect(master.gain.value).toBe(.78);
  expect(master.outputs).toEqual([ctx.destination]);
  game.updateSettings({ highQuality: false });
  expect(comp.outputs).toEqual([limiter]);
  expect(limiter.outputs).toEqual([master]);
  audio.dispose();
});

it('ramps ITD and room sends without disconnecting active routes when quality changes', async () => {
  const { ctx, game, bus, platform, audio, strain } = setup();
  game.updateSettings({ highQuality: false, hapticsEnabled: false });
  await audio.unlock();
  bus.emit('squish:strain', { ...strain, contactPos: { ...pos, x: 4 }, bagEnabled: false });
  expect(platform.hapticsEnabled).toBe(false);
  expect(ctx.createConvolver).not.toHaveBeenCalled();
  expect(ctx.createWaveShaper).toHaveBeenCalledOnce();
  expect(ctx.delays.map(d => d.value)).toEqual([0, 0]);
  expect(ctx.pans[0].value).toBe(.55);
  expect(ctx.filters.slice(0, 4).map(f => [f.type, f.frequency.value, f.gain.value])).toEqual([
    ['highpass', 35, 0], ['lowshelf', 210, 1.2], ['peaking', 3700, -1], ['highshelf', 7600, -1.5],
  ]);
  game.updateSettings({ highQuality: true, masterVolume: .8, asmrVolume: .5 });
  expect(ctx.gains[0].setTargetAtTime).toHaveBeenLastCalledWith(.4 * .78, 0, .018);
  expect(ctx.createConvolver).toHaveBeenCalledTimes(1);
  expect(ctx.createBuffer).toHaveBeenCalledWith(2, 3264, 48000);
  expect(ctx.createWaveShaper).toHaveBeenCalledTimes(1);
  expect(ctx.delays[0].setTargetAtTime.mock.calls[0][0]).toBeCloseTo(.0004, 7);
  expect(ctx.gains[1].setTargetAtTime).toHaveBeenLastCalledWith(.04, 0, .012);
  ctx.currentTime = .1;
  bus.emit('squish:strain', { ...strain, contactPos: { ...pos, x: -4 }, bagEnabled: false });
  expect(ctx.pans[0].setTargetAtTime).toHaveBeenLastCalledWith(-.55, .1, .024);
  expect(ctx.delays[1].setTargetAtTime.mock.calls.at(-1)?.[0]).toBeCloseTo(.0004, 7);
  game.updateSettings({ highQuality: false });
  expect(ctx.delays[1].setTargetAtTime).toHaveBeenLastCalledWith(0, .1, .032);
  expect(ctx.gains[1].setTargetAtTime).toHaveBeenLastCalledWith(0, .1, .012);
  expect(ctx.createStereoPanner.mock.results[0].value.disconnect).not.toHaveBeenCalled();
  audio.dispose();
  bus.emit('bubble:pop', pop);
  expect(platform.vibrate).not.toHaveBeenCalled();
  expect(ctx.close).toHaveBeenCalledOnce();
});

it('keeps the dry stereo path and sample-rate-matched room without delay nodes', async () => {
  const { ctx, audio, bus } = setup();
  ctx.sampleRate = 44100;
  Object.assign(ctx, { createDelay: undefined });
  await audio.unlock();
  bus.emit('bubble:pop', { ...pop, pos: { ...pos, x: -2 } });
  expect(ctx.createChannelSplitter).not.toHaveBeenCalled();
  expect(ctx.pans[0].value).toBe(-.55);
  expect(ctx.createBuffer).toHaveBeenCalledWith(2, Math.round(.068 * 44100), 44100);
  expect(ctx.createStereoPanner.mock.results[0].value.outputs).toHaveLength(2);
  audio.dispose();
});

it('aborts in-flight loads on dispose and never reopens a closed graph', async () => {
  const { ctx, audio, fetch } = setup();
  const pending = audio.unlock();
  audio.dispose();
  audio.dispose();
  await pending;
  await audio.unlock();
  expect(fetch.mock.calls.every(([, options]) => options.signal.aborted)).toBe(true);
  expect(ctx.decodeAudioData).not.toHaveBeenCalled();
  expect(ctx.close).toHaveBeenCalledOnce();
});

it('keeps the tabletop diffuse, DC-free and progressively darker in each ear', async () => {
  const { ctx, audio } = setup();
  await audio.unlock();
  const room = ctx.createConvolver.mock.results[0].value;
  expect(room.normalize).toBe(false);
  const ir = room.buffer as AudioBuffer;
  const brightness = (x: Float32Array) => x.reduce((v, y, i) => v + (y - (x[i - 1] ?? 0)) ** 2, 0)
    / x.reduce((v, y) => v + y * y, 0);
  for (let ear = 0; ear < 2; ear++) {
    const data = ir.getChannelData(ear);
    expect(data.filter(v => v !== 0).length).toBeGreaterThan(.9 * data.length);
    expect(data.slice(0, 120).every(v => !v)).toBe(true);
    expect(data.reduce((v, y) => v + y, 0)).toBeCloseTo(0, 5);
    expect(Math.sqrt(data.reduce((v, y) => v + y * y, 0))).toBeCloseTo(.85, 5);
    expect(brightness(data.slice(1800))).toBeLessThan(brightness(data.slice(180, 800)));
  }
  audio.dispose();
});

it('coalesces five concurrent presses across every toy, shell and wrapper combination', async () => {
  const { ctx, audio, bus, game } = setup();
  await audio.unlock();
  for (const toy of TOY_CATALOG) for (const shell of SHELL_STYLES) for (const bagEnabled of [true, false]) {
    ctx.currentTime += 1;
    game.selectToy(toy.id);
    game.updateRecipe({ shellStyle: shell.id, shellEnabled: true, bagEnabled });
    const first = ctx.samples.length;
    for (let id = 0; id < 5; id++) game.beginFingerContact(id, pos, down);
    if (bagEnabled) bus.emit('bag:crinkle', { pos, intensity: 1 });
    const sugar = shell.audioKind === 'sugar';
    const taps = ctx.samples.slice(first);
    expect(taps.map(s => s.bank)).toEqual([sugar ? 'tap_sugar' : 'tap_choco']);
    expect(taps[0].filter?.frequency.value).toBe(sugar ? 4000 : shell.audioKind === 'icing' ? 2400 : 1800);
    game.clearAllFingers();
  }
  audio.dispose();
});

it('uses one short material stroke on a bare press and reserves the snap for later motion', async () => {
  const { ctx, audio, bus, game } = setup();
  await audio.unlock();
  for (const toy of TOY_CATALOG) {
    ctx.currentTime += 1;
    game.selectToy(toy.id);
    game.updateRecipe({ shellEnabled: false, bagEnabled: true });
    const start = ctx.samples.length;
    for (let id = 0; id < 5; id++) game.beginFingerContact(id, pos, down);
    bus.emit('bag:crinkle', { pos, intensity: 1 });
    const bank = { silicone: 'silicone_loop', crispy: 'silicone_loop', custard: 'slime_loop',
      slime: 'slime_loop', foam: 'foam_loop', biscuit: 'foam_loop' }[toy.audioProfile];
    const hits = ctx.samples.slice(start);
    expect(hits.map(s => s.bank)).toEqual([bank]);
    expect(hits[0].loop).toBe(false);
    expect(hits[0].start.mock.calls[0][2]).toBe(.12);
    ctx.currentTime += .2;
    bus.emit('bag:crinkle', { pos, intensity: .1 });
    bus.emit('bag:crinkle', { pos, intensity: .95 });
    expect(ctx.samples.at(-1)?.bank).toBe('bag_snap');
    game.clearAllFingers();
  }
  audio.dispose();
});

it('fades an adjacent crack when a shatter needs the same bank in the same frame', async () => {
  const { ctx, audio, bus } = setup();
  await audio.unlock();
  bus.emit('shell:crack', contact);
  const shatter = { ...contact, normal: down, color: '#fff', shatteredCount: 1, totalPlates: 12 };
  for (let i = 0; i < 5; i++) bus.emit('shell:shatter', shatter);
  const cracks = ctx.samples.filter(s => s.bank === 'choco_crack');
  expect(cracks).toHaveLength(2);
  expect(cracks[0].envelope.cancelAndHoldAtTime).toHaveBeenCalledWith(0);
  expect(cracks[0].stop.mock.calls[0][0]).toBeCloseTo(.018);
  expect(cracks[1].stop).not.toHaveBeenCalled();
  expect(cracks[1].playbackRate.value).toBe(.84);
  audio.dispose();
});
