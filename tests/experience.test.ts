import * as T from 'three';
import { expect, it } from 'vitest';
import { GameEngine } from '../src/core/GameEngine';
import { MATERIAL_FINISHES, SHELL_STYLES, TOY_CATALOG } from '../src/core/data/toys';
import { VISUAL_PROFILE_LIST } from '../src/render/profiles/VisualProfileRegistry';
import { SquishyMaterialLibrary, applyToyMaterial } from '../src/render/materials/SquishyMaterialLibrary';
import { VfxBurstSystem } from '../src/render/vfx/VfxBurstSystem';
import { createSculptedToy } from '../src/render/meshes/SculptedToyFactory';

const down = { x: 0, y: -1, z: 0 };
const point = (x: number, y: number, z = 0) => ({ x, y, z });
const flags = [false, true];
const tools = ['orbit', 'knead', 'stretch', 'pinch', 'spoon', 'stamp'] as const;

it.each(TOY_CATALOG)('exercises the recipe, tool and studio matrix for $id', toy => {
  const g = new GameEngine({ sandboxMode: true });
  const lib = new SquishyMaterialLibrary();
  g.selectToy(toy.id);
  g.enterCraftMode();
  let cases = 0;
  for (const profile of VISUAL_PROFILE_LIST) {
    g.updateSettings({ visualProfile: profile.id });
    for (const finish of MATERIAL_FINISHES) for (const style of SHELL_STYLES) {
      for (const bagEnabled of flags) for (const shellEnabled of flags) for (const holdShape of flags) {
        g.updateRecipe({ finish: finish.id, shellStyle: style.id, shellEnabled, bagEnabled, holdShape });
        applyToyMaterial(lib.material, g.getMaterialPreset(), g.recipe, null);
        expect(lib.material.roughness).toBe(finish.roughness);
        expect(g.shell.enabled).toBe(shellEnabled);
        expect(g.shell.styleId).toBe(style.id);
        expect(g.sculpt.holdShape).toBe(holdShape);
        expect(g.slimeField.holdShape).toBe(holdShape);
        for (const tool of tools) {
          g.setTool(tool);
          const y = toy.bounds.y * 2;
          if (tool === 'pinch') {
            for (const x of [-1, 1]) g.beginFingerContact(x, point(x, y), point(-x, 0));
          } else {
            g.beginFingerContact(1, point(.1, y), down);
            g.moveFingerContact(1, point(.3, y), down, point(2, 0));
          }
          g.stepFixed();
          const t = g.telemetry;
          if (t.activeFingerCount !== (tool === 'orbit' ? 0 : tool === 'pinch' ? 2 : 1)
            || !Number.isFinite(t.strainEnergy + t.wobbleEnergy + t.strainRate + t.peakCompression)
            || t.activeShards > 196) throw Error(JSON.stringify({ tool, recipe: g.recipe, t }));
          g.clearAllFingers();
          cases++;
        }
        // Avoid accumulating hundreds of unrelated clay strokes on one sample.
        g.sculpt.reset();
      }
    }
  }
  expect(cases).toBe(3456);
  g.setCraftStep('package');
  const creation = g.completeCraftToShowcase()!;
  expect(g.loadShowcaseCreation(creation.id)).toBe(true);
  expect(g.recipe).toMatchObject(creation.recipe);
  lib.dispose();
}, 30000);

