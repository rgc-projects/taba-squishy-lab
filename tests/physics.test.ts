import { describe, expect, it } from 'vitest';
import { TOY_CATALOG } from '../src/core/data/toys';
import { ellipsoid, volume6 } from '../src/core/physics/mesh';
import { SlimeFluidField } from '../src/core/physics/SlimeFluidField';
import { SoftBodySculptEngine } from '../src/core/physics/SoftBodySculptEngine';
import { down, dt, finger, play, point, tick } from './engine-fixture';

describe('SoftBodySculptEngine', () => {
  it('compresses deeply, carves a concavity, spreads the rim and respects the floor', () => {
    const { sculpt } = play();
    const before = sculpt.computeBounds();
    sculpt.step(dt, [finger(1)], 0);
    const after = sculpt.computeBounds();
    expect(after.maxY).toBeLessThan(before.maxY * .72);
    expect(after.maxX).toBeGreaterThan(before.maxX * 1.12);
    expect(after.maxZ).toBeGreaterThan(before.maxZ * 1.12);
    expect(after.minY).toBeGreaterThanOrEqual(.025);
    expect(sculpt.pos[1]).toBeLessThan(after.maxY - .15);
    const { indices } = ellipsoid(TOY_CATALOG[0].bounds);
    expect(volume6(sculpt.pos, indices) / volume6(sculpt.rest, indices)).toBeCloseTo(1, 4);
    expect(sculpt.getVertexDisplacement(0).y).toBeLessThan(-.85);
    expect(sculpt.pos.every(Number.isFinite)).toBe(true);
  });

  it('keeps the grabbed tip 1:1 with a moving finger and smooths the nearby mesh', () => {
    const game = play();
    const { sculpt } = game;
    const before = sculpt.computeBounds();
    game.beginFingerContact(3, point(1.48, .87), down, 'stretch');
    for (let i = 1; i <= 36; i++) {
      const distance = i / 24;
      game.moveFingerContact(3, point(1.48 + distance, .87), down, point(2.5, 0));
      game.stepFixed();
      expect(sculpt.computeBounds().maxX - before.maxX).toBeCloseTo(distance, 4);
    }
    const tip = sculpt.pos.indexOf(sculpt.computeBounds().maxX) / 3;
    expect(sculpt.getVertexDisplacement(tip + 1).x).toBeGreaterThan(1.25);
    game.moveFingerContact(3, point(500, .87), down, point(100, 0));
    game.stepFixed();
    const after = sculpt.computeBounds();
    expect(after.maxX - after.minX).toBeLessThanOrEqual(2.6 * (before.maxX - before.minX) + 1e-5);
    expect(sculpt.pos.every(Number.isFinite)).toBe(true);
    game.endFingerContact(3);
    expect(game.progress.stats.totalStretches).toBe(1);
    tick(game, 10);
    expect(game.telemetry.wobbleEnergy).toBeGreaterThan(.01);
    tick(game, 180);
    expect(sculpt.computeBounds().maxX).toBeCloseTo(before.maxX, 3);
  });

  it('limits two simultaneous outward pulls to 2.6 times the original span', () => {
    const game = play();
    const width = game.sculpt.computeBounds().maxX * 2;
    for (const id of [-1, 1]) {
      game.beginFingerContact(id, point(id * width / 2, .87), down, 'stretch');
      game.moveFingerContact(id, point(30 * id, .87), down, point(id * 5, 0));
    }
    game.stepFixed();
    const { minX, maxX } = game.sculpt.computeBounds();
    expect((maxX - minX) / width).toBeGreaterThan(2.5);
    expect((maxX - minX) / width).toBeLessThanOrEqual(2.60001);
  });

  it('accepts unindexed triangles and keeps duplicate seam positions together', () => {
    const sculpt = new SoftBodySculptEngine();
    const rest = new Float32Array([0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 0, 0, 1, 1, -1, 1, 0]);
    sculpt.loadMesh(rest, null, TOY_CATALOG[0].physics);
    const grab = finger(1, 0, 1);
    grab.mode = 'stretch';
    sculpt.step(dt, [grab], 0);
    grab.pos.x = .72;
    sculpt.step(dt, [grab], dt);
    expect(sculpt.getVertexDisplacement(0).x).toBeCloseTo(.72);
    expect(sculpt.getVertexDisplacement(0)).toEqual(sculpt.getVertexDisplacement(3));
    sculpt.reset();
    expect(sculpt.pos).toEqual(rest);
  });

  it('forms a symmetric narrow waist and bounded upward pinch bulge', () => {
    const { sculpt } = play();
    const before = sculpt.computeBounds();
    for (let i = 0; i < 90; i++) {
      const x = 1.2 - i / 160;
      const left = finger(1, -x, .87), right = finger(2, x, .87);
      left.pushDir = point(1, -.05);
      right.pushDir = point(-1, -.05);
      sculpt.step(dt, [left, right], i * dt);
    }
    const after = sculpt.computeBounds();
    expect(after.maxY).toBeGreaterThan(before.maxY + .18);
    expect(after.maxY).toBeLessThan(2.36);
    expect(after.maxX).toBeCloseTo(-after.minX);
    expect(after.maxX).toBeLessThan(before.maxX * .88);
    const equator = sculpt.rest.indexOf(before.maxX);
    expect(sculpt.pos[equator]).toBeLessThan(after.maxX - .08);
    expect(sculpt.pos.every(Number.isFinite)).toBe(true);
  });

  it.each(['taba_paw', 'custard_pudding'] as const)('overshoots and damps on %s release', toy => {
    const game = play(toy);
    game.pokeCenter(.8);
    const samples: number[] = [];
    for (let i = 0; i < 120; i++) {
      game.stepFixed();
      samples.push(game.sculpt.getVertexDisplacement(0).y);
    }
    expect(samples[0]).toBeLessThan(-.65);
    expect(Math.max(...samples)).toBeGreaterThan(.08);
    expect(Math.min(...samples.slice(16, 32))).toBeLessThan(-.025);
    expect(Math.max(...samples.slice(90).map(Math.abs))).toBeLessThan(.01);
    expect(game.telemetry.wobbleEnergy).toBeLessThan(.001);
  });

  it.each(['cloud_bear', 'custard_pudding'] as const)('slowly rises without overshoot on %s foam', toy => {
    const game = play(toy);
    if (toy === 'custard_pudding') game.updateRecipe({ finish: 'memory_foam' });
    game.pokeCenter(.8);
    let previous = game.sculpt.getVertexDisplacement(0).y;
    for (let i = 0; i < 240; i++) {
      game.stepFixed();
      const y = game.sculpt.getVertexDisplacement(0).y;
      if (i === 20) expect(y).toBeLessThan(-.45);
      expect(y).toBeGreaterThanOrEqual(previous);
      expect(y).toBeLessThanOrEqual(0);
      expect(game.telemetry.wobbleEnergy).toBe(0);
      previous = y;
    }
    expect(previous).toBeGreaterThan(-.2);
  });

  it('preserves clay exactly across idle ticks, then releases or resets it', () => {
    const game = play('custard_pudding');
    game.updateRecipe({ holdShape: true });
    game.pokeCenter(.62);
    const dented = game.sculpt.pos.slice();
    expect(dented[1]).toBeLessThan(game.sculpt.rest[1] - .4);
    tick(game, 600);
    expect(game.sculpt.pos).toEqual(dented);
    game.updateRecipe({ holdShape: false });
    tick(game, 240);
    expect(game.sculpt.pos[1]).toBeCloseTo(game.sculpt.rest[1], 4);
    game.updateRecipe({ holdShape: true });
    game.pokeCenter();
    game.resetShape();
    expect(game.sculpt.pos).toEqual(game.sculpt.rest);
  });
});

