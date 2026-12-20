import { describe, expect, it, vi } from 'vitest';
import { encodeSaveCode as encodeRaw } from '@rgc/game-kit/core';
import { SHELL_BY_ID } from '../src/core/data/toys';
import type { GameEventMap } from '../src/core/EventBus';
import { GameEngine } from '../src/core/GameEngine';
import { SlimeFluidField } from '../src/core/physics/SlimeFluidField';
import { spoonScoopDepth, stampImprintDepth } from '../src/core/physics/StampKernel';
import { createDefaultSave, decodeSaveCode, encodeSaveCode, migrateSaveData } from '../src/platform/ProgressStore';
import { down, dt, finger, play, point, tick } from './engine-fixture';

function record<K extends keyof GameEventMap>(game: GameEngine, event: K) {
  const events: GameEventMap[K][] = [];
  game.bus.on(event, payload => events.push(payload));
  return events;
}

describe('Stamp and spoon footprints', () => {
  it.each(['heart', 'paw', 'star'] as const)('keeps a bounded, symmetric bevel on the %s', pattern => {
    const depth = (x: number, z: number) => stampImprintDepth(x, z, 1, pattern);
    expect(depth(0, 0)).toBeGreaterThan(.9);
    expect(depth(1.3, 0)).toBe(0);
    expect(depth(0, -1.3)).toBe(0);
    expect(stampImprintDepth(0, 0, 0, pattern)).toBe(0);
    let bevel = 0;
    for (let i = 0; i <= 20; i++) for (let j = -20; j <= 20; j++) {
      const x = i / 20, z = j / 20;
      const value = depth(x, z);
      expect(value >= 0 && value <= 1).toBe(true);
      expect(value).toBeCloseTo(stampImprintDepth(-2 * x, 2 * z, 2, pattern), 6);
      if (value > 0 && value < 1) bevel++;
    }
    expect(bevel).toBeGreaterThan(20);
  });

  it('separates two heart lobes, four arched paw toes and five star points', () => {
    const heart = (x: number, z: number) => stampImprintDepth(x, z, 1, 'heart');
    const paw = (x: number, z: number) => stampImprintDepth(x, z, 1, 'paw');
    for (const sign of [-1, 1]) {
      expect(heart(sign * .35, -.68)).toBeGreaterThan(.9);
      expect(paw(sign * .225, -.55)).toBeGreaterThan(.9);
      expect(paw(sign * .625, -.21)).toBeGreaterThan(.9);
      expect(paw(sign * .43, -.4)).toBeLessThan(.2);
    }
    expect(heart(0, -.75)).toBeLessThan(.1);
    expect(heart(0, .72)).toBeGreaterThan(.9);
    expect(heart(.32, .72)).toBeLessThan(.1);
    expect(paw(0, -.25)).toBeLessThan(.1);
    expect(paw(0, .25)).toBeGreaterThan(.9);
    for (let i = 0; i < 10; i++) {
      const theta = i * Math.PI / 5;
      const depth = stampImprintDepth(.75 * Math.sin(theta), -.75 * Math.cos(theta), 1, 'star');
      expect(depth).toBe(i % 2 === 0 ? 1 : 0);
    }
  });

  it('defines a smooth elongated spoon bowl with a separate lip', () => {
    expect(spoonScoopDepth(0, 0, 1)).toEqual({ depth: 1, rim: 0 });
    const side = spoonScoopDepth(.88, 0, 1);
    expect(side.depth).toBe(0);
    expect(side.rim).toBeGreaterThan(.9);
    expect(spoonScoopDepth(0, .88, 1).depth).toBeGreaterThan(side.depth);
    expect(spoonScoopDepth(2, 0, 1)).toEqual({ depth: 0, rim: 0 });
    expect(spoonScoopDepth(0, 0, 0)).toEqual({ depth: 0, rim: 0 });
  });
});

