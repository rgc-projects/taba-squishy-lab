import * as T from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { SHELL_BY_ID } from '../src/core/data/toys';
import { DEFAULT_SHELL_TUNING } from '../src/core/systems/ShellSystem';
import { DISH_Y } from '../src/core/systems/ShellShards';
import type { AuditionCue } from '../src/render/audio/AsmrAudioEngine';
import { AUDIO_BANK_COUNTS, type Bank } from '../src/render/audio/MaterialProfiles';
import { MasterChain } from '../src/render/audio/MasterChain';
import { SpatialMixer } from '../src/render/audio/SpatialMixer';
import { InteractionController } from '../src/render/InteractionController';
import { CrispyGlazeLayer } from '../src/render/meshes/CrispyGlazeLayer';
import { IridescentBagMesh } from '../src/render/meshes/IridescentBagMesh';
import { createSculptedToy } from '../src/render/meshes/SculptedToyFactory';
import { down, dt, play, point } from './engine-fixture';
import { filmViolations } from './film-violations';
import { MockAudio, pos, setup, touch } from './mock-audio';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('moves an existing voice between native close-mic HRTF and stereo without replacing its input', () => {
  const ctx = new MockAudio(), context = ctx as unknown as AudioContext;
  const param = () => ({ value: 0, setTargetAtTime: vi.fn() });
  const createPanner = vi.fn(() => Object.assign(ctx.createGain(), {
    positionX: param(), positionY: param(), positionZ: param(),
  }));
  Object.assign(ctx, { createPanner });
  const master = new MasterChain(context, 1), mixer = new SpatialMixer(context, master, true);
  const route = mixer.path(2), input = route.input;
  const panner = createPanner.mock.results[0].value;
  expect(panner).toMatchObject({ panningModel: 'HRTF', distanceModel: 'inverse', refDistance: .5,
    rolloffFactor: 1, positionX: { value: .34 }, positionY: { value: -.06 }, positionZ: { value: -.18 } });
  expect(ctx.createStereoPanner).not.toHaveBeenCalled();
  route.move(-.5);
  expect(panner.positionX.setTargetAtTime).toHaveBeenCalledWith(-.12, 0, .024);
  mixer.setProfile('v31_classic');
  expect(route.input).toBe(input);
  expect(panner.disconnect).toHaveBeenCalledOnce();
  expect(ctx.pans[0].value).toBe(-.18);
  expect(ctx.delays[1].value).toBeGreaterThan(0);
  mixer.setProfile('v32_binaural');
  expect(createPanner.mock.results[1].value.positionX.value).toBe(-.12);
  mixer.configure(false);
  expect(ctx.delays.slice(-2).map(d => d.value)).toEqual([0, 0]);
  mixer.dispose();
  master.dispose();
});

it('falls back to stereo with far-ear delay when native panners are missing', () => {
  const ctx = new MockAudio(), context = ctx as unknown as AudioContext;
  const master = new MasterChain(context, .6), mixer = new SpatialMixer(context, master, true);
  mixer.path(2);
  expect(ctx.pans[0].value).toBe(.55);
  expect(ctx.delays[0].value).toBeCloseTo(.0004, 7);
  expect(ctx.delays[1].value).toBe(0);
  mixer.setProfile('v31_classic');
  expect(ctx.createStereoPanner).toHaveBeenCalledOnce();
  mixer.dispose();
  master.dispose();
});

it('meters post-master floats lazily, handles silence and releases only the analyser tap', async () => {
  const { ctx, audio } = setup();
  const analyser = Object.assign(ctx.createBiquadFilter(), {
    fftSize: 0, getFloatTimeDomainData: vi.fn((data: Float32Array) => { data.fill(0); data.fill(-.5, 0, 256); }),
  });
  const createAnalyser = vi.fn(() => analyser);
  Object.assign(ctx, { createAnalyser });
  expect(audio.attachLevelMeter()).toBeNull();
  await audio.unlock();
  expect(createAnalyser).not.toHaveBeenCalled();
  const master = ctx.createGain.mock.results[0].value;
  const meter = audio.attachLevelMeter()!;
  expect(analyser.fftSize).toBe(1024);
  expect(master.outputs).toEqual([ctx.destination, analyser]);
  expect(meter.sample()).toEqual({ rms: .25, peak: .5, db: 20 * Math.log10(.25) });
  analyser.getFloatTimeDomainData.mockImplementation(data => { data.fill(0); });
  expect(meter.sample()).toEqual({ rms: 0, peak: 0, db: -120 });
  meter.dispose();
  meter.dispose();
  expect(master.disconnect).toHaveBeenCalledWith(analyser);
  expect(analyser.disconnect).toHaveBeenCalledOnce();
  audio.attachLevelMeter();
  audio.dispose();
  expect(analyser.disconnect).toHaveBeenCalledTimes(2);
});

