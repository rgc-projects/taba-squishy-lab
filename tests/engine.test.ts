import { describe, expect, it } from 'vitest';
import { encodeSaveCode as encodeRaw } from '@rgc/game-kit/core';
import { CRAFT_ORDERS } from '../src/core/data/orders';
import { ADDIN_CATALOG, GLAZE_PALETTES, MATERIAL_FINISHES, SHELL_BY_ID, SHELL_STYLES, TOY_CATALOG } from '../src/core/data/toys';
import { EventBus } from '../src/core/EventBus';
import { FixedStepAccumulator } from '../src/core/FixedStepAccumulator';
import { GameEngine } from '../src/core/GameEngine';
import { ellipsoid, volume6 } from '../src/core/physics/mesh';
import { SlimeFluidField } from '../src/core/physics/SlimeFluidField';
import { SoftBodySculptEngine } from '../src/core/physics/SoftBodySculptEngine';
import { PLATE_DIRS } from '../src/core/systems/ShellSystem';
import type { FingerContact, ToyId } from '../src/core/types';
import { createDefaultSave, decodeSaveCode, encodeSaveCode } from '../src/platform/ProgressStore';

const dt = 1 / 60;
const down = { x: 0, y: -1, z: 0 };
const point = (x = 0, y = 1.5, z = 0) => ({ x, y, z });
const finger = (id: number, x = 0, y = 1.5, z = 0): FingerContact => ({
  id, pos: point(x, y, z), mode: 'knead', pressure: .95, radius: .62,
  pushDir: down, vel: point(0, 0),
});

function tick(engine: GameEngine, frames: number): void {
  for (let i = 0; i < frames; i++) engine.stepFixed(dt);
}

function play(toy: ToyId = 'taba_paw') {
  const engine = new GameEngine({ seed: 42 });
  engine.selectToy(toy);
  return engine;
}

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

