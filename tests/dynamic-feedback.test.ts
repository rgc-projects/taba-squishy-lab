import { afterEach, expect, it, vi } from 'vitest';
import type { GameEventMap } from '../src/core/EventBus';
import type { GameEngine } from '../src/core/GameEngine';
import { DISH_Y } from '../src/core/systems/ShellShards';
import { IridescentBagMesh } from '../src/render/meshes/IridescentBagMesh';
import { down, dt, finger, play, point, tick } from './engine-fixture';
import { setup } from './mock-audio';

afterEach(() => vi.unstubAllGlobals());

function pullBoth(g: GameEngine, travel = .8) {
  for (const id of [-1, 1]) {
    g.beginFingerContact(id, point(id * 1.48, .87), down, 'stretch');
    g.moveFingerContact(id, point(id * (1.48 + travel), .87), down, point(id * 3, 0));
  }
  g.stepFixed();
}

it.each([-1, 1])('relaxes the released tip %i without moving the opposite grip', id => {
  const g = play();
  const tip = (side: number) => {
    const b = g.sculpt.computeBounds();
    return (side > 0 ? b.maxX : -b.minX) - 1.48;
  };
  pullBoth(g);
  g.endFingerContact(id);
  let previous = tip(id);
  for (let i = 0; i < 60; i++) {
    g.stepFixed();
    if (!i) expect(tip(id)).toBeGreaterThan(previous * .9);
    expect(tip(id)).toBeLessThanOrEqual(previous + .0001);
    expect(tip(-id)).toBeCloseTo(.8, 3);
    previous = tip(id);
  }
  expect(Math.abs(previous)).toBeLessThan(.001);
  g.endFingerContact(-id);
  tick(g, 180);
  expect(tip(-id)).toBeCloseTo(0, 3);
});

it('shares the extension limit throughout a handoff and drops old pulls on reset', () => {
  const g = play();
  pullBoth(g, 50);
  g.endFingerContact(1);
  let before = g.sculpt.computeBounds();
  for (let i = 0; i < 60; i++) {
    g.stepFixed();
    const b = g.sculpt.computeBounds();
    expect(b.maxX - b.minX).toBeLessThanOrEqual(2.96 * 2.60001);
    expect(Math.abs(b.minX - before.minX)).toBeLessThan(.35);
    before = b;
  }
  g.resetShape();
  pullBoth(g);
  g.endFingerContact(-1);
  g.resetShape();
  g.beginFingerContact(1, point(1.48, .87), down, 'stretch');
  g.stepFixed();
  expect(g.sculpt.pos).toEqual(g.sculpt.rest);
});

it('narrows the shoulder perpendicular to the pull and returns the tip first', () => {
  const g = play(), s = g.sculpt;
  const tip = s.rest.indexOf(s.computeBounds().maxX) / 3;
  g.beginFingerContact(1, point(1.48, .87), down, 'stretch');
  g.moveFingerContact(1, point(2.68, .87), down, point(3, 0));
  g.stepFixed();
  const shoulder = s.getVertexDisplacement(tip + 4);
  expect(shoulder.z).toBeLessThan(-.05);
  expect(s.getVertexDisplacement(tip).x).toBeCloseTo(1.2, 4);
  g.endFingerContact(1);
  tick(g, 4);
  expect(s.getVertexDisplacement(tip + 4).x / shoulder.x).toBeGreaterThan(s.getVertexDisplacement(tip).x / 1.2 + .1);
});

it('preserves held pulls and resolves foam monotonically without an elastic overshoot', () => {
  const g = play();
  g.updateRecipe({ holdShape: true, finish: 'memory_foam' });
  pullBoth(g);
  const held = g.sculpt.pos.slice();
  g.endFingerContact(1);
  tick(g, 20);
  expect(g.sculpt.pos).toEqual(held);
  g.endFingerContact(-1);
  tick(g, 20);
  expect(g.sculpt.pos).toEqual(held);
  g.updateRecipe({ holdShape: false });
  let previous = g.telemetry.strainEnergy;
  for (let i = 0; i < 240; i++) {
    g.stepFixed();
    expect(g.telemetry.strainEnergy).toBeLessThanOrEqual(previous);
    expect(g.sculpt.computeBounds().maxX).toBeGreaterThanOrEqual(1.48);
    previous = g.telemetry.strainEnergy;
  }
  expect(previous).toBeLessThan(.01);
});