it('auditions every sample and layered cue on demand with independent haptics and no duplicate fetches', async () => {
  const { ctx, audio, platform, fetch } = setup();
  expect(audio.audioProfileMode).toBe('v32_binaural');
  await audio.unlock({ bagEnabled: false });
  const loaded = (bank: Bank) => fetch.mock.calls.some(([url]) => url.includes(`/${bank}_`));
  expect(loaded('choco_buckle')).toBe(false);
  expect(await audio.audition('shell:buckle', { pan: -.8, intensity: .5 })).toBe(true);
  expect(loaded('choco_buckle')).toBe(true);
  expect(ctx.samples.map(s => s.bank)).toEqual(['choco_buckle', 'choco_crack']);
  expect(ctx.pans[0].value).toBeCloseTo(-.8 * .36);
  expect(ctx.samples[0].envelope.linearRampToValueAtTime.mock.calls[0][0]).toBe(.23);
  expect(loaded('tray_set')).toBe(false);
  const cues: AuditionCue[] = ['craft:completed', 'craft:pour_fx', 'craft:pour_state', 'craft:sprinkle_fx', 'craft:bag_seal',
    'craft:glaze_coat', 'order:completed', 'customer:delivered', 'shell:tap', 'shell:crack', 'shell:buckle',
    'shell:shatter', 'tool:spoon_hit', 'tool:stamp_press', 'tool:freeze_spray', 'squish:impulse',
    'squish:strain', 'squish:release_wobble', 'bubble:pop', 'bag:crinkle'];
  for (const cue of [...cues, ...Object.keys(AUDIO_BANK_COUNTS) as Bank[]]) {
    ctx.currentTime += 3;
    const start = ctx.samples.length;
    expect(await audio.audition(cue, { shellKind: 'icing', toyProfile: 'foam' }), cue).toBe(true);
    const samples = ctx.samples.slice(start);
    expect(samples.length, cue).toBeGreaterThan(0);
    if (!cue.includes(':')) expect(samples[0].bank).toBe(cue);
    expect(samples.every(s => !s.loop)).toBe(true);
  }
  expect(fetch).toHaveBeenCalledTimes(Object.values(AUDIO_BANK_COUNTS).reduce((n, count) => n + count, 0));
  expect(platform.vibrate).not.toHaveBeenCalled();
  await audio.suspend();
  expect(await audio.audition('sprinkle')).toBe(false);
  audio.dispose();
  expect(await audio.audition('tray_set')).toBe(false);
});

it('can unlock from a soundboard gesture and drops a cue if disposed during decoding', async () => {
  const { ctx, audio } = setup();
  expect(await audio.audition('foam_loop')).toBe(true);
  const loading = audio.audition('shell:shatter', { shellKind: 'sugar' });
  audio.dispose();
  expect(await loading).toBe(false);
  expect(ctx.samples).toHaveLength(1);
});

