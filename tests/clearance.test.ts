import { expect, it } from 'vitest';
import * as T from 'three';
import { SHELL_STYLES, TOY_CATALOG } from '../src/core/data/toys';
import { GameEngine } from '../src/core/GameEngine';
import { CrispyGlazeLayer } from '../src/render/meshes/CrispyGlazeLayer';
import { IridescentBagMesh } from '../src/render/meshes/IridescentBagMesh';
import { createSculptedToy } from '../src/render/meshes/SculptedToyFactory';
import { SlimePoolRenderer } from '../src/render/meshes/SlimePoolRenderer';
import { AddinInstancedLayer } from '../src/render/vfx/VfxBurstSystem';

// Sample the actual two indexed triangles in each sheet, including the shared
// perimeter. The product occupies the regular interior, outside rounded corners.
function measure(bag: IridescentBagMesh, points: ArrayLike<number>) {
  const film = bag.mesh.geometry, p = film.attributes.position;
  const w = 48, h = 36, indices = film.index!;
  const x0 = p.getX(18 * (w + 1)), z0 = p.getZ(24);
  const sx = w / (p.getX(18 * (w + 1) + w) - x0);
  const sz = h / (p.getZ(h * (w + 1) + 24) - z0);
  let top = Infinity, bottom = Infinity, failed = 0;
  for (let k = 0; k < points.length; k += 3) {
    const x = (points[k] - x0) * sx, z = (points[k + 2] - z0) * sz;
    const i = Math.floor(x), j = Math.floor(z);
    if (!(i >= 0 && i < w && j >= 0 && j < h)) throw Error('Outside bag');
    const u = x - i, v = z - j;
    const a = (j * w + i) * 6;
    function height(offset: number) {
      const y = (n: number) => p.getY(indices.getX(a + offset + n));
      const upper = offset === 0;
      return u + v <= 1 ? y(0) * (1 - u - v) + y(upper ? 2 : 1) * u + y(upper ? 1 : 2) * v
        : y(3) * (1 - v) + y(upper ? 5 : 4) * (u + v - 1) + y(upper ? 4 : 5) * (1 - u);
    }
    const high = height(0) - points[k + 1], low = points[k + 1] - height(w * h * 6);
    if (Math.min(high, low) <= 0) failed++;
    top = Math.min(top, high);
    bottom = Math.min(bottom, low);
  }
  return { top, bottom, failed };
}

it.each(TOY_CATALOG.filter(t => t.shape !== 'slime_pool'))('encloses $id and its live shell between both PVC sheets', toy => {
  const game = new GameEngine({ sandboxMode: true });
  game.selectToy(toy.id);
  const data = createSculptedToy(toy);
  game.bindSculptMesh(data.restPositions, data.indices);
  const inclusions = (['gold_leaf', 'dried_petals'] as const).map(kind => {
    const addins = new AddinInstancedLayer();
    addins.configure(kind, data, toy.id);
    return addins;
  });
  const { sculpt, shell } = game;
  const bag = new IridescentBagMesh();
  const layer = new CrispyGlazeLayer(data, shell, toy.bounds.y + .03, SHELL_STYLES[0]);
  const surface = layer.group.children[0] as T.Mesh;
  expect(bag.mesh.renderOrder).toBeGreaterThan(surface.renderOrder);
  const rest = sculpt.computeBounds();
  const down = { x: 0, y: -1, z: 0 };
  let time = 0;
  const stats = [{ top: Infinity, bottom: Infinity, failed: 0 }, { top: Infinity, bottom: Infinity, failed: 0 }];
  for (const pose of ['rest', 'smash', 'pinch', 'five', 'x', 'y', 'z', 'diagonal']) {
    game.updateRecipe({ bagEnabled: true, shellEnabled: false });
    game.resetShape();
    const center = { x: 0, y: rest.maxY, z: 0 };
    if (pose === 'smash') game.beginFingerContact(0, center, down, 'knead', 1, 1.1);
    else if (pose === 'five') {
      for (let i = 0; i < 5; i++) game.beginFingerContact(i, { ...center, x: .06 * i }, down, 'knead', 1);
    } else if (pose === 'pinch') {
      for (const x of [-1, 1]) game.beginFingerContact(x, { x, y: toy.bounds.y, z: 0 }, { x: -x, y: 0, z: 0 }, 'knead', 1);
    } else if (pose !== 'rest') {
      const tip = { x: pose === 'x' ? rest.maxX : 0, y: pose === 'y' ? rest.maxY : toy.bounds.y, z: pose === 'z' ? rest.maxZ : 0 };
      game.beginFingerContact(0, tip, down, 'stretch');
      const target = pose === 'diagonal' ? { x: 20, y: 12, z: 24 } : { ...tip, [pose]: 50 };
      game.moveFingerContact(0, target, down, target);
    }
    game.stepFixed();
    const { position, normal } = data.geometry.attributes;
    position.array.set(sculpt.pos);
    data.geometry.computeVertexNormals();
    expect(normal.array.every(Number.isFinite)).toBe(true);
    const bounds = sculpt.computeBounds();
    expect(bounds.minY).toBeGreaterThanOrEqual(.025);
    if (pose === 'x' || pose === 'y' || pose === 'z') {
      const span = (b: typeof bounds) => pose === 'x' ? b.maxX - b.minX
        : pose === 'y' ? b.maxY - b.minY : b.maxZ - b.minZ;
      expect(span(bounds) / span(rest)).toBeGreaterThanOrEqual(2.2);
      expect(span(bounds) / span(rest)).toBeLessThanOrEqual(2.60001);
    }
    for (const style of [null, ...SHELL_STYLES]) {
      if (style) {
        game.updateRecipe({ shellEnabled: true, shellStyle: style.id });
        layer.setStyle(style);
        shell.plates[0].stage = 'buckled';
        shell.plates[0].sink = .9;
      }
      layer.update(sculpt);
      bag.reset();
      bag.update(sculpt, bounds, game.getActiveFingers(), 1, time += .043, layer.coatingPositions);
      const points = style ? surface.geometry.attributes.position.array : sculpt.pos;
      if (style) expect(measure(bag, sculpt.pos).failed).toBe(0);
      const result = measure(bag, points);
      const s = stats[Number(!!style)];
      s.top = Math.min(s.top, result.top);
      s.bottom = Math.min(s.bottom, result.bottom);
      s.failed += result.failed;
    }
    // Without an outer shell to prop up the film, even the tips at the
    // edges of a large suspended petal must stay inside both panels.
    for (const addins of inclusions) {
      addins.update(time);
      const points = addins.inclusionPositions!;
      bag.reset();
      bag.update(sculpt, bounds, game.getActiveFingers(), 1, time, undefined, undefined, points);
      expect(measure(bag, points).failed).toBe(0);
    }
  }
  for (const s of stats) {
    expect(s.failed).toBe(0);
    expect(s.top).toBeGreaterThan(.015);
    expect(s.bottom).toBeGreaterThan(.005);
  }
  bag.dispose();
  for (const addins of inclusions) addins.dispose();
  layer.dispose();
  data.geometry.dispose();
});

