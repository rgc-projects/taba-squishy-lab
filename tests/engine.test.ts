import { describe, expect, it } from 'vitest';
import { CRAFT_ORDERS } from '../src/core/data/orders';
import { ADDIN_CATALOG, GLAZE_PALETTES, MATERIAL_FINISHES, TOY_CATALOG } from '../src/core/data/toys';
import { EventBus } from '../src/core/EventBus';
import { FixedStepAccumulator } from '../src/core/FixedStepAccumulator';
import { GameEngine } from '../src/core/GameEngine';
import { ellipsoid, volume6 } from '../src/core/physics/mesh';
import { SlimeFluidField } from '../src/core/physics/SlimeFluidField';
import { SoftBodySculptEngine } from '../src/core/physics/SoftBodySculptEngine';
import { PLATE_DIRS } from '../src/core/systems/ShellSystem';
import type { FingerContact, ToyId } from '../src/core/types';
import {
  createDefaultSave, decodeSaveCode, encodeSaveCode, migrateSaveData, ProgressStore,
} from '../src/platform/ProgressStore';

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
  it('cracks before breaking, bounces shards, and pays exactly once at 16 plates', () => {
    const game = play('crystal_berry');
    const { shell, bus } = game;
    expect(PLATE_DIRS).toHaveLength(16);
    expect(shell.plates.map(p => p.dir)).toEqual(PLATE_DIRS);
    const cracks = new Set<number>(), bonuses: number[] = [];
    bus.on('shell:crack', e => cracks.add(e.plateId));
    bus.on('shell:shatter', e => expect(cracks.has(e.plateId)).toBe(true));
    bus.on('shell:perfect_shatter', e => {
      expect(shell.getShatteredCount()).toBe(16);
      bonuses.push(e.bonusCoins);
    });
    game.beginFingerContact(1, point(-.45, 1.8), down);
    game.beginFingerContact(2, point(.45, 1.8), down);
    tick(game, 4);
    expect(cracks.size).toBeGreaterThan(0);
    expect(shell.getShatteredCount()).toBe(0);
    tick(game, 12);
    expect(shell.getShatteredCount()).toBeGreaterThan(1);
    expect(game.telemetry.activeShards).toBeGreaterThan(0);
    expect(bonuses).toEqual([]);
    game.clearAllFingers();
    const shard = shell.shards.find(s => s.active)!;
    const rotation = shard.rx;
    let bounced = false;
    for (let i = 0; i < 100; i++) {
      const vy = shard.vy;
      game.stepFixed();
      if (vy < 0 && shard.vy > 0) bounced = true;
      expect(shard.y).toBeGreaterThanOrEqual(.04);
    }
    expect(shard.rx).not.toBe(rotation);
    expect(bounced).toBe(true);
    const center = point(0, 1.08);
    for (const dir of PLATE_DIRS) {
      for (let i = 0; i < 12; i++) shell.applyPressure(point(dir.x, center.y + dir.y, dir.z), center, 1, dt, bus);
    }
    shell.shatterAll(center, bus);
    expect(cracks.size).toBe(16);
    expect(bonuses).toEqual([20]);
    expect(game.progress.stats.totalShellShatters).toBe(16);
    expect(game.progress.coins).toBeGreaterThanOrEqual(30 + 32 + 20);
    tick(game, 240);
    expect(shell.getActiveShardCount()).toBe(0);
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

  it('round-trips SQ2 recipes across the catalog and detects corruption', () => {
    expect([TOY_CATALOG, GLAZE_PALETTES, MATERIAL_FINISHES, ADDIN_CATALOG].map(a => a.length)).toEqual([6, 10, 4, 5]);
    const game = play();
    for (const toy of TOY_CATALOG) {
      game.selectToy(toy.id);
      game.saveCurrentToShowcase();
    }
    const save = game.exportSave();
    save.zenPoints = 53.375;
    const code = encodeSaveCode(save);
    expect(code.startsWith('SQ2:')).toBe(true);
    expect(decodeSaveCode(code)).toEqual(save);
    for (const bad of ['', 'SQ2:broken', code.slice(0, -9), code.replace('SQ2', 'SQ1'), code + '!']) {
      expect(decodeSaveCode(bad)).toBeNull();
    }
  });

  it.each([
    ['crispy_berry', 'crystal_berry', 'midnight_cozy', 'midnight_lofi'],
    ['slow_pudding', 'custard_pudding', 'sakura_candy', 'sakura_patisserie'],
    ['boba_slime', 'galaxy_slime', 'cream_studio', 'cream_atelier'],
    ['custom_bun', 'cloud_bear', 'cream_studio', 'cream_atelier'],
  ])('migrates v1 %s, settings, statistics and DIY options', (old, toy, profile, theme) => {
    const data = migrateSaveData({ schemaVersion: 1, selectedToyId: old, coins: 109, zenLevel: 4, zenPoints: 29,
      settings: { visualProfile: profile, hapticsEnabled: false, masterVolume: .32 },
      stats: { totalShellShatters: 7, totalSquishSec: 18.6, totalBubblePops: 12, totalStretches: 3, bagKneadSec: 4 },
      diy: { colorId: 'taro_mochi', addin: 'pearls', holdShape: true, softnessBias: .8 } });
    expect(data).toMatchObject({ schemaVersion: 2, coins: 109, zenLevel: 4, zenPoints: 29,
      settings: { visualProfile: theme, hapticsEnabled: false, masterVolume: .32 },
      activeRecipe: { toyId: toy, paletteId: 'taro_velvet', addin: 'boba_pearls', holdShape: true, softnessBias: .5 } });
    expect(data.stats).toEqual({ totalShellShatters: 7, totalSquishSec: 18.6, totalBubblePops: 12,
      totalStretches: 3, bagKneadSec: 4, totalCrafted: 0 });
  });

  it('rejects malformed nested values and strips custom image data', () => {
    for (const value of [null, undefined, false, NaN, [], 'nonsense', { get stats() { throw Error(); } }]) {
      expect(migrateSaveData(value)).toEqual(createDefaultSave());
    }
    const data = migrateSaveData({ coins: -8, zenPoints: Infinity, activeOrderIndex: 999, stats: { totalStretches: NaN },
      activeRecipe: { toyId: '__proto__', paletteId: 'constructor', finish: [], customImageDataUrl: 'private' },
      settings: { masterVolume: 3, highQuality: 1 }, showcase: [null, {}, { id: 0 }, 'bad'] });
    expect(data.activeRecipe).toEqual(createDefaultSave().activeRecipe);
    expect(data.settings.masterVolume).toBe(1);
    expect(data.showcase).toEqual([]);
    expect(data.coins + data.zenPoints + data.stats.totalStretches).toBe(0);
    expect(data.activeOrderIndex).toBeLessThan(8);
  });

  it.each(['rgc_taba_squishy_lab_save_v1', 'taba_squishy_lab_save_v1'])('inherits %s and recovers a broken primary', key => {
    const slots = new Map([[key, JSON.stringify({ schemaVersion: 1, coins: 72, selectedToyId: 'crispy_berry' })]]);
    const store = new ProgressStore({
      getItem: id => slots.get(id) ?? null,
      setItem: (id, value) => { slots.set(id, value); },
      removeItem: id => { slots.delete(id); },
    });
    const primary = 'rgc_taba_squishy_lab_save_v2';
    const save = store.load();
    expect(save.coins).toBe(72);
    expect(save.activeRecipe.toyId).toBe('crystal_berry');
    expect(slots.has(primary)).toBe(true);
    store.save({ ...save, coins: 99 });
    expect(store.load().coins).toBe(99);
    slots.set(primary, '{');
    expect(store.load()).toEqual(save);
    expect(store.reset()).toEqual(createDefaultSave());
  });
});