it.each(['icing', 'sugar'] as const)('layers a warm %s buckle with an independently panned crisp accent', async audioKind => {
  const { audio, ctx, bus } = setup();
  const hit = { pos: point(.07), styleId: 'frosted_icing', intensity: .9, plateId: 0, audioKind } as const;
  await audio.unlock({ shellEnabled: true, shellAudioKind: audioKind });
  bus.emit('shell:buckle', hit);
  await Promise.resolve();
  const [primary, accent] = ctx.samples;
  expect(ctx.samples.map(s => s.bank)).toEqual([`${audioKind}_crack`, `${audioKind}_crack`]);
  expect(accent.name).not.toBe(primary.name);
  expect(primary.playbackRate.value).toBe(.90);
  expect(primary.filter?.frequency.value).toBe(audioKind === 'icing' ? 2400 : 3200);
  expect(accent.when - primary.when).toBeCloseTo(.026, 6);
  expect(ctx.pans[0].value * ctx.pans[1].value).toBeLessThan(0);
  const gains = ctx.samples.map(s => s.envelope.linearRampToValueAtTime.mock.calls[0][0]);
  expect(gains[1]).toBe(.14);
  expect(gains[0] + gains[1]).toBeLessThan(.55);
  ctx.currentTime++;
  audio.setMixProfile('v31_classic');
  bus.emit('shell:buckle', hit);
  await Promise.resolve();
  expect(ctx.samples).toHaveLength(3);
  expect(ctx.samples[2].playbackRate.value).toBe(audioKind === 'icing' ? .94 : .98);
  ctx.currentTime++;
  audio.setMixProfile('v32_binaural');
  bus.emit('shell:buckle', hit);
  bus.emit('shell:reset', { ...hit, color: '#fff' });
  await Promise.resolve();
  expect(ctx.samples).toHaveLength(4);
  audio.dispose();
});

it('warms gentle chocolate impacts, bounds jitter, and brightens only the new peel accents and releases', async () => {
  const { audio, ctx, bus, strain } = setup();
  audio.setMixProfile('v31_classic');
  await audio.unlock({ shellEnabled: true });
  const hit = { pos, audioKind: 'choco', styleId: 'dark_chocolate', intensity: .1, plateId: 0 } as const;
  bus.emit('shell:tap', hit);
  expect(ctx.samples[0].filter?.frequency.value).toBe(1800);
  audio.setMixProfile('v32_binaural');
  for (const stage of ['shell:tap', 'shell:crack'] as const) {
    for (const intensity of [.1, 1]) {
      ctx.currentTime++;
      bus.emit(stage, { ...hit, intensity });
      const rate = ctx.samples.at(-1)!.playbackRate.value;
      expect(rate).toBeGreaterThanOrEqual(.86);
      expect(rate).toBeLessThanOrEqual(.93);
    }
    expect(ctx.samples.at(-1)!.filter!.frequency.value).toBeGreaterThan(ctx.samples.at(-2)!.filter!.frequency.value);
  }
  ctx.currentTime++;
  bus.emit('squish:strain', { ...strain, bagEnabled: false, fingerSpeed: 2 });
  ctx.currentTime++;
  bus.emit('squish:release_wobble', { ...touch, stretchAmount: 1, wobbleEnergy: 1 });
  const peels = ctx.samples.filter(s => s.bank === 'silicone_peel');
  expect(peels.map(s => s.filter?.frequency.value)).toEqual([5400, 5400]);
  expect(peels.every(s => s.envelope.linearRampToValueAtTime.mock.calls[0][0] < .55)).toBe(true);
  audio.dispose();
});

it('applies threshold changes live and restores the calibrated 60 Hz pressure sequence', () => {
  const game = play('crystal_berry'), { shell, bus } = game;
  expect(shell.tuning).toEqual({ crackThreshold: .34, buckleThreshold: .72, shatterThreshold: 1,
    shatterCooldown: .20, sinkDepth: .03, shardBounce: .34, crackWidth: 1 });
  const plate = shell.plates[0], center = point(0, 1.08);
  const press = () => shell.applyPressure(pos, center, .9, 0, dt, bus);
  press();
  expect(shell.lastImpactPos).toEqual(pos);
  expect(shell.impactStrength).toBeGreaterThan(0);
  shell.setTuning({ crackThreshold: .03, buckleThreshold: .22, shatterThreshold: .45, crackWidth: 8 });
  expect(shell.tuning.crackWidth).toBe(2);
  press();
  expect(plate.stage).toBe('cracked');
  shell.setTuning({ buckleThreshold: .04 });
  press();
  expect(plate.stage).toBe('buckled');
  shell.setTuning({ shatterThreshold: .052, shatterCooldown: .42 });
  press();
  expect(plate.shattered).toBe(true);
  shell.resetTuning();
  expect(shell.tuning).toEqual(DEFAULT_SHELL_TUNING);
  game.recoatShell();
  const frames: number[] = [];
  let frame = 0;
  for (const stage of ['tap', 'crack', 'buckle', 'shatter'] as const) {
    bus.on(`shell:${stage}`, e => { if (!e.plateId) frames.push(frame); });
  }
  game.beginFingerContact(1, pos, down);
  for (frame = 1; frame < 60; frame++) game.stepFixed();
  expect(frames).toHaveLength(4);
  expect(frames[0]).toBe(0);
  expect(frames[1]).toBeGreaterThanOrEqual(11);
  expect(frames[2]).toBeGreaterThanOrEqual(frames[1] + 12);
  expect(frames[3]).toBeGreaterThanOrEqual(frames[2] + 12);
});

