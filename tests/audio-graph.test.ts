import { afterEach, expect, it, vi } from 'vitest';
import { SeededRng } from '@rgc/game-kit/core';
import { down, pop, pos, setup } from './mock-audio';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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

it('builds each six-second stereo ambience on demand and crossfades cached loops', async () => {
  const { ctx, game, audio } = setup();
  await audio.unlock();
  // Keep the position of every grain near the loop seam reproducible.
  const rng = new SeededRng('ambient-beds');
  vi.stubGlobal('Math', Object.assign(Object.create(Math), { random: () => rng.next() }));
  expect(ctx.loops).toHaveLength(0);
  game.updateSettings({ ambientPreset: 'rain', masterVolume: .8, ambientVolume: .45, asmrVolume: 0 });
  const rain = ctx.loops[0];
  expect(rain.envelope.setTargetAtTime).toHaveBeenLastCalledWith(.8 * .45 * .22, 0, .14);
  expect(ctx.filters.slice(-2).map(f => [f.type, f.frequency.value])).toEqual([
    ['highpass', 180], ['lowpass', 3400],
  ]);
  ctx.currentTime = .25;
  game.updateSettings({ ambientVolume: .65 });
  expect(ctx.loops).toHaveLength(1);
  expect(rain.envelope.setTargetAtTime).toHaveBeenLastCalledWith(.8 * .65 * .22, .25, .14);
  game.updateSettings({ ambientPreset: 'cafe_hearth' });
  expect(rain.envelope.setTargetAtTime).toHaveBeenLastCalledWith(0, .25, .14);
  expect(rain.stop.mock.calls[0][0]).toBeGreaterThan(.25);
  const hearth = ctx.loops[1];
  expect(ctx.filters.at(-2)?.type).toBe('lowshelf');
  expect(ctx.filters.at(-2)?.gain.value).toBeGreaterThan(0);
  expect(ctx.filters.at(-1)?.frequency.value).toBe(1850);

  const brightness = [rain, hearth].map(source => {
    const buffer = source.buffer as unknown as AudioBuffer;
    expect(buffer.duration).toBe(6);
    const l = buffer.getChannelData(0), r = buffer.getChannelData(1);
    expect(l.length).toBe(6 * ctx.sampleRate);
    expect(l.length).toBe(r.length);
    let power = 0, cross = 0, delta = 0;
    for (let i = 0; i < l.length; i++) {
      power += l[i] ** 2 + r[i] ** 2;
      cross += l[i] * r[i];
      if (i) delta += (l[i] - l[i - 1]) ** 2 + (r[i] - r[i - 1]) ** 2;
    }
    expect(power / l.length).toBeGreaterThan(.001);
    expect(Math.abs(2 * cross / power)).toBeLessThan(.3);
    const seam = (l[0] - l.at(-1)!) ** 2 + (r[0] - r.at(-1)!) ** 2;
    expect(seam).toBeLessThan(100 * delta / l.length);
    return delta / power;
  });
  expect(brightness[1]).toBeLessThan(brightness[0]);
  game.updateSettings({ ambientPreset: 'rain' });
  expect(ctx.loops[2].buffer).toBe(rain.buffer);
  expect(ctx.createBuffer.mock.calls.filter(([, frames]) => frames === ctx.sampleRate * 6)).toHaveLength(2);
  game.updateSettings({ ambientPreset: 'off' });
  expect(ctx.loops[2].envelope.setTargetAtTime).toHaveBeenLastCalledWith(0, .25, .14);
  audio.dispose();
  expect(ctx.loops.every(s => s.stop.mock.calls.length && s.disconnect.mock.calls.length)).toBe(true);
});