describe('Sculpt and fluid response', () => {
  it('embosses a concave stamp and slowly recovers without inverting the pattern', () => {
    const { sculpt } = play('custard_pudding');
    sculpt.step(dt, [{ ...finger(1), tool: 'stamp', stampPattern: 'heart' }]);
    const dent = () => -sculpt.getVertexDisplacement(0).y;
    const initial = dent();
    expect(initial).toBeGreaterThan(.2);
    expect(sculpt.pos[1]).toBeLessThan(sculpt.computeBounds().maxY - .1);
    for (let frame = 0; frame < 12; frame++) sculpt.step(dt, []);
    expect(dent()).toBeGreaterThan(.2 * initial);
    expect(dent()).toBeLessThan(initial);
    for (let frame = 0; frame < 300; frame++) sculpt.step(dt, []);
    expect(dent()).toBeCloseTo(0, 2);
  });

  it('keeps a stamped clay imprint unchanged across idle frames and clears it on reset', () => {
    const game = play();
    game.updateRecipe({ holdShape: true });
    game.setTool('stamp');
    game.beginFingerContact(1, point(), down);
    game.stepFixed();
    game.endFingerContact(1);
    const imprint = game.sculpt.pos.slice();
    expect(imprint[1]).toBeLessThan(game.sculpt.rest[1] - .2);
    tick(game, 300);
    expect(game.sculpt.pos).toEqual(imprint);
    game.resetShape();
    expect(game.sculpt.pos).toEqual(game.sculpt.rest);
  });

  it('concentrates the spoon depression and raises the adjacent rim', () => {
    const { sculpt } = play('custard_pudding');
    const f = finger(1, 0, 1.9);
    sculpt.step(dt, [{ ...f, tool: 'spoon' }]);
    const scoop = sculpt.pos.slice();
    expect(scoop[1]).toBeLessThan(sculpt.rest[1] - .2);
    sculpt.reset();
    sculpt.step(dt, [f]);
    // Compare the same ring of vertices on the ellipsoid under both tools.
    const ring = 3 * 33 + 1;
    expect(scoop[ring]).toBeGreaterThan(sculpt.pos[ring] + .2);
    expect(scoop[ring] - scoop[1]).toBeGreaterThan(.15);
    expect(scoop.every(Number.isFinite)).toBe(true);
  });

  it('starts a damped bounce without a held finger and settles back to rest', () => {
    const game = play('custard_pudding');
    const { sculpt } = game;
    sculpt.jiggleImpulse(point(0, 1.9));
    expect(sculpt.getVertexDisplacement(0).y).toBeLessThan(-.05);
    game.stepFixed();
    expect(game.telemetry).toMatchObject({ isInteracting: false, activeFingerCount: 0 });
    expect(game.telemetry.wobbleEnergy).toBeGreaterThan(0);
    const samples = Array.from({ length: 180 }, () => {
      game.stepFixed();
      return sculpt.getVertexDisplacement(0).y;
    });
    expect(Math.max(...samples)).toBeGreaterThan(.01);
    expect(samples.at(-1)).toBeCloseTo(0, 3);
  });

  it('digs a deeper, wider slime trench and lifts a higher crest than a fingertip', () => {
    function scoop(tool: 'knead' | 'spoon') {
      const field = new SlimeFluidField();
      for (let i = 0; i < 8; i++) {
        field.step(dt, [{ ...finger(1, 0, .6), pressure: .75, tool }]);
      }
      expect(field.normals.every(Number.isFinite)).toBe(true);
      return (x: number) => field.sampleHeightWorld(x, 0);
    }
    const spoon = scoop('spoon'), hand = scoop('knead');
    expect(spoon(0)).toBeLessThan(hand(0) - .04);
    expect(spoon(.36)).toBeLessThan(hand(.36) - .04);
    expect(spoon(.76)).toBeGreaterThan(hand(.76) + .01);
  });
});