it('advances a single plate without propagating and completes a 220 ms peel after gameplay shatter', () => {
  const { shell, bus } = play('crystal_berry'), plate = shell.plates[0];
  const fired: string[] = [];
  for (const stage of ['tap', 'crack', 'buckle', 'shatter'] as const) {
    bus.on(`shell:${stage}`, e => fired.push(`${stage}:${e.plateId}`));
  }
  for (const stage of ['tap', 'crack', 'buckle'] as const) {
    shell.debugAdvancePlate(stage, bus);
    expect(plate.peel).toBe(0);
    expect(shell.impactStrength).toBeGreaterThan(0);
  }
  shell.debugAdvancePlate('shatter', bus);
  expect(fired).toEqual(['tap:0', 'crack:0', 'buckle:0', 'shatter:0']);
  expect(shell.plates.slice(1).every(p => p.stress === 0)).toBe(true);
  expect(shell.getShatteredCount()).toBe(1);
  expect(plate.peel).toBe(.01);
  expect(shell.impactStrength).toBe(1);
  expect(shell.lastImpactPos.y).toBeGreaterThan(shell.bounds.y);
  shell.step(.11);
  expect(plate.peel).toBeCloseTo(.505);
  expect(shell.impactStrength).toBeLessThan(1);
  shell.step(.11);
  expect(plate.peel).toBe(1);
  shell.debugAdvancePlate('shatter');
  expect(shell.plates[1].peel).toBe(.01);
  shell.reset(SHELL_BY_ID.dark_chocolate);
  expect(shell.plates.every(p => p.peel === 0)).toBe(true);
  expect(shell.impactStrength).toBe(0);
});

it('reflects the integrated impact speed once, dampens tumble and settles even at high restitution', () => {
  const { shell } = play('crystal_berry');
  shell.debugAdvancePlate('shatter');
  shell.setTuning({ shardBounce: .61 });
  const shard = shell.shards[0];
  Object.assign(shard, { x: 1.5, y: DISH_Y + .001, z: 0, vx: .5, vy: -2, vz: -.25, vrx: 2 });
  shell.step(dt);
  expect(shard.y).toBe(DISH_Y);
  expect(shard.vy).toBeCloseTo((2 + 11.5 * dt) * .61);
  expect(shard.vx).toBeCloseTo(.5 * .62);
  expect(shard.vz).toBeCloseTo(-.25 * .62);
  expect(shard.vrx).toBeLessThan(2);
  shell.step(dt);
  expect(shard.y).toBeGreaterThan(DISH_Y);
  for (let i = 0; i < 55; i++) {
    const falling = shard.vy < 0;
    shell.step(dt);
    if (falling) expect(shard.vy).toBeLessThanOrEqual(0);
  }
  expect(shard).toMatchObject({ y: DISH_Y, vy: 0, vx: 0, vz: 0 });
});

