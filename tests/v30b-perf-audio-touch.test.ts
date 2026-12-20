import { cameraCreated, captures, portraitStudio } from './mock-renderer';
import * as T from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { AudioBank } from '../src/render/audio/AudioBank';
import { initialBanks } from '../src/render/audio/AudioTiers';
import { filmViolations } from './film-violations';
import { down, dt, play, point, tick } from './engine-fixture';
import { MockAudio, mockAudio, setup } from './mock-audio';

afterEach(() => { vi.useRealTimers(); });

it('reuses one square camera across 50 alternating thumbnail and full-resolution captures', () => {
  const { r } = portraitStudio();
  const id = r['captureCam'].id;
  expect(id).not.toBe(r.camera.id);
  cameraCreated.mockClear();
  const clone = vi.spyOn(r.camera, 'clone');
  for (let i = 0; i < 50; i++) {
    r.camera.rotateY(.02);
    const shot = i % 2 ? r.captureStudioPhoto(960) : r.captureThumbnail();
    expect(shot).toMatch(/^data:image/);
    const camera = captures[i];
    expect(camera.id).toBe(id);
    expect(camera.quaternion.equals(r.camera.quaternion)).toBe(true);
    expect([camera.aspect, camera.fov, camera.view]).toEqual([1, 39, null]);
  }
  expect(captures).toHaveLength(50);
  expect(cameraCreated).not.toHaveBeenCalled();
  expect(clone).not.toHaveBeenCalled();
  r.dispose();
});

it('sleeps both at rest and in held clay, waking for jiggle, release and reset', () => {
  const game = play(), { sculpt } = game;
  const initial = sculpt.revision;
  tick(game, 120);
  expect(sculpt.revision).toBe(initial);
  sculpt.jiggleImpulse(point());
  expect(sculpt.revision).toBeGreaterThan(initial);
  tick(game, 300);
  expect(sculpt.pos).toEqual(sculpt.rest);
  game.updateRecipe({ holdShape: true });
  game.pokeCenter();
  const held = sculpt.revision;
  tick(game, 180);
  expect(sculpt.revision).toBe(held);
  expect(game.telemetry.strainEnergy).toBeGreaterThan(0);
  game.updateRecipe({ holdShape: false });
  tick(game, 300);
  const released = sculpt.revision;
  expect(released).toBeGreaterThan(held);
  tick(game, 120);
  expect(sculpt.revision).toBe(released);
  game.resetShape();
  expect(sculpt.revision).toBeGreaterThan(released);
});

it('skips idle uploads, bounds, normals, strain and film but syncs pokes and drags immediately', () => {
  const { g, r } = portraitStudio();
  const { geometry } = r['toy']!;
  const version = () => ['position', 'normal', 'aStress'].map(k => (geometry.attributes[k] as T.BufferAttribute).version);
  const before = version(), uploads = r.geometryUploads;
  const normals = vi.spyOn(geometry, 'computeVertexNormals');
  const sphere = vi.spyOn(geometry, 'computeBoundingSphere');
  const film = vi.spyOn(r['bag'], 'update');
  for (let i = 0; i < 120; i++) {
    g.update(dt / 2);
    r.render(dt / 2, i < 6 ? 85 : 8);
  }
  expect(r.framesRendered).toBe(120);
  expect(r.p95FrameMs).toBe(8);
  expect(version()).toEqual(before);
  expect(r.geometryUploads).toBe(uploads);
  for (const spy of [normals, sphere, film]) expect(spy).not.toHaveBeenCalled();
  g.pokeCenter();
  r.render(0, 85);
  expect(r.geometryUploads).toBe(uploads + 1);
  expect(version().every((v, i) => v > before[i])).toBe(true);
  g.beginFingerContact(1, point(), down);
  g.moveFingerContact(1, point(.35), down, point(2, 0));
  g.stepFixed();
  r.render(dt);
  expect(r.geometryUploads).toBe(uploads + 2);
  for (const spy of [normals, sphere, film]) expect(spy).toHaveBeenCalledTimes(2);
  expect(filmViolations(r['bag'], g.sculpt.pos)).toBe(0);
  r.dispose();
});