describe('Workshop rituals', () => {
  it('pauses a partial pour, resumes from its level and settles the mold exactly once', () => {
    const game = play();
    const states = record(game, 'craft:pour_state'), fx = record(game, 'craft:pour_fx');
    const bounce = vi.spyOn(game.sculpt, 'jiggleImpulse');
    game.enterCraftMode();
    game.setCraftStep('color');
    const { workshop, recipe: { paletteId } } = game;
    expect(workshop).toMatchObject({ pouring: false, pourProgress: 1, bagSealProgress: 1 });
    game.beginCraftPour();
    expect(states).toEqual([{ active: true, progress: .04, completed: false, paletteId }]);
    expect(fx).toEqual([{ paletteId }]);
    game.step(.28);
    expect(workshop.pourProgress).toBeCloseTo(.29);
    game.endCraftPour();
    expect(states.at(-1)).toEqual({ active: false, progress: workshop.pourProgress, completed: false, paletteId });
    tick(game, 70);
    expect(workshop.pourProgress).toBeCloseTo(.29);
    expect(bounce).not.toHaveBeenCalled();
    game.beginCraftPour();
    expect(states.at(-1)?.progress).toBeCloseTo(.29);
    game.paused = true;
    game.update(dt);
    expect(workshop.pourProgress).toBeCloseTo(.29);
    game.paused = false;
    for (let i = 0; i < 60; i++) game.update(dt);
    expect(states.at(-1)).toEqual({ active: false, progress: 1, completed: true, paletteId });
    expect(states.filter(s => s.completed)).toHaveLength(1);
    expect(states.slice(1).every((s, i) => s.progress >= states[i].progress && s.progress <= 1)).toBe(true);
    expect(workshop).toMatchObject({ pouring: false, pourProgress: 1 });
    expect(bounce).toHaveBeenCalledOnce();
    expect(bounce).toHaveBeenCalledWith(point(0, .7), .42);
    game.beginCraftPour();
    expect(workshop.pourProgress).toBe(.04);
    game.exitCraftMode();
    expect(workshop).toMatchObject({ pouring: false, pourProgress: 1 });
    tick(game, 80);
    expect(bounce).toHaveBeenCalledOnce();
  });

  it('clamps the seal swipe and announces the threshold at 98 percent', () => {
    const game = play(), events = record(game, 'craft:bag_seal');
    for (const value of [-1, .97, .98, 1.6]) game.setCraftBagSeal(value);
    expect(events).toEqual([
      { progress: 0, sealed: false }, { progress: .97, sealed: false },
      { progress: .98, sealed: true }, { progress: 1, sealed: true },
    ]);
    expect(game.workshop.bagSealProgress).toBe(1);
  });

  it('drizzles only on enabling or changing the active coating', () => {
    const game = play(), coats = record(game, 'craft:glaze_coat');
    game.updateRecipe({ shellStyle: 'frosted_icing' });
    game.updateRecipe({ shellEnabled: true });
    game.enterCraftMode();
    game.updateRecipe({ shellStyle: 'matcha_choco' });
    game.updateRecipe({ shellStyle: 'matcha_choco', bagEnabled: false });
    game.updateRecipe({ shellEnabled: false });
    expect(coats).toEqual([
      { styleId: 'frosted_icing', freezeSpray: false },
      { styleId: 'matcha_choco', freezeSpray: false },
    ]);
  });

  it('flash freezes an uncoated toy in Play and restores shattered plates in Craft', () => {
    const game = play('custard_pudding'), { shell } = game;
    const spray = record(game, 'tool:freeze_spray'), coats = record(game, 'craft:glaze_coat');
    const resets = record(game, 'shell:reset');
    const styleId = game.recipe.shellStyle;
    expect(game.triggerFreezeSpray()).toBe(true);
    expect(game.recipe.shellEnabled && shell.enabled).toBe(true);
    expect(spray).toEqual([{ styleId, color: SHELL_BY_ID[styleId].color }]);
    expect(coats).toEqual([{ styleId, freezeSpray: true }]);
    game.enterCraftMode();
    shell.shatterAll(point(), game.bus);
    expect(shell.getShatteredRatio()).toBe(1);
    expect(shell.getActiveShardCount()).toBeGreaterThan(0);
    expect(game.triggerFreezeSpray()).toBe(true);
    expect(shell.getIntactRatio()).toBe(1);
    expect(shell.getActiveShardCount()).toBe(0);
    expect(shell.plates.every(p => p.stress === 0 && p.sink === 0)).toBe(true);
    expect(resets).toHaveLength(2);
    game.selectToy('galaxy_slime');
    expect(game.triggerFreezeSpray()).toBe(false);
    expect(game.recipe.shellEnabled || shell.enabled).toBe(false);
    expect(spray).toHaveLength(2);
    expect(coats).toHaveLength(2);
  });
});