describe('Shell and bubble systems', () => {
  it('indexes six distinct coatings and assigns the right defaults', () => {
    expect(SHELL_STYLES.map(s => s.id)).toEqual(['dark_chocolate', 'strawberry_choco', 'matcha_choco',
      'amber_tanghulu', 'frosted_icing', 'galaxy_crystal']);
    for (const style of SHELL_STYLES) expect(SHELL_BY_ID[style.id]).toBe(style);
    expect(TOY_CATALOG.map(t => t.defaultShellStyle)).toEqual(['dark_chocolate', 'amber_tanghulu',
      'amber_tanghulu', 'galaxy_crystal', 'strawberry_choco', 'dark_chocolate',
      'frosted_icing', 'strawberry_choco', 'galaxy_crystal']);
  });

  it('recoats on flavor changes and carries the coating through crack and shatter', () => {
    const game = play(), { shell, bus } = game;
    const events: string[] = [];
    for (const name of ['shell:reset', 'shell:crack', 'shell:shatter'] as const) {
      bus.on(name, e => events.push([name, e.styleId, e.audioKind].join('/')));
    }
    game.updateRecipe({ shellStyle: 'matcha_choco' });
    expect(shell.enabled).toBe(false);
    game.updateRecipe({ shellEnabled: true });
    expect(events).toEqual(['shell:reset/matcha_choco/choco']);
    expect(shell).toMatchObject({ styleId: 'matcha_choco', color: '#5a8a48', audioKind: 'choco' });
    game.beginFingerContact(1, point(), down);
    tick(game, 115);
    expect(events).toContain('shell:crack/matcha_choco/choco');
    expect(events).toContain('shell:shatter/matcha_choco/choco');
    game.updateRecipe({ paletteId: 'milk_cloud' });
    expect(shell.getActiveShardCount()).toBeGreaterThan(0);
    game.updateRecipe({ shellStyle: 'frosted_icing' });
    expect(events.at(-1)).toBe('shell:reset/frosted_icing/icing');
    expect(shell.getActiveShardCount()).toBe(0);
    expect(shell.getIntactRatio()).toBe(1);
    shell.shatterAll(point(), bus);
    expect(events.at(-1)).toBe('shell:shatter/frosted_icing/icing');
  });

  it('limits taps to one plate and keeps a welcome poke and 150 ms press intact', () => {
    const game = play();
    game.recoatShell();
    const { shell, bus } = game;
    const taps: number[] = [], impulses: number[] = [];
    bus.on('shell:tap', e => taps.push(e.plateId));
    bus.on('squish:impulse', e => impulses.push(e.intensity));
    game.pokeCenter(.55);
    expect(shell.plates.filter(p => p.stress > 0)).toHaveLength(1);
    expect(shell.plates[0].stress).toBeCloseTo(.07 * .55);
    game.beginFingerContact(1, point(), down);
    expect(taps).toEqual([0, 0]);
    expect(impulses.every(i => i < .2)).toBe(true);
    tick(game, 9);
    game.endFingerContact(1);
    for (let i = 0; i < 20; i++) game.pokeCenter();
    expect(shell.plates[0].stress).toBeCloseTo(.38);
    expect(shell.plates.every(p => p.stage === 'intact')).toBe(true);
    expect(shell.getShatteredCount()).toBe(0);
    expect(shell.getActiveShardCount()).toBe(0);
  });

  it('progresses in order on a firm hold and changes rigidity at each stage', () => {
    const game = play('crystal_berry'), { shell, bus } = game;
    const center = point(0, 1.08), plate = shell.plates[0];
    const stages: string[] = [], times: number[] = [];
    let frame = 0;
    for (const name of ['shell:tap', 'shell:crack', 'shell:buckle', 'shell:shatter'] as const) {
      bus.on(name, e => {
        if (e.plateId !== 0) return;
        stages.push(name + '/' + plate.stage);
        times.push(frame * dt);
        expect(plate.cracked).toBe(plate.stage !== 'intact');
        expect(plate.buckled).toBe(['buckled', 'shattered'].includes(plate.stage));
        expect(plate.shattered).toBe(plate.stage === 'shattered');
        const weights = { intact: 1, cracked: .65, buckled: .28, shattered: 0 };
        expect(shell.getIntactRatio()).toBeCloseTo(shell.plates.reduce((n, p) => n + weights[p.stage], 0) / 28);
        const r = { intact: .62 * (1 - plate.stress * .45), cracked: .26, buckled: 0, shattered: 0 };
        expect(shell.getLocalResistance(point(), center)).toBeCloseTo(r[plate.stage]);
      });
    }
    game.beginFingerContact(1, point(), down);
    for (frame = 1; frame <= 95; frame++) game.stepFixed();
    expect(stages).toEqual(['shell:tap/intact', 'shell:crack/cracked', 'shell:buckle/buckled', 'shell:shatter/shattered']);
    expect(times[1]).toBeGreaterThanOrEqual(.28);
    expect(times[1]).toBeLessThanOrEqual(.36);
    expect(times[2]).toBeGreaterThanOrEqual(.62);
    expect(times[2]).toBeLessThanOrEqual(.74);
    expect(times[3]).toBeGreaterThanOrEqual(.95);
    expect(times[3]).toBeLessThanOrEqual(1.15);
  });

  it('keeps a fingertip localized and staggers simultaneous breaks across fingers', () => {
    const game = play('crystal_berry'), frames: number[] = [];
    let frame = 0;
    game.bus.on('shell:shatter', () => frames.push(frame));
    game.beginFingerContact(1, point(), down);
    for (; frame < 120; frame++) game.stepFixed();
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.length).toBeLessThanOrEqual(2);
    game.clearAllFingers();
    for (const id of [21, 22, 23]) {
      const d = PLATE_DIRS[id];
      game.beginFingerContact(id, point(d.x, 1.08 + d.y, d.z), down);
    }
    for (; frame < 252; frame++) game.stepFixed();
    expect(frames.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < frames.length; i++) expect((frames[i] - frames[i-1]) * dt).toBeGreaterThanOrEqual(.11);
  });

  it('passes a gentle stress bump along the closest intact seams only', () => {
    const game = play('crystal_berry'), { shell, bus } = game;
    const center = point(0, 1.08);
    shell.plates[0].stage = 'cracked';
    shell.plates[0].stress = .70;
    shell.applyTap(point(), center, .9, bus);
    expect(shell.plates[0].stage).toBe('buckled');
    const neighbors = shell.plates.slice(1).filter(p => p.stress > 0);
    expect(neighbors.map(p => p.id)).toEqual([1, 2, 3]);
    for (const p of neighbors) expect(p.stress).toBeCloseTo(.14);
    for (let i = 0; i < 3; i++) shell.applyTap(point(), center, .9, bus);
    expect(shell.plates[0].stage).toBe('shattered');
    for (const p of neighbors) expect(p.stress).toBeCloseTo(.28);
    expect(shell.plates.slice(4).every(p => p.stress === 0)).toBe(true);
  });

  it('accelerates buckled plates under rubbing and allows rhythmic taps to work them loose', () => {
    const game = play('crystal_berry'), { shell, bus } = game;
    game.beginFingerContact(1, point(), down);
    tick(game, 46);
    expect(shell.plates[0].stage).toBe('buckled');
    game.moveFingerContact(1, point(), down, point(.5, 0));
    tick(game, 14);
    expect(shell.plates[0].shattered).toBe(true);
    game.resetShape();
    game.beginFingerContact(1, point(), down);
    tick(game, 30);
    game.endFingerContact(1);
    const before = shell.plates[0].stress;
    const ticks: number[] = [];
    bus.on('shell:crack', e => ticks.push(e.intensity));
    game.pokeCenter(.8);
    expect(shell.plates[0].stress).toBeCloseTo(before + .08);
    expect(ticks[0]).toBeLessThan(.4);
    for (let i = 0; i < 7; i++) game.pokeCenter(.8);
    expect(shell.plates[0].shattered).toBe(true);
  });

  it('resists indentation until breakthrough without reducing the input pressure', () => {
    const game = play();
    game.recoatShell();
    game.beginFingerContact(1, point(), down);
    const depth = () => -game.sculpt.getVertexDisplacement(0).y;
    tick(game, 1);
    const intact = depth();
    expect(game.getActiveFingers()[0].pressure).toBe(.9);
    tick(game, 32);
    const cracked = depth();
    tick(game, 30);
    const buckled = depth();
    tick(game, 31);
    expect(game.shell.plates[0].shattered).toBe(true);
    expect(depth()).toBeCloseTo(buckled);
    expect(buckled).toBeGreaterThan(cracked);
    expect(cracked).toBeGreaterThan(intact);
    game.updateRecipe({ shellEnabled: false });
    game.stepFixed();
    expect(game.shell.getLocalResistance(point(), point(0, .87))).toBe(0);
    expect(depth()).toBeGreaterThan(intact * 1.2);
    expect(depth()).toBeCloseTo(buckled);
  });

  it('bounces gently, settles on the dish and stays there for four seconds', () => {
    const game = play('crystal_berry'), { shell } = game;
    game.beginFingerContact(1, point(0, 2.13), down);
    tick(game, 67);
    game.clearAllFingers();
    const flakes = shell.shards.filter(s => s.active && s.scale > .05);
    expect(flakes).toHaveLength(6);
    const shard = flakes[0], rotation = shard.rx;
    let bounced = false;
    for (let i = 0; i < 240; i++) {
      const vy = shard.vy;
      shell.stepShards(dt);
      if (vy < 0 && shard.vy > 0) bounced = true;
      expect(shard.y).toBeGreaterThanOrEqual(.038);
    }
    expect(shard.rx).not.toBe(rotation);
    expect(bounced).toBe(true);
    for (const s of flakes) {
      expect(s).toMatchObject({ active: true, y: .038, vy: 0, vx: 0, vz: 0 });
      expect(Math.hypot(s.x, s.z)).toBeGreaterThan(1.16);
      expect(s.maxLife).toBeGreaterThanOrEqual(6.5);
      expect(s.maxLife).toBeLessThanOrEqual(8.5);
    }
    for (let i = 0; i < 280; i++) shell.stepShards(dt);
    expect(shell.getActiveShardCount()).toBe(0);
  });

  it('cracks before breaking and pays exactly once after all 28 plates', () => {
    const game = play('crystal_berry'), { shell, bus } = game;
    expect(PLATE_DIRS).toHaveLength(28);
    expect(PLATE_DIRS[27].y).toBeCloseTo(.06);
    expect(shell.plates.map(p => p.dir)).toEqual(PLATE_DIRS);
    expect(shell.shards).toHaveLength(196);
    const cracks = new Set<number>(), bonuses: number[] = [];
    bus.on('shell:crack', e => cracks.add(e.plateId));
    bus.on('shell:shatter', e => expect(cracks.has(e.plateId)).toBe(true));
    bus.on('shell:perfect_shatter', e => {
      expect(shell.getShatteredCount()).toBe(28);
      bonuses.push(e.bonusCoins);
    });
    game.beginFingerContact(1, point(-.45, 1.8), down);
    game.beginFingerContact(2, point(.45, 1.8), down);
    tick(game, 36);
    expect(cracks.size).toBeGreaterThan(0);
    expect(shell.getShatteredCount()).toBe(0);
    tick(game, 84);
    expect(shell.getShatteredCount()).toBeGreaterThan(1);
    expect(game.telemetry.activeShards).toBeGreaterThan(0);
    expect(bonuses).toEqual([]);
    game.clearAllFingers();
    const center = point(0, 1.08);
    for (const [id, dir] of PLATE_DIRS.entries()) {
      for (let i = 0; i < 120 && !shell.plates[id].shattered; i++) {
        shell.stepShards(dt);
        shell.applyPressure(point(dir.x, center.y + dir.y, dir.z), center, 1, .8, dt, bus);
      }
    }
    expect(shell.getShatteredCount()).toBe(28);
    shell.shatterAll(center, bus);
    expect(cracks.size).toBe(28);
    expect(bonuses).toEqual([20]);
    expect(game.progress.stats.totalShellShatters).toBe(28);
    expect(game.progress.coins).toBeGreaterThanOrEqual(30 + 56 + 20);
    game.recoatShell();
    expect(shell.getIntactRatio()).toBe(1);
  });

  it.each(['galaxy_slime', 'crystal_berry'] as const)('pops and regrows embedded bubbles in %s', toy => {
    const game = play(toy);
    const popped: number[] = [], regrown: number[] = [];
    game.bus.on('bubble:pop', e => popped.push(e.bubbleId));
    game.bus.on('bubble:regrow', e => {
      expect(game.bubbles.bubbles[e.bubbleId].radius).toBeLessThan(.02);
      regrown.push(e.bubbleId);
    });
    expect(game.bubbles.getRemainingCount()).toBe(20);
    const y = toy === 'galaxy_slime' ? .55 : 1.5;
    game.beginFingerContact(1, point(.4, y, .2), down);
    game.beginFingerContact(2, point(-.4, y, -.2), down);
    tick(game, 36);
    game.clearAllFingers();
    expect(popped.length).toBeGreaterThan(1);
    expect(game.progress.stats.totalBubblePops).toBe(popped.length);
    expect(game.telemetry.remainingBubbles).toBe(20 - popped.length);
    expect(regrown).toEqual([]);
    for (let i = 0; i < 360; i++) game.bubbles.step(dt, null, [], 0, game.bus);
    expect(game.bubbles.bubbles.every(b => b.radius > .07)).toBe(true);
    expect(regrown.sort()).toEqual(popped.sort());
    expect(game.bubbles.getRemainingCount()).toBe(20);
    game.selectToy('waffle_biscuit');
    expect(game.bubbles.getRemainingCount()).toBe(0);
  });
});