it('refits sleeping film for a peeling plate without rebuilding the sculpt', () => {
  const { g, r } = portraitStudio();
  g.updateRecipe({ shellEnabled: true, addin: 'dried_petals' });
  r.render(1);
  const bag = r['bag'], glaze = r['glaze']!, uploads = r.geometryUploads;
  const refit = vi.spyOn(bag, 'update');
  r.render(dt);
  expect(refit).not.toHaveBeenCalled();
  g.shell.debugAdvancePlate('shatter');
  for (let i = 0; i < 10; i++) {
    g.stepFixed();
    r.render(dt);
    expect(filmViolations(bag, glaze.coatingPositions!)).toBe(0);
  }
  expect(refit).toHaveBeenCalled();
  expect(r.geometryUploads).toBe(uploads);
  r.dispose();
});

it('switches live transmission, coating and allocated shadow targets in both directions', () => {
  const { g, r } = portraitStudio();
  g.selectToy('jelly_bunny');
  g.updateRecipe({ shellEnabled: true });
  const mat = r['toy']!.material, low = r['glaze']!.uniforms.uLowQuality;
  const shadow = r['stage']['key'].shadow;
  shadow.map = new T.WebGLRenderTarget(1024, 1024);
  const preset = g.getMaterialPreset();
  expect(mat.transmission).toBeGreaterThan(.2);
  g.updateSettings({ highQuality: false });
  expect(mat.transmission).toBe(0);
  expect(mat.transparent).toBe(true);
  expect(mat.opacity).toBeLessThan(preset.opacity);
  expect(low.value).toBe(1);
  expect(shadow.mapSize.toArray()).toEqual([512, 512]);
  expect(shadow.map.width).toBe(512);
  g.updateSettings({ highQuality: true });
  expect([mat.transmission, mat.opacity]).toEqual([preset.transmission, preset.opacity]);
  expect(low.value).toBe(0);
  expect(shadow.map.width).toBe(1024);
  g.updateSettings({ highQuality: false });
  g.selectToy('galaxy_slime');
  g.updateRecipe({ shellEnabled: true });
  expect(r['glaze']!.uniforms.uLowQuality.value).toBe(1);
  expect(r['pool'].surface.material.transmission).toBe(0);
  g.updateSettings({ highQuality: true });
  expect(r['pool'].surface.material.transmission).toBe(.23);
  r.dispose();
});

it.each(['network', 'http', 'decode'])('retries only the failed %s clip and joins concurrent requests', async failure => {
  const { ctx, fetch } = mockAudio();
  if (failure === 'network') fetch.mockImplementationOnce(() => { throw Error('offline'); });
  if (failure === 'http') fetch.mockResolvedValueOnce({ ok: false, arrayBuffer: vi.fn() });
  if (failure === 'decode') ctx.decodeAudioData.mockRejectedValueOnce(Error('invalid clip'));
  const bank = new AudioBank(ctx as unknown as AudioContext);
  await bank.ensure(['sprinkle']);
  expect(bank.hasRequested('sprinkle')).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(2);
  await Promise.all([bank.ensure(['sprinkle']), bank.ensure(['sprinkle'])]);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(bank.hasRequested('sprinkle')).toBe(true);
  expect(bank.pick('sprinkle')).not.toBe(bank.pick('sprinkle'));
  bank.dispose();
});