it('hides celebrations in cinema while preserving physical effects and earned progress', () => {
  const g = new GameEngine();
  const fx = new VfxBurstSystem(new T.Scene(), g);
  const count = () => {
    fx.update(0, 0);
    return fx.bursts.group.children.reduce((sum, o) => sum + (o as T.InstancedMesh).count, 0);
  };
  g.customerOrders.currentOrder = { ...g.customerOrders.currentOrder, requiredToyId: 'taba_paw', requireBag: true };
  expect(g.deliverCustomerOrder().accepted).toBe(true);
  expect(count()).toBe(54);
  g.bus.emit('cinema:changed', { enabled: true });
  g.progress.recordSquish(4, g.recipe, 1);
  expect(g.progress.completedOrderIds).toHaveLength(1);
  expect(count()).toBe(0);
  g.bus.emit('bubble:pop', { bubbleId: 0, pos: point(0, .5), remaining: 0, intensity: 1 });
  expect(count()).toBe(14);
  g.bus.emit('cinema:changed', { enabled: false });
  g.bus.emit('progress:level_up', { zenLevel: 3, bonusCoins: 15 });
  expect(count()).toBe(68);
  fx.dispose();
});

it('keeps craft, pop and shell effects bounded and clears them immediately on switch', () => {
  const g = new GameEngine({ sandboxMode: true });
  const scene = new T.Scene(), fx = new VfxBurstSystem(scene, g);
  const count = () => fx.bursts.group.children.reduce((n, obj) => n + (obj as T.InstancedMesh).count, 0);
  g.enterCraftMode();
  g.updateRecipe({ paletteId: 'matcha_cream', addin: 'sugar_sprinkles' });
  fx.update(0, 0);
  expect(count()).toBe(28 + 42);
  for (let i = 0; i < 12; i++) {
    g.selectToy(i % 2 ? 'galaxy_slime' : 'crystal_berry');
    expect(count()).toBe(0);
    g.bus.emit('bubble:pop', { bubbleId: 1, pos: point(0, .5), remaining: 19, intensity: 1 });
    fx.update(0, 0);
    expect(count()).toBe(14);
    g.recoatShell();
    g.shell.shatterAll(point(0, 1), g.bus);
    fx.update(0, 0);
    expect(count()).toBe(96);
    expect(g.shell.getActiveShardCount()).toBe(g.shell.plates.length * 6);
  }
  for (let i = 0; i < 120; i++) fx.update(i / 60, 1 / 60);
  expect(count()).toBe(0);
  fx.dispose();
  expect(scene.children).toHaveLength(0);
});

it.each(TOY_CATALOG.filter(t => t.shape !== 'slime_pool'))('stress tests rapid re-grabs and clay on the detailed $id mesh', toy => {
  const g = new GameEngine({ sandboxMode: true });
  const data = createSculptedToy(toy);
  g.selectToy(toy.id);
  g.bindSculptMesh(data.restPositions, data.indices);
  const { sculpt } = g;
  const { position, normal } = data.geometry.attributes;
  const span = sculpt.computeBounds().maxY;
  let maxEdge = 0, zero = 0;
  for (let i = 0; i < 24; i++) {
    g.updateRecipe({ holdShape: i >= 16, shellEnabled: false });
    for (let j = 0; j <= i % 5; j++) {
      const a = i * .47 + j;
      g.beginFingerContact(j, point(.8 * Math.cos(a), span, .7 * Math.sin(a)), down, 'knead', 1);
    }
    g.stepFixed();
    g.clearAllFingers();
    for (let t = 0; t < 3; t++) g.stepFixed();
    position.array.set(sculpt.pos);
    data.geometry.computeVertexNormals();
    expect(normal.array.every(Number.isFinite)).toBe(true);
    expect(sculpt.pos.every(Number.isFinite)).toBe(true);
    expect(sculpt.computeBounds().minY).toBeGreaterThanOrEqual(.025);
    for (let k = 0; k < normal.count; k++) {
      if (Math.hypot(normal.getX(k), normal.getY(k), normal.getZ(k)) < .99) zero++;
    }
    for (let k = 0; k < data.indices.length; k++) {
      const a = 3 * data.indices[k], b = 3 * data.indices[k % 3 === 2 ? k - 2 : k + 1];
      const p = sculpt.pos;
      maxEdge = Math.max(maxEdge, Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]));
    }
  }
  expect(zero).toBe(0);
  expect(maxEdge).toBeLessThan(.6);
  data.geometry.dispose();
});
