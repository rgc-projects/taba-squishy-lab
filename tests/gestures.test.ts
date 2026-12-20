import { expect, it } from 'vitest';
import { GameEngine } from '../src/core/GameEngine';
import type { ToyId } from '../src/core/types';

const down = { x: 0, y: -1, z: 0 };
const at = (x: number, y = 2.13) => ({ x, y, z: 0 });
function gesture(kind: 'press' | 'rub' | 'pinch', pressure = .9, frames = 110) {
  const game = new GameEngine({ sandboxMode: true });
  game.selectToy('crystal_berry');
  const times = { tap: [] as number[], crack: [] as number[], buckle: [] as number[], shatter: [] as number[] };
  let frame = 0;
  for (const name of ['tap', 'crack', 'buckle', 'shatter'] as const) {
    game.bus.on(`shell:${name}`, () => times[name].push(frame / 60));
  }
  if (kind === 'pinch') {
    for (const x of [-1, 1]) game.beginFingerContact(x, at(x, 1.08), at(-x, 0), 'knead', pressure);
  } else game.beginFingerContact(1, at(0), down, 'knead', pressure);
  for (frame = 1; frame <= frames; frame++) {
    if (kind === 'rub') game.moveFingerContact(1, at(.12 * Math.sin(frame * .26)), down, at(1.87 * Math.cos(frame * .26), 0), pressure);
    game.stepFixed();
  }
  game.clearAllFingers();
  return times;
}

it('keeps a quick knock intact and separates casual and firm holds', () => {
  expect(gesture('press', 1, 5)).toEqual({ tap: [0], crack: [], buckle: [], shatter: [] });
  for (const pressure of [.77, .86, .9, 1]) {
    const { crack, buckle, shatter } = gesture('press', pressure);
    expect(crack[0]).toBeGreaterThanOrEqual(.16);
    expect(crack[0]).toBeLessThanOrEqual(.30);
    expect(buckle[0]).toBeGreaterThanOrEqual(.40);
    expect(buckle[0]).toBeLessThanOrEqual(.60);
    expect(shatter[0]).toBeGreaterThanOrEqual(.65);
    expect(shatter[0]).toBeLessThanOrEqual(.92);
  }
});
it('allows brisk rubbing and opposing fingers to work plates loose', () => {
  const rub = gesture('rub'), pinch = gesture('pinch');
  expect(rub.shatter[0]).toBeGreaterThanOrEqual(.45);
  expect(rub.shatter[0]).toBeLessThan(gesture('press').shatter[0]);
  expect(pinch.shatter[0]).toBeGreaterThan(.40);
  expect(pinch.shatter[0]).toBeLessThan(.68);
  expect(pinch.shatter[1] - pinch.shatter[0]).toBeGreaterThanOrEqual(.20 - 1e-5);
});
function trail(toy: ToyId) {
  const game = new GameEngine({ sandboxMode: true });
  game.selectToy(toy);
  game.updateRecipe({ shellEnabled: false, bagEnabled: false });
  const { sculpt } = game;
  const top = sculpt.rest[1];
  const depth = () => top - sculpt.pos[1];
  game.beginFingerContact(1, at(0, top), down);
  for (let i = 0; i < 12; i++) game.stepFixed();
  const start = depth();
  for (let i = 1; i <= 12; i++) {
    game.moveFingerContact(1, at(1.6 * i / 12, top), down, at(8, 0));
    game.stepFixed();
  }
  const drag = depth();
  for (let i = 0; i < 18; i++) game.stepFixed();
  const after = depth();
  game.clearAllFingers();
  for (let i = 0; i < 150; i++) game.stepFixed();
  return { start, drag, after, rest: depth() };
}

it('lets the dent behind a moving finger breathe while the finger stays down', () => {
  const bear = trail('cloud_bear'), paw = trail('taba_paw'), pudding = trail('custard_pudding');
  expect(bear.drag / bear.start).toBeGreaterThan(.7);
  expect(bear.after / bear.start).toBeGreaterThan(.5);
  expect(bear.after).toBeLessThan(bear.drag);
  expect(bear.rest / bear.after).toBeLessThan(.065);
  expect(paw.drag / paw.start).toBeGreaterThan(.38);
  expect(paw.drag / paw.start).toBeLessThan(bear.drag / bear.start);
  expect(paw.after).toBeLessThan(paw.drag);
  expect(pudding.drag / pudding.start).toBeLessThan(paw.drag / paw.start);
});

it('rejects corrupt contacts and lets a static wrapper settle until movement resumes', () => {
  const g = new GameEngine();
  let clicks = 0;
  g.bus.on('bag:crinkle', () => clicks++);
  g.beginFingerContact(1, at(NaN), down);
  expect(g.getActiveFingers()).toHaveLength(0);
  g.beginFingerContact(1, at(0, 1.6), down);
  g.moveFingerContact(1, at(Infinity), down, at(2, 0));
  for (let i = 0; i < 60; i++) g.stepFixed();
  expect(clicks).toBe(1);
  expect(g.sculpt.pos.every(Number.isFinite)).toBe(true);
  g.moveFingerContact(1, at(.3, 1.6), down, at(2, 0));
  g.stepFixed();
  expect(clicks).toBe(2);
});