it('rebuilds a frozen running context once on the next gesture, restoring the active mix, ambience and tier', async () => {
  vi.useFakeTimers();
  const { ctx, audio, game, fetch } = setup();
  const selection = { audioProfile: 'foam', bagEnabled: false, mode: 'craft', shellEnabled: true } as const;
  game.updateSettings({ masterVolume: .8, asmrVolume: .5, ambientPreset: 'rain' });
  audio.setMixProfile('v31_classic');
  await audio.unlock(selection);
  game.updateSettings({ highQuality: false });
  expect(ctx.gains[0].setTargetAtTime).not.toHaveBeenCalled();
  expect(ctx.loops[0].envelope.setTargetAtTime).toHaveBeenCalledOnce();
  const requests = fetch.mock.calls.length;
  ctx.currentTime = 31;
  await audio.suspend();
  await Promise.all([audio.resume(), audio.resume()]);
  expect(ctx.resume).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(500);
  expect(ctx.state).toBe('running');
  expect(ctx.close).not.toHaveBeenCalled();
  expect(audio.getDiagnostics().state).toBe('stalled');
  const fresh = new MockAudio();
  Object.assign(window, { AudioContext: class { constructor() { return fresh; } } });
  await Promise.all([audio.unlock(), audio.unlock()]);
  expect(ctx.close).toHaveBeenCalledOnce();
  expect(ctx.loops[0].disconnect).toHaveBeenCalledOnce();
  expect(fresh.gains[0].value).toBeCloseTo(.8 * .5 * .78);
  expect(fresh.loops).toHaveLength(1);
  expect(fresh.createConvolver).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(requests * 2);
  expect(audio.getDiagnostics()).toEqual({ state: 'running', mixProfile: 'v31_classic',
    stalledRecoveries: 1, loadedBanks: new Set(initialBanks(selection)).size });
  audio.dispose();
});

it('keeps a healthy clock, cancels stale checks on suspend and bounds a hung resume', async () => {
  vi.useFakeTimers();
  const { ctx, audio } = setup();
  await audio.unlock();
  await audio.resume();
  ctx.currentTime += .2;
  vi.advanceTimersByTime(500);
  await audio.unlock();
  expect(ctx.close).not.toHaveBeenCalled();
  await audio.resume();
  await audio.suspend();
  vi.advanceTimersByTime(500);
  expect(audio.getDiagnostics().state).toBe('suspended');
  ctx.resume.mockImplementationOnce(() => new Promise(() => {}));
  const pending = audio.resume();
  vi.advanceTimersByTime(1100);
  await pending;
  expect(audio.getDiagnostics().state).toBe('stalled');
  audio.dispose();
  expect(vi.getTimerCount()).toBe(0);
});

it('locks sculpt versus orbit and swaps a pinch helper for the second physical finger', () => {
  const { g, r } = portraitStudio();
  const canvas = r.renderer.domElement;
  const send = (type: string, pointerId: number, x: number) => canvas.dispatchEvent(Object.assign(new Event(type), {
    pointerId, pointerType: 'touch', pressure: .7, clientX: x, clientY: 346,
  }));
  const ids = () => g.getActiveFingers().map(f => f.id);
  const camera = r.camera.position.clone();
  send('pointerdown', 1, 195);
  send('pointerdown', 2, 1);
  send('pointermove', 2, 280);
  r.sampleInput(dt);
  expect(ids()).toEqual([1]);
  expect(canvas.hasPointerCapture(2)).toBe(false);
  expect(r.camera.position.equals(camera)).toBe(true);
  r.cancelInput();
  send('pointerdown', 3, 1);
  send('pointerdown', 4, 195);
  expect(canvas.hasPointerCapture(4)).toBe(false);
  expect(ids()).toEqual([]);
  send('pointermove', 3, 120);
  r.sampleInput(dt);
  expect(r.camera.position.equals(camera)).toBe(false);
  g.setTool('pinch');
  send('pointerdown', 5, 154);
  expect(ids()).toEqual([5, -6]);
  send('pointerdown', 73, 220);
  send('pointermove', 73, 210);
  r.sampleInput(dt);
  expect(ids()).toEqual([5, 73]);
  send('pointerup', 5, 154);
  expect(ids()).toEqual([73, -74]);
  r.cancelInput();
  r.sampleInput(dt);
  expect(canvas.hasPointerCapture(73)).toBe(false);
  expect(ids()).toEqual([]);

  // Native multi-finger knead (2 & 3 physical fingers squeeze inward without needing a separate pinch tool)
  g.setTool('knead');
  send('pointerdown', 11, 150);
  send('pointerdown', 12, 240);
  send('pointerdown', 13, 195);
  r.sampleInput(dt);
  expect(ids()).toEqual([11, 12, 13]);
  const f11 = g.getActiveFingers().find(f => f.id === 11)!;
  const f12 = g.getActiveFingers().find(f => f.id === 12)!;
  expect(f11.pushDir.x).toBeGreaterThan(0.25);
  expect(f12.pushDir.x).toBeLessThan(-0.25);
  r.cancelInput();
  r.dispose();
});