it('keeps the moving bed alive through a partial release, then ends with one full peel', async () => {
  const { ctx, audio, game } = setup();
  await audio.unlock();
  game.updateRecipe({ bagEnabled: false });
  pullBoth(game);
  ctx.currentTime = .32;
  game.stepFixed();
  expect(ctx.samples.some(s => s.bank === 'silicone_peel')).toBe(false);
  ctx.currentTime = .36;
  game.endFingerContact(-1);
  expect(ctx.samples.at(-1)?.start.mock.calls[0][2]).toBe(.18);
  expect(ctx.loops.length).toBeGreaterThan(0);
  expect(ctx.loops.every(s => s.stop.mock.calls.at(-1)![0]! > 1)).toBe(true);
  ctx.currentTime = .42;
  game.endFingerContact(1);
  expect(ctx.samples.filter(s => s.bank === 'silicone_peel')).toHaveLength(1);
  for (const loop of ctx.loops) expect(loop.stop.mock.calls.at(-1)![0]).toBeCloseTo(.56);
  audio.dispose();
});

it('uses only the strongest first landing in a group, excluding crumbs, rebounds and recoated debris', () => {
  const g = play('crystal_berry'), { shell } = g;
  const hits: GameEventMap['shell:land'][] = [];
  g.bus.on('shell:land', hit => hits.push(hit));
  function drop(index: number, x: number, vy: number, crumb = false) {
    Object.assign(shell.shards[index], { active: true, maxLife: 8, x, y: DISH_Y + .001, vy, scale: .15, crumb });
  }
  drop(0, -1.8, -1);
  drop(1, 1.9, -4);
  drop(2, -2, -8, true);
  g.stepFixed();
  expect(hits).toHaveLength(1);
  expect(hits[0].pos).toEqual(point(1.9, DISH_Y));
  expect(hits[0].intensity).toBeCloseTo((4 + 11.5 * dt) * .15 / .86);
  drop(3, 1.7, -3);
  tick(g, 60);
  expect(hits).toHaveLength(1);
  drop(4, 1.8, -2);
  g.recoatShell();
  tick(g, 60);
  expect(hits).toHaveLength(1);
});

it('does not make folds from stale speed or switching fingers and emphasizes reversals', () => {
  const g = play();
  const events: GameEventMap['bag:crinkle'][] = [];
  g.bus.on('bag:crinkle', e => events.push(e));
  g.beginFingerContact(1, point(-.4), down);
  g.beginFingerContact(2, point(.4), down);
  tick(g, 20);
  g.moveFingerContact(2, point(.4), down, point(3, 0));
  tick(g, 30);
  g.moveFingerContact(2, point(.7), down, point(3, 0));
  tick(g, 30);
  g.moveFingerContact(2, point(.65), down, point(-3, 0));
  tick(g, 30);
  expect(events.map(e => e.gesture)).toEqual(['contact', 'drag', 'turn']);
  expect(events[2].pos.x).toBe(.65);
  expect(events[2].intensity).toBeGreaterThan(events[1].intensity);
});

it('orients trailing creases to the actual stroke, independent of wall-clock phase', () => {
  const g = play(), bounds = g.sculpt.computeBounds();
  function fold(start: number, time: number) {
    const bag = new IridescentBagMesh();
    bag.update(g.sculpt, bounds, [finger(1, start)], 0, time);
    bag.update(g.sculpt, bounds, [finger(1)], 0, time + dt);
    const pos = bag.mesh.geometry.attributes.position.array.slice();
    bag.dispose();
    return pos;
  }
  const a = fold(-.2, 0), b = fold(.2, 0);
  expect(a).toEqual(fold(-.2, 5));
  expect(a.some((v, i) => Math.abs(v - b[i]) > .015)).toBe(true);
});