it('restores pre-unlock ambience, suspends background tabs and removes its visibility listener', async () => {
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', doc);
  const remove = vi.spyOn(doc, 'removeEventListener');
  const { ctx, game, audio } = setup();
  game.updateSettings({ ambientPreset: 'rain' });
  expect(ctx.createBuffer).not.toHaveBeenCalled();
  await audio.unlock();
  expect(ctx.loops).toHaveLength(1);
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  expect(ctx.suspend).toHaveBeenCalledOnce();
  await audio.unlock();
  expect(ctx.resume).not.toHaveBeenCalled();
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  expect(ctx.resume).toHaveBeenCalledOnce();
  expect(ctx.loops).toHaveLength(1);
  audio.dispose();
  expect(remove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
});

it('plays distinct spoon strokes for a shell, custard and slime and a muted press for a stamp', async () => {
  const { ctx, game, audio, platform } = setup();
  await audio.unlock({ shellEnabled: true, shellAudioKind: 'sugar' });
  game.setTool('spoon');
  function press(toy: 'crystal_berry' | 'custard_pudding' | 'galaxy_slime' | 'taba_paw') {
    ctx.currentTime++;
    game.selectToy(toy);
    const start = ctx.samples.length;
    game.beginFingerContact(1, pos, down);
    return ctx.samples.slice(start).map(s => s.bank);
  }
  expect(press('crystal_berry')).toEqual(['tap_sugar', 'ceramic_clink']);
  expect(press('custard_pudding')).toEqual(['ceramic_clink']);
  await vi.waitFor(() => expect(ctx.samples.at(-1)?.bank).toBe('custard_wobble'));
  expect(ctx.samples.at(-1)?.when).toBeCloseTo(ctx.currentTime + .045);
  expect(ctx.samples.at(-2)?.filter?.frequency.value).toBe(2600);
  expect(press('galaxy_slime')).toEqual(['slime_pop']);
  game.setTool('stamp');
  expect(press('taba_paw')).toEqual(['foam_exhale']);
  expect(ctx.samples.at(-1)?.filter?.frequency.value).toBe(1800);
  expect(platform.vibrate.mock.calls.filter(([kind]) => kind === 'poke')).toHaveLength(1);
  audio.dispose();
});

it('sets ordinary glaze with a drizzle and freezes it with filtered air and staggered ice', async () => {
  const { ctx, game, audio, platform } = setup();
  await audio.unlock({ mode: 'craft', shellEnabled: true, shellAudioKind: 'icing' });
  await audio.unlock({ shellEnabled: true, shellAudioKind: 'sugar' });
  game.updateRecipe({ shellEnabled: true });
  await Promise.resolve();
  expect(ctx.samples.map(s => [s.bank, s.when])).toEqual([['pour', 0], ['icing_crack', .55]]);
  ctx.currentTime = 1;
  game.triggerFreezeSpray();
  await Promise.resolve();
  const air = ctx.sources.find(s => s.name === 'noise')!;
  expect(air.start.mock.calls[0][2]).toBe(.65);
  expect(air.envelope.linearRampToValueAtTime.mock.calls[0][0]).toBe(.016);
  const ice = ctx.samples.slice(2);
  expect(ice.map(s => s.bank)).toEqual(['sugar_crack', 'sprinkle', 'sugar_crack', 'icing_crack']);
  expect(ice.every((s, i) => s.when > (i ? ice[i - 1].when : 1))).toBe(true);
  expect(platform.vibrate).toHaveBeenLastCalledWith('pour');
  audio.dispose();
});

it('spaces out pouring sounds, chimes once on completion and snaps once per seal', async () => {
  const { ctx, game, audio, platform } = setup();
  await audio.unlock({ mode: 'craft' });
  game.enterCraftMode();
  game.beginCraftPour();
  for (let frame = 1; frame <= 75; frame++) {
    ctx.currentTime = frame / 60;
    game.stepFixed();
  }
  expect(ctx.samples.filter(s => s.bank === 'pour').map(s => s.when)).toEqual([0, .5, 1]);
  expect(ctx.samples.filter(s => s.bank === 'tray_set')).toHaveLength(1);
  expect(platform.vibrate).toHaveBeenLastCalledWith('craft');
  for (const progress of [.6, .98, 1, .5, 1]) {
    ctx.currentTime += .1;
    game.setCraftBagSeal(progress);
  }
  expect(ctx.samples.filter(s => s.bank === 'bag_snap')).toHaveLength(2);
  audio.dispose();
});