describe('Tool routing', () => {
  it('loads the struck plate at 1.35x force, breaks through with repeated spoon knocks, and reaches the toy through a hole', () => {
    const game = play('crystal_berry'), { shell } = game;
    const hits = record(game, 'tool:spoon_hit'), taps = record(game, 'shell:tap');
    game.setTool('spoon');
    game.beginFingerContact(1, point(), down, 'knead', .8);
    expect(hits).toEqual([{ pos: point(), intensity: .8, onShell: true, onSlime: false, audioProfile: 'crispy' }]);
    expect(taps).toHaveLength(1);
    expect(taps[0].intensity).toBeCloseTo(1.35 * .8);
    expect(shell.plates[0].stress).toBeCloseTo(.13 * .8 * 1.35 * .88);
    expect(game.sculpt.pos).toEqual(game.sculpt.rest);
    game.endFingerContact(1);
    for (let i = 0; i < 8 && !shell.plates[0].shattered; i++) {
      game.beginFingerContact(1, point(), down, 'knead', .8);
      game.endFingerContact(1);
    }
    expect(shell.plates[0].shattered).toBe(true);
    const before = hits.length;
    game.beginFingerContact(1, point(), down);
    expect(hits[before]).toMatchObject({ onShell: false, onSlime: false });
    expect(game.sculpt.pos[1]).toBeLessThan(game.sculpt.rest[1]);
  });

  it('jiggles custard under a spoon and switches to a fluid scoop on slime', () => {
    const game = play('custard_pudding');
    const hits = record(game, 'tool:spoon_hit');
    const slap = vi.spyOn(game.sculpt, 'jiggleImpulse');
    game.setTool('spoon');
    game.beginFingerContact(1, point(), down, 'knead', .75);
    game.moveFingerContact(1, point(.2), down, point(1, 0));
    expect(hits).toEqual([{ pos: point(), intensity: .75, onShell: false, onSlime: false, audioProfile: 'custard' }]);
    expect(slap).toHaveBeenCalledWith(point(), .55 + .75 * .4);
    expect(game.getActiveFingers()[0]).toMatchObject({ tool: 'spoon', stampPattern: 'paw', pos: point(.2) });
    game.stepFixed();
    expect(game.telemetry.wobbleEnergy).toBeGreaterThan(0);
    game.selectToy('galaxy_slime');
    game.beginFingerContact(2, point(0, .6), down);
    game.stepFixed();
    expect(game.slimeField.sampleHeightWorld(0, 0)).toBeLessThan(.55);
    expect(hits[1]).toMatchObject({ onShell: false, onSlime: true, audioProfile: 'slime' });
    expect(slap).toHaveBeenCalledOnce();
  });

  it('tags contacts with the current pattern and sends one press per solid contact', () => {
    const game = play(), presses = record(game, 'tool:stamp_press'), changes = record(game, 'stamp:changed');
    expect(game.stampPattern).toBe('paw');
    game.setTool('stamp');
    game.setStampPattern('star');
    game.beginFingerContact(2, point(), down, 'knead', .86);
    expect(game.getActiveFingers()[0]).toMatchObject({ tool: 'stamp', stampPattern: 'star', mode: 'knead' });
    game.setStampPattern('heart');
    game.moveFingerContact(2, point(.1), down, point(1, 0));
    expect(game.getActiveFingers()[0]).toMatchObject({ tool: 'stamp', stampPattern: 'heart' });
    expect(changes).toEqual([{ pattern: 'star' }, { pattern: 'heart' }]);
    game.selectToy('galaxy_slime');
    game.beginFingerContact(1, point(0, .6), down);
    expect(presses).toEqual([{ pos: point(), pattern: 'star', intensity: .86, audioProfile: 'silicone' }]);
    game.setTool('knead');
    game.beginFingerContact(3, point(), down);
    expect(game.getActiveFingers()[0].tool).toBe('knead');
    game.moveFingerContact(3, point(), down, point(0, 0), .8, 'stretch');
    expect(game.getActiveFingers()[0].tool).toBe('stretch');
  });
});