describe('SlimeFluidField', () => {
  it('carves a 96² trench, transports RGB and smooths surface normals inside the bowl', () => {
    const field = new SlimeFluidField();
    expect(field.size).toBe(96);
    expect(field.radius).toBe(1.65);
    const i = 48 * field.size + 48;
    const rgb = [field.dyeR, field.dyeG, field.dyeB];
    const before = rgb.map(dye => dye[i]);
    for (let k = 0; k < 24; k++) {
      const f = finger(1, -.6 + k * .05, .55);
      f.vel.x = 3;
      field.step(dt, [f]);
    }
    expect(field.height[i]).toBeLessThan(field.restHeight[i] - .18);
    rgb.forEach((dye, c) => expect(dye[i]).not.toBeCloseTo(before[c], 3));
    expect(field.height[0]).toBe(0);
    expect(field.vx[0]).toBe(0);
    expect(Math.hypot(...field.normals.slice(3 * i, 3 * i + 3))).toBeCloseTo(1);
    const old = field.dyeR[i];
    field.setPalette('#000000', '#fff', '#1243ff');
    expect(field.dyeR[i]).not.toBeCloseTo(old);
    expect(field.height).toEqual(field.restHeight);
  });

  it('transports and spins 16 floating charms with the flow, then resets deterministically', () => {
    const field = new SlimeFluidField();
    const original = field.charms.map(c => ({ ...c }));
    expect(original).toHaveLength(16);
    field.step(dt, []);
    expect(field.charms).toEqual(original);
    for (let k = 0; k < 36; k++) {
      const a = k * .12;
      const f = finger(1, .4 * Math.cos(a), .55, .4 * Math.sin(a));
      f.vel = point(-3 * Math.sin(a), 0, 3 * Math.cos(a));
      field.step(dt, [f]);
    }
    expect(field.charms.filter((c, i) => Math.hypot(c.x - original[i].x, c.z - original[i].z) > .1).length).toBeGreaterThan(3);
    expect(field.charms.some((c, i) => Math.abs(c.angle - original[i].angle) > .2)).toBe(true);
    for (const c of field.charms) {
      expect(Math.hypot(c.x, c.z)).toBeLessThan(1.65);
      expect(c.y).toBeCloseTo(field.sampleHeightWorld(c.x, c.z) + .025);
    }
    field.reset();
    expect(field.charms).toEqual(original);
  });
});