describe('Workshop and progression', () => {
  it('runs all four craft steps, applies finishes, saves and restores an isolated recipe', () => {
    const game = new GameEngine({ now: () => 1742000000000 });
    const save = createDefaultSave();
    save.activeOrderIndex = CRAFT_ORDERS.findIndex(o => o.targetType === 'craft_save');
    game.hydrateSave(save);
    const events: string[] = [];
    game.bus.on('craft:step_changed', e => events.push(e.step));
    game.bus.on('craft:pour_fx', e => events.push(e.paletteId));
    game.bus.on('craft:sprinkle_fx', e => events.push(e.addin));
    game.bus.on('craft:completed', e => events.push(e.creation.name));
    game.enterCraftMode();
    expect(game.mode).toBe('craft');
    expect(game.completeCraftToShowcase()).toBeNull();
    game.selectToy('custard_pudding');
    game.setCraftStep('color');
    game.updateRecipe({ paletteId: 'matcha_cream', finish: 'velvet_flocking', softnessBias: -.32 });
    expect(game.getMaterialPreset().sheen).toBe(.95);
    game.setCraftStep('addins');
    game.updateRecipe({ addin: 'star_charms', customImageDataUrl: 'data:image/png;base64,c2VjcmV0' });
    game.setCraftStep('package');
    game.updateRecipe({ bagEnabled: true, shellEnabled: true, holdShape: true });
    const expected = { ...game.recipe, customImageDataUrl: null };
    const creation = game.completeCraftToShowcase('抹茶布丁', 'data:image/png;base64,QQ==')!;
    expect(events).toEqual(['mold', 'color', 'matcha_cream', 'addins', 'star_charms', 'package', '抹茶布丁']);
    expect(game.mode).toBe('play');
    expect(creation.createdAt).toBe(1742000000000);
    expect(game.progress.stats.totalCrafted).toBe(1);
    expect(game.progress.completedOrderIds).toEqual(['order_showcase']);
    expect(game.progress.coins).toBeGreaterThan(save.coins);
    expect(game.progress.zenPoints).toBeGreaterThan(0);
    expect(JSON.stringify(game.exportSave())).not.toContain('customImageDataUrl');
    game.selectToy('galaxy_slime');
    creation.recipe.softnessBias = .49;
    expect(game.loadShowcaseCreation(creation.id)).toBe(true);
    expect(game.recipe).toEqual(expected);
    expect(game.shell.enabled && game.sculpt.holdShape).toBe(true);
    game.pokeCenter();
    expect(game.showcase[0].squishCount).toBe(1);
    const restored = play();
    restored.hydrateSave(decodeSaveCode(encodeSaveCode(game.exportSave()))!);
    expect(restored.exportSave()).toEqual(game.exportSave());
    expect(restored.recipe).toEqual(expected);
  });

  it('caps at 24 distinct entries, renames, deletes and rejects missing items', () => {
    const game = play();
    for (let i = 0; i < 25; i++) game.saveCurrentToShowcase('Toy ' + i);
    expect(game.showcase).toHaveLength(24);
    expect(new Set(game.showcase.map(c => c.id)).size).toBe(24);
    expect(game.showcase.at(-1)?.name).toBe('Toy 1');
    const { id } = game.showcase[0];
    expect(game.renameShowcaseCreation(id, '  小熊  ')).toBe(true);
    expect(game.showcase[0].name).toBe('小熊');
    expect(game.deleteShowcaseCreation(id)).toBe(true);
    expect(game.loadShowcaseCreation(id)).toBe(false);
    expect(game.showcase).toHaveLength(23);
  });

  it('progresses only eligible orders, handles multi-level zen and cycles all eight', () => {
    const game = play();
    const { progress: p } = game;
    const orders: string[] = [], levels: number[] = [];
    game.bus.on('order:completed', e => orders.push(e.def.id));
    game.bus.on('progress:level_up', e => levels.push(e.zenLevel));
    p.addZen(211);
    expect(levels).toEqual([2, 3]);
    expect(p.zenPoints).toBe(6);
    game.updateRecipe({ bagEnabled: false });
    game.beginFingerContact(1, point(), down);
    tick(game, 60);
    expect(p.activeOrder.progress).toBe(0);
    game.updateRecipe({ bagEnabled: true });
    tick(game, 240);
    game.endFingerContact(1);
    expect(p.stats.bagKneadSec).toBeCloseTo(4);
    expect(orders).toEqual(['order_paw_bag']);
    for (let i = 0; i < 6; i++) p.recordShellShatter('crystal_berry');
    p.recordBubblePop('crystal_berry');
    expect(p.activeOrder.progress).toBe(0);
    for (let i = 0; i < 8; i++) p.recordBubblePop('galaxy_slime');
    for (let i = 0; i < 5; i++) p.recordStretchPull('taba_paw');
    game.selectToy('cloud_bear');
    p.recordSquish(10, game.recipe, .5);
    p.recordCraft('cloud_bear');
    p.recordSquish(5, game.recipe, .5);
    expect(p.activeOrder.progress).toBe(0);
    game.updateRecipe({ holdShape: true });
    p.recordSquish(5, game.recipe, .5);
    game.selectToy('waffle_biscuit');
    p.recordSquish(6, game.recipe, .5);
    expect(orders).toEqual(CRAFT_ORDERS.map(o => o.id));
    expect(p.activeOrderIndex).toBe(0);
    expect(p.completedOrderIds).toHaveLength(8);
  });
});