it.each(['star_charms', 'gold_leaf', 'dried_petals'] as const)(
  'wraps the bowl rim, live slime, %s and cracking crust through a five-finger smash', addin => {
  const g = new GameEngine({ sandboxMode: true });
  g.selectToy('galaxy_slime');
  const pool = new SlimePoolRenderer(g), bag = new IridescentBagMesh();
  const layer = new CrispyGlazeLayer(pool.sheet, g.shell, .35, SHELL_STYLES[5]);
  const bounds = { minX: -1.76, maxX: 1.76, minY: 0, maxY: .94, minZ: -1.76, maxZ: 1.76 };
  g.updateRecipe({ bagEnabled: true, shellEnabled: true, holdShape: true, addin });
  const addins = new AddinInstancedLayer();
  addins.configure(pool.suspendedAddin, pool.sheet);
  let pops = 0, crinkles = 0;
  g.bus.on('bubble:pop', () => pops++);
  g.bus.on('bag:crinkle', () => crinkles++);
  for (const x of [0, -.6, .6, -1.5, 1.5]) {
    g.beginFingerContact(x, { x, y: .64, z: 0 }, { x: 0, y: -1, z: 0 }, 'knead', 1);
  }
  for (let frame = 0; frame < 80; frame++) {
    g.stepFixed();
    if (frame % 5) continue;
    pool.update(frame / 60, 1 / 60);
    layer.update(pool.sheet);
    addins.update(frame / 60);
    const inclusions = addins.inclusionPositions;
    bag.update(pool.sheet, bounds, g.getActiveFingers(), 1, frame / 60, layer.coatingPositions, pool.lip, inclusions);
    if (inclusions) expect(measure(bag, inclusions).failed).toBe(0);
    for (const points of [pool.sheet.pos, layer.coatingPositions!, pool.lip]) {
      expect(measure(bag, points).top).toBeGreaterThan(.09);
    }
    expect(pool.sheet.pos.every((v, i) => i % 3 !== 1 || v >= .169)).toBe(true);
    expect(g.slimeField.normals.every(Number.isFinite)).toBe(true);
  }
  expect(pops).toBeGreaterThan(0);
  expect(crinkles).toBeGreaterThan(0);
  expect(g.shell.getShatteredCount()).toBeGreaterThan(0);
  g.clearAllFingers();
  const frozen = g.slimeField.height.slice();
  g.stepFixed();
  expect(g.slimeField.height).toEqual(frozen);
  bag.dispose();
  addins.dispose();
  layer.dispose();
  pool.dispose();
});

it('lets finger ripples settle without pulsing again until the next movement', () => {
  const g = new GameEngine(), bag = new IridescentBagMesh();
  g.beginFingerContact(1, { x: 0, y: 1.6, z: 0 }, { x: 0, y: -1, z: 0 });
  g.stepFixed();
  const bounds = g.sculpt.computeBounds(), p = bag.mesh.geometry.attributes.position;
  bag.update(g.sculpt, bounds, [], 0, 0);
  const baseline = p.array.slice();
  const delta = () => {
    let peak = 0;
    for (let i = 0; i < baseline.length; i++) peak = Math.max(peak, Math.abs(p.array[i] - baseline[i]));
    return peak;
  };
  for (let i = 0; i < 24; i++) {
    bag.update(g.sculpt, bounds, g.getActiveFingers(), 0, i * .1);
    if (i === 0) expect(delta()).toBeGreaterThan(.01);
    if (i > 12) expect(delta()).toBeLessThan(.001);
  }
  bag.dispose();
});