describe('Ambient and tool settings', () => {
  it.each([1, 2, 3])('upgrades SQ%i codes lacking both ambient keys', schemaVersion => {
    const raw = { schemaVersion, coins: 45, settings: { masterVolume: .42, defaultTool: 'stretch' } };
    const save = decodeSaveCode(encodeRaw(raw, 'SQ' + schemaVersion));
    expect(save).toMatchObject({ schemaVersion: 3, coins: 45, settings: {
      masterVolume: .42, defaultTool: 'stretch', ambientPreset: 'off', ambientVolume: .36,
    } });
  });

  it.each([
    ['spoon', 'rain', .62], ['stamp', 'cafe_hearth', .25], ['stamp', 'off', 0],
  ] as const)('retains %s with %s through SQ3 and hydration', (defaultTool, ambientPreset, ambientVolume) => {
    const save = createDefaultSave();
    save.settings = { ...save.settings, defaultTool, ambientPreset, ambientVolume };
    const code = encodeSaveCode(save);
    expect(code.startsWith('SQ3:')).toBe(true);
    const game = new GameEngine();
    game.hydrateSave(decodeSaveCode(code));
    expect(game.tool).toBe(defaultTool);
    expect(game.exportSave()).toEqual(save);
  });

  it('rejects unknown choices and clamps finite ambient levels', () => {
    const settings = (ambientVolume: number) => migrateSaveData({
      settings: { ambientPreset: '__proto__', defaultTool: 'unavailable', ambientVolume },
    }).settings;
    expect(settings(NaN)).toMatchObject({ defaultTool: 'knead', ambientPreset: 'off', ambientVolume: .36 });
    expect(settings(-1).ambientVolume).toBe(0);
    expect(settings(3).ambientVolume).toBe(1);
    const game = play();
    for (const ambientVolume of [NaN, -1, 3]) {
      game.updateSettings({ ambientVolume });
      expect(game.exportSave().settings.ambientVolume).toBe(settings(ambientVolume).ambientVolume);
    }
  });
});

describe('Architecture', () => {
  const files = import.meta.glob<string>(['../src/**/*', '../tests/**/*.ts', '../scripts/**/*.ts', '../*.ts'],
    { eager: true, query: '?raw', import: 'default' });

  it('keeps core headless and audio sample or noise based', () => {
    expect(files).toHaveProperty(['../src/core/GameEngine.ts']);
    for (const [path, source] of Object.entries(files)) {
      if (path.startsWith('../src/')) {
        expect(source, path).not.toMatch(/createOscillator|\btone\s*\(/);
      }
      if (path.startsWith('../src/core/')) {
        expect(source, path).not.toMatch(/\b(window|document|navigator|HTMLElement|HTML\w+Element|localStorage|sessionStorage|DOMParser|AudioContext)\b/);
        expect(source, path).not.toMatch(/['"]three(?:\/|['"])/);
      }
    }
  });

  it('enforces TypeScript file budgets including the engine and audio limits', () => {
    const limits: Record<string, number> = {
      'GameEngine.ts': 465, 'AmbientBedLayer.ts': 175, 'AsmrAudioEngine.ts': 270, 'WorkshopFoley.ts': 120,
    };
    for (const [path, source] of Object.entries(files)) {
      if (!path.endsWith('.ts')) continue;
      const max = limits[path.split('/').at(-1)!] ?? (path.startsWith('../src/render/audio/') ? 340 : 480);
      expect(source.replace(/\r?\n$/, '').split('\n').length, path).toBeLessThanOrEqual(max);
    }
  });
});