describe('Headless timing, events and persistence', () => {
  it('accumulates exactly 60 ticks at 144 Hz, caps stalls and discards remainder on reset', () => {
    const clock = new FixedStepAccumulator();
    let steps = 0;
    for (let i = 0; i < 144; i++) clock.advance(1 / 144, h => { expect(h).toBe(dt); steps++; });
    expect(steps).toBe(60);
    expect(clock.advance(1, () => {})).toBe(4);
    clock.advance(dt * .9, () => {});
    clock.reset();
    expect(clock.advance(dt * .2, () => {})).toBe(0);
    const bus = new EventBus();
    const off = bus.on('progress:coins', e => { steps += e.delta; });
    off();
    bus.emit('progress:coins', { coins: 31, delta: 1 });
    expect(steps).toBe(60);
  });

  it('round-trips SQ3 recipes across the catalog and detects corruption', () => {
    expect([TOY_CATALOG, GLAZE_PALETTES, MATERIAL_FINISHES, ADDIN_CATALOG].map(a => a.length)).toEqual([9, 14, 4, 7]);
    const game = play();
    game.progress.coins = 500;
    for (const [i, toy] of TOY_CATALOG.entries()) {
      if (toy.unlockCost) expect(game.buyShopItem('toy', toy.id)).toBe(true);
      expect(game.selectToy(toy.id)).toBe(true);
      game.updateRecipe({ shellStyle: SHELL_STYLES[i % SHELL_STYLES.length].id, shellEnabled: true });
      game.saveCurrentToShowcase();
    }
    const save = game.exportSave();
    save.zenPoints = 53.375;
    const code = encodeSaveCode(save);
    expect(code.startsWith('SQ3:')).toBe(true);
    expect(decodeSaveCode(code)).toEqual(save);
    for (const bad of ['', 'SQ2:broken', 'SQ3:broken', code.slice(0, -9), code.replace('SQ3', 'SQ1'), code + '!']) {
      expect(decodeSaveCode(bad)).toBeNull();
    }
  });

  it.each([undefined, '__proto__'])('repairs legacy SQ2 shellStyle %s per recipe', shellStyle => {
    const game = play('cloud_bear');
    const item = game.saveCurrentToShowcase();
    game.selectToy('crystal_berry');
    const save = game.exportSave();
    const raw = { ...save, schemaVersion: 2, activeRecipe: { ...save.activeRecipe, shellStyle },
      showcase: [{ ...item, recipe: { ...item.recipe, shellStyle } }] };
    expect(decodeSaveCode(encodeRaw(raw, 'SQ2'))).toEqual(save);
  });
});