it('draws a curling wafer through the peel, exposes impact uniforms and stays inside the PVC', () => {
  const game = play('crystal_berry'), { shell, sculpt } = game;
  const data = createSculptedToy(game.getCurrentToy());
  game.bindSculptMesh(data.restPositions, data.indices);
  const glaze = new CrispyGlazeLayer(data, shell, shell.bounds.y + .03, SHELL_BY_ID.dark_chocolate);
  const bag = new IridescentBagMesh();
  const mesh = glaze.group.children[0] as T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>;
  const geo = mesh.geometry;
  const shader = { ...T.ShaderLib.physical, uniforms: {} as Record<string, T.IUniform> };
  mesh.material.onBeforeCompile(shader as T.WebGLProgramParametersWithUniforms, {} as T.WebGLRenderer);
  const { uImpactPoint, uImpactGlow, uCrackWidth, uPeel } = shader.uniforms;
  expect(shader.fragmentShader).toContain('shellVein');
  expect(uPeel.value).toBeInstanceOf(Float32Array);
  expect(uPeel.value).toHaveLength(shell.plates.length);
  const { aLayer, position } = geo.attributes;
  const visible = () => geo.index!.array.subarray(0, geo.drawRange.count).some(i => aLayer.getX(i) === 0);
  const top = Array.from({ length: position.count }, (_, i) => i).filter(i => !aLayer.getX(i) && !aLayer.getZ(i));
  shell.setTuning({ crackWidth: 1.8, sinkDepth: .02 });
  shell.debugAdvancePlate('buckle');
  glaze.update(sculpt);
  const base = top.map(i => position.getY(i));
  shell.debugAdvancePlate('shatter');
  for (let frame = 0; frame < 14; frame++) {
    glaze.update(sculpt, dt);
    expect(visible()).toBe(true);
    expect(uImpactPoint.value).toMatchObject(shell.lastImpactPos);
    expect(uImpactGlow.value).toBe(shell.impactStrength);
    expect(uCrackWidth.value).toBe(1.8);
    expect(uPeel.value[0]).toBeCloseTo(shell.plates[0].peel);
    bag.update(sculpt, sculpt.computeBounds(), [], 1, dt * frame, glaze.coatingPositions);
    expect(filmViolations(bag, glaze.coatingPositions!)).toBe(0);
    shell.step(dt);
  }
  const lift = top.map((i, j) => position.getY(i) - base[j]);
  expect(Math.max(...lift)).toBeGreaterThan(.085);
  expect(Math.max(...lift) - Math.min(...lift)).toBeGreaterThan(.04);
  glaze.update(sculpt);
  expect(uPeel.value[0]).toBe(1);
  expect(visible()).toBe(false);
  const chunk = (glaze.group.children[1] as T.InstancedMesh).geometry;
  expect(chunk.attributes.position.count).toBe(26);
  expect(chunk.index!.count).toBe(48 * 3);
  bag.dispose();
  glaze.dispose();
  data.geometry.dispose();
});

it('ramps mouse and constant-pressure touch pads while preserving direct pen pressure', () => {
  vi.stubGlobal('window', new EventTarget());
  const canvas = Object.assign(new EventTarget(), {
    style: {}, setPointerCapture() {}, hasPointerCapture: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
  });
  const game = play(), mesh = new T.Mesh(new T.SphereGeometry(1), new T.MeshBasicMaterial());
  const controller = new InteractionController(canvas as unknown as HTMLCanvasElement,
    new T.PerspectiveCamera(45, 1), new T.Scene(), game, () => mesh, () => {});
  controller.frame(0, .8, 5);
  const pointer = (type: string, pointerType = 'mouse', rawPressure = .5) => canvas.dispatchEvent(Object.assign(new Event(type),
    { pointerId: 1, pointerType, clientX: 200, clientY: 200, pressure: rawPressure }));
  const pressure = () => game.getActiveFingers()[0].pressure;
  for (const tool of ['knead', 'pinch', 'spoon', 'stamp', 'stretch'] as const) {
    game.setTool(tool);
    const ramp = tool === 'knead' || tool === 'pinch';
    pointer('pointerdown');
    expect(pressure()).toBe(ramp ? .62 : .86);
    pointer('pointermove');
    controller.update(.09);
    expect(pressure()).toBeCloseTo(ramp ? .78 : .86);
    controller.update(.09);
    expect(pressure()).toBeCloseTo(ramp ? .94 : .86);
    pointer('pointerup');
  }
  game.setTool('knead');
  pointer('pointerdown', 'touch', .5);
  expect(pressure()).toBe(.62);
  controller.update(.11);
  expect(pressure()).toBeCloseTo(.78);
  controller.update(.11);
  expect(pressure()).toBeCloseTo(.94);
  pointer('pointerup', 'touch', .5);
  // Android screens reporting low touch pressure (e.g. 0.15) still ramp smoothly.
  pointer('pointerdown', 'touch', .15);
  expect(pressure()).toBe(.62);
  pointer('pointermove', 'touch', .15);
  controller.update(.22);
  expect(pressure()).toBeCloseTo(.94);
  pointer('pointerup', 'touch', .15);
  pointer('pointerdown', 'pen');
  controller.update(.7);
  expect(pressure()).toBeCloseTo(.56);
  controller.dispose();
  mesh.geometry.dispose();
  mesh.material.dispose();
});
