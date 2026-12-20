import { describe, expect, it } from 'vitest';
import { encodeSaveCode as encodeRaw } from '@rgc/game-kit/core';
import { CRAFT_ORDERS } from '../src/core/data/orders';
import { ADDIN_CATALOG, GLAZE_PALETTES, MATERIAL_FINISHES, SHELL_BY_ID, SHELL_STYLES, TOY_CATALOG } from '../src/core/data/toys';
import { EventBus } from '../src/core/EventBus';
import { FixedStepAccumulator } from '../src/core/FixedStepAccumulator';
import { GameEngine } from '../src/core/GameEngine';
import { PLATE_DIRS } from '../src/core/systems/ShellSystem';
import { createDefaultSave, decodeSaveCode, encodeSaveCode } from '../src/platform/ProgressStore';
import { down, dt, play, point, tick } from './engine-fixture';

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

  it('keeps a welcome poke and brief press intact, while repeated rhythmic taps crack and shatter the plate', () => {
    const game = play();
    game.recoatShell();
    const { shell, bus } = game;
    const taps: number[] = [], impulses: number[] = [];
    bus.on('shell:tap', e => taps.push(e.plateId));
    bus.on('squish:impulse', e => impulses.push(e.intensity));
    game.pokeCenter(.55);
    expect(shell.plates.filter(p => p.stress > 0)).toHaveLength(1);
    expect(shell.plates[0].stress).toBeCloseTo(.13 * .55);
    game.beginFingerContact(1, point(), down);
    expect(taps).toEqual([0, 0]);
    expect(impulses.every(i => i < .2)).toBe(true);
    tick(game, 4);
    game.endFingerContact(1);
    expect(shell.plates.every(p => p.stage === 'intact')).toBe(true);
    expect(shell.getShatteredCount()).toBe(0);
    expect(shell.getActiveShardCount()).toBe(0);
    // Repeated rhythmic taps break through instead of stalling on an invisible cap.
    for (let i = 0; i < 10 && !shell.plates[0].shattered; i++) game.pokeCenter(.9);
    expect(shell.plates[0].shattered).toBe(true);
    expect(shell.getActiveShardCount()).toBeGreaterThan(0);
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
        expect(shell.getIntactRatio()).toBeCloseTo(shell.plates.reduce((n, p) => n + weights[p.stage], 0) / PLATE_DIRS.length);
        const r = { intact: .62 * (1 - plate.stress * .45), cracked: .26, buckled: 0, shattered: 0 };
        expect(shell.getLocalResistance(point(), center)).toBeCloseTo(r[plate.stage]);
      });
    }
    game.beginFingerContact(1, point(), down);
    for (frame = 1; frame <= 80; frame++) game.stepFixed();
    expect(stages).toEqual(['shell:tap/intact', 'shell:crack/cracked', 'shell:buckle/buckled', 'shell:shatter/shattered']);
    expect(times[1]).toBeGreaterThanOrEqual(.16);
    expect(times[1]).toBeLessThanOrEqual(.30);
    expect(times[2]).toBeGreaterThanOrEqual(.40);
    expect(times[2]).toBeLessThanOrEqual(.60);
    expect(times[3]).toBeGreaterThanOrEqual(.65);
    expect(times[3]).toBeLessThanOrEqual(.90);
  });

  it('keeps a fingertip localized and staggers simultaneous breaks across fingers', () => {
    const game = play('crystal_berry'), frames: number[] = [];
    let frame = 0;
    game.bus.on('shell:shatter', () => frames.push(frame));
    game.beginFingerContact(1, point(), down);
    for (; frame < 85; frame++) game.stepFixed();
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.length).toBeLessThanOrEqual(2);
    game.clearAllFingers();
    for (const id of [21, 22, 23]) {
      const d = PLATE_DIRS[id];
      game.beginFingerContact(id, point(d.x, 1.08 + d.y, d.z), down);
    }
    for (; frame < 240; frame++) game.stepFixed();
    expect(frames.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < frames.length; i++) expect((frames[i] - frames[i-1]) * dt).toBeGreaterThanOrEqual(.20 - 1e-5);
  });

  it('passes a stress bump along the closest seams on buckle and shatter', () => {
    const game = play('crystal_berry'), { shell, bus } = game;
    const center = point(0, 1.08);
    shell.plates[0].stage = 'cracked';
    shell.plates[0].stress = .70;
    shell.applyTap(point(), center, .9, bus);
    expect(shell.plates[0].stage).toBe('buckled');
    const neighbors = shell.plates.slice(1).filter(p => p.stress > 0);
    expect(neighbors.map(p => p.id)).toEqual([1, 2, 3]);
    for (const p of neighbors) expect(p.stress).toBeCloseTo(.08);
    for (let i = 0; i < 3; i++) shell.applyTap(point(), center, .9, bus);
    expect(shell.plates[0].stage).toBe('shattered');
    for (const p of neighbors) expect(p.stress).toBeCloseTo(.15);
    expect(shell.plates.slice(4).every(p => p.stress === 0)).toBe(true);
  });

  it('accelerates buckled plates under rubbing and allows rhythmic taps to work them loose', () => {
    const game = play('crystal_berry'), { shell, bus } = game;
    game.beginFingerContact(1, point(), down);
    tick(game, 40);
    expect(shell.plates[0].stage).toBe('buckled');
    game.moveFingerContact(1, point(), down, point(1.5, 0));
    tick(game, 24);
    expect(shell.plates[0].shattered).toBe(true);
    game.resetShape();
    game.beginFingerContact(1, point(), down);
    tick(game, 22);
    game.endFingerContact(1);
    const before = shell.plates[0].stress;
    const ticks: number[] = [];
    bus.on('shell:crack', e => ticks.push(e.intensity));
    game.pokeCenter(.8);
    expect(shell.plates[0].stress).toBeCloseTo(before + .16 * .8 * .88);
    expect(ticks[0]).toBeLessThan(.4);
    for (let i = 0; i < 6; i++) game.pokeCenter(.8);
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

  it('cracks before breaking and pays exactly once after all plates', () => {
    const game = play('crystal_berry'), { shell, bus } = game;
    const total = PLATE_DIRS.length;
    expect(total).toBe(28);
    expect(PLATE_DIRS[total - 1].y).toBeCloseTo(.06);
    expect(shell.plates.map(p => p.dir)).toEqual(PLATE_DIRS);
    expect(shell.shards).toHaveLength(total * 7);
    const cracks = new Set<number>(), bonuses: number[] = [];
    bus.on('shell:crack', e => cracks.add(e.plateId));
    bus.on('shell:shatter', e => expect(cracks.has(e.plateId)).toBe(true));
    bus.on('shell:perfect_shatter', e => {
      expect(shell.getShatteredCount()).toBe(total);
      bonuses.push(e.bonusCoins);
    });
    game.beginFingerContact(1, point(-.45, 1.8), down);
    game.beginFingerContact(2, point(.45, 1.8), down);
    tick(game, 18);
    expect(cracks.size).toBeGreaterThan(0);
    expect(shell.getShatteredCount()).toBe(0);
    tick(game, 72);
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
    expect(shell.getShatteredCount()).toBe(total);
    shell.shatterAll(center, bus);
    expect(cracks.size).toBe(total);
    expect(bonuses).toEqual([20]);
    expect(game.progress.stats.totalShellShatters).toBe(total);
    expect(game.progress.coins).toBeGreaterThanOrEqual(30 + total * 2 + 20);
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
