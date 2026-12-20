import { afterEach, expect, it, vi } from 'vitest';
import { pullScale } from '../src/core/physics/SoftBodySculptEngine';
import { down, play, point, tick } from './engine-fixture';
import { setup } from './mock-audio';

afterEach(() => vi.unstubAllGlobals());

it('loads the pad progressively and lets the shear slip away when a stroke stops', () => {
  const g = play();
  g.beginFingerContact(1, point(), down);
  tick(g, 1);
  const first = g.telemetry.peakCompression;
  tick(g, 35);
  expect(g.telemetry.peakCompression).toBeGreaterThan(first * 1.12);
  tick(g, 94);
  expect(Math.abs(g.telemetry.strainRate)).toBeLessThan(.001);
  g.moveFingerContact(1, point(.5), down, point(3, 0));
  tick(g, 1);
  const shift = g.sculpt.pos[0];
  g.moveFingerContact(1, point(.5), down, point(0, 0));
  tick(g, 30);
  expect(shift - g.sculpt.pos[0]).toBeGreaterThan(.05);
});

it('softens long pulls before the safety limit and rewards peak travel, not release tension', () => {
  const s = point(1, 1, 1);
  expect(pullScale(.5, 0, 0, s, .2)).toBe(1);
  expect(pullScale(1.5, 0, 0, s, .2)).toBeLessThan(.95);
  expect(pullScale(20, 0, 0, s, .2) * 20).toBeLessThanOrEqual(1.6);
  const g = play();
  let tension = -1;
  g.bus.on('squish:release_wobble', e => { tension = e.stretchAmount; });
  g.beginFingerContact(1, point(), down, 'stretch');
  g.moveFingerContact(1, point(1.2), down, point(4, 0));
  tick(g, 4);
  g.moveFingerContact(1, point(), down, point(-4, 0));
  tick(g, 2);
  g.endFingerContact(1);
  expect(g.progress.stats.totalStretches).toBe(1);
  expect(tension).toBe(0);
});

it('pulls up a connected, bounded slime ridge instead of digging a second trench', () => {
  const g = play('galaxy_slime');
  const field = g.slimeField;
  g.beginFingerContact(1, point(-.5, .64), down, 'stretch');
  for (let i = 1; i <= 20; i++) {
    g.moveFingerContact(1, point(-.5 + i * .05, .64), down, point(3, 0));
    g.stepFixed();
  }
  expect(field.sampleHeightWorld(0, 0)).toBeGreaterThan(.70);
  expect(field.sampleHeightWorld(.5, 0)).toBeGreaterThan(.76);
  expect(field.sampleVelocityWorld(.5, 0).vx).toBeGreaterThan(.3);
  expect(field.height.every((y, i) => !field.mask[i] || (y >= .169 && y <= .941))).toBe(true);
  g.endFingerContact(1);
  tick(g, 160);
  expect(field.sampleHeightWorld(.5, 0)).toBeCloseTo(.63, 1);
});

it('does not farm regenerated bubbles under a stationary finger', () => {
  const g = play('galaxy_slime');
  const ids: number[] = [];
  g.bus.on('bubble:pop', e => ids.push(e.bubbleId));
  g.beginFingerContact(1, point(0, .64), down);
  tick(g, 72);
  const count = ids.length;
  expect(count).toBeGreaterThan(0);
  tick(g, 340);
  expect(ids).toHaveLength(count);
  g.endFingerContact(1);
  g.beginFingerContact(1, point(0, .64), down);
  tick(g, 50);
  expect(ids.length).toBeGreaterThan(count);
});

it('exposes the filling at a hole without knocking or loading its neighboring plates, while rubbing the rim crumbles neighbors', () => {
  const g = play('crystal_berry');
  const taps: boolean[] = [];
  g.bus.on('squish:impulse', e => taps.push(!!e.shellContact));
  g.beginFingerContact(1, point(0, 2), down);
  tick(g, 68);
  g.endFingerContact(1);
  expect(g.shell.plates[0].shattered).toBe(true);
  const stress = () => g.shell.plates.map(p => p.stress);
  const before = stress();
  g.beginFingerContact(1, point(0, 2), down);
  tick(g, 35);
  expect(taps).toEqual([true, false]);
  expect(stress()).toEqual(before);
  expect(g.shell.localRigidity(point(0, 2))).toBe(0);
  // Rubbing across the jagged rim crumbles neighboring plates outward.
  g.moveFingerContact(1, point(.22, 2), down, point(2.2, 0));
  tick(g, 56);
  expect(g.shell.getShatteredCount()).toBeGreaterThan(1);
  g.endFingerContact(1);
});

it('makes a freshly frozen shell stiffer and slower to break, reset by recoating', () => {
  const g = play('crystal_berry');
  const press = () => {
    g.beginFingerContact(1, point(0, 2), down);
    tick(g, 10);
    const depth = g.telemetry.peakCompression;
    tick(g, 58);
    g.clearAllFingers();
    return depth;
  };
  const normal = press();
  expect(g.shell.plates[0].shattered).toBe(true);
  g.resetShape();
  g.triggerFreezeSpray();
  expect(press()).toBeLessThan(normal);
  expect(g.shell.plates[0].shattered).toBe(false);
  g.recoatShell();
  expect(g.shell.frozen).toBe(false);
});

it('follows a moving second finger and keeps haptics independent of audio volume', () => {
  const { game, audio, platform } = setup();
  game.updateSettings({ masterVolume: 0 });
  game.beginFingerContact(1, point(-.5), down);
  game.beginFingerContact(2, point(.5), down);
  game.moveFingerContact(2, point(.8), down, point(2, 0));
  game.stepFixed();
  expect(game.telemetry.contactPos.x).toBe(.8);
  expect(platform.vibrate).toHaveBeenCalledWith('squish');
  audio.dispose();
});

it('keeps a slow settling texture, then fades it without a fake slime pop', async () => {
  const { audio, ctx, bus, strain } = setup();
  await audio.unlock({ audioProfile: 'slime', bagEnabled: false });
  const hold = { ...strain, audioProfile: 'slime' as const, bagEnabled: false, fingerSpeed: 0 };
  bus.emit('squish:strain', { ...hold, strainRate: .012 });
  expect(ctx.loops.map(s => s.bank)).toEqual(['slime_loop']);
  ctx.currentTime = .5;
  bus.emit('squish:strain', { ...hold, fingerSpeed: 3 });
  bus.emit('squish:strain', { ...hold, strainRate: 0 });
  expect(ctx.samples.map(s => s.bank)).toEqual(['slime_loop']);
  expect(ctx.loops[0].stop).toHaveBeenLastCalledWith(.64);
  audio.dispose();
});
