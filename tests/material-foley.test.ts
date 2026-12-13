import { afterEach, expect, it, vi } from 'vitest';
import { down, pop, pos, setup, touch } from './mock-audio';
import { tick } from './engine-fixture';

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['silicone', 'silicone_loop', 'silicone_peel'], ['custard', 'custard_loop', 'custard_wobble'],
  ['foam', 'foam_loop', 'foam_exhale'], ['slime', 'slime_loop', 'slime_strand'],
] as const)('uses the %s bed and release for both play and audition', async (audioProfile, bed, release) => {
  const { audio, bus, ctx, strain, fetch } = setup();
  await audio.unlock({ audioProfile, bagEnabled: false });
  const loaded = fetch.mock.calls.map(([url]) => url);
  expect(loaded.some(url => url.includes('custard_'))).toBe(audioProfile === 'custard');
  expect(loaded.some(url => url.includes('slime_strand'))).toBe(audioProfile === 'slime');
  const surface = { ...touch, bagEnabled: false, audioProfile };
  bus.emit('squish:strain', { ...strain, ...surface, fingerSpeed: 2, tension: .86 });
  expect(ctx.loops.map(s => s.bank)).toEqual([bed]);
  bus.emit('squish:release_wobble', { ...surface, stretchAmount: .86, wobbleEnergy: .2 });
  expect(ctx.samples.filter(s => !s.loop).map(s => s.bank)).toEqual([release]);
  ctx.currentTime = 2;
  const before = ctx.samples.length;
  expect(await audio.audition('squish:release_wobble', { toyProfile: audioProfile })).toBe(true);
  expect(ctx.samples[before].bank).toBe(release);
  expect(fetch.mock.calls).toHaveLength(loaded.length);
  audio.dispose();
});

it('breathes longer and louder on deep foam compression even without wobble', async () => {
  const { audio, game, ctx } = setup();
  game.selectToy('cloud_bear');
  await audio.unlock({ audioProfile: 'foam' });
  function press(pressure: number, frames: number) {
    game.resetShape();
    ctx.currentTime += 2;
    game.beginFingerContact(1, pos, down, 'knead', pressure);
    tick(game, frames);
    ctx.currentTime += frames / 60;
    game.endFingerContact(1);
    const s = ctx.samples.at(-1)!;
    expect(s.bank).toBe('foam_exhale');
    return { gain: s.envelope.linearRampToValueAtTime.mock.calls[0][0], rate: s.playbackRate.value };
  }
  const tap = press(.16, 2), deep = press(.95, 62);
  expect(deep.gain).toBeGreaterThan(tap.gain * 1.6);
  expect(deep.rate).toBeLessThan(tap.rate);
  audio.dispose();
});

it('fades the previous recovery on recontact without retiring a real bubble', async () => {
  const { audio, bus, ctx } = setup();
  await audio.unlock({ audioProfile: 'slime' });
  const surface = { ...touch, audioProfile: 'slime' as const, bagEnabled: false };
  bus.emit('squish:release_wobble', { ...surface, stretchAmount: .8, wobbleEnergy: .1 });
  bus.emit('bubble:pop', pop);
  const [tail, bubble] = ctx.samples;
  ctx.currentTime = .06;
  bus.emit('squish:impulse', { ...surface, intensity: .5 });
  expect(tail.stop.mock.calls[0][0]).toBeCloseTo(.096);
  expect(bubble.stop).not.toHaveBeenCalled();
  ctx.currentTime = .12;
  bus.emit('squish:release_wobble', { ...surface, stretchAmount: .35, wobbleEnergy: .02 });
  expect(ctx.samples.at(-1)?.bank).toBe('slime_strand');
  bus.emit('toy:changed', { toyId: 'taba_paw' });
  expect(ctx.samples.at(-1)?.stop).toHaveBeenCalled();
  audio.dispose();
});

it('does not turn light silicone touches into bubbles and restores isolated pop levels', async () => {
  const { audio, ctx, bus } = setup();
  await audio.unlock();
  bus.emit('squish:release_wobble', { ...touch, stretchAmount: 0, wobbleEnergy: .008 });
  expect(ctx.samples).toHaveLength(0);
  for (const time of [0, .05, .32]) {
    ctx.currentTime = time;
    bus.emit('bubble:pop', { ...pop, intensity: 1 });
  }
  const gain = ctx.samples.map(s => s.envelope.linearRampToValueAtTime.mock.calls[0][0]);
  expect(gain[1]).toBeLessThan(gain[0]);
  expect(gain[2]).toBe(gain[0]);
  audio.dispose();
});

it('skips a late custard spoon detail after the ceramic impact', async () => {
  const { audio, game, ctx } = setup();
  await audio.unlock({ mode: 'craft' });
  game.selectToy('custard_pudding');
  game.setTool('spoon');
  game.beginFingerContact(1, pos, down);
  ctx.currentTime = .15;
  await audio.unlock({ audioProfile: 'custard' });
  expect(ctx.samples.map(s => s.bank)).toEqual(['ceramic_clink']);
  audio.dispose();
});
