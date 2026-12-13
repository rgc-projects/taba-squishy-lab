import * as T from 'three';
import { expect, it } from 'vitest';
import { SHELL_BY_ID, SHELL_STYLES, TOY_CATALOG } from '../src/core/data/toys';
import { GameEngine } from '../src/core/GameEngine';
import { DISH_Y } from '../src/core/systems/ShellShards';
import { CrispyGlazeLayer } from '../src/render/meshes/CrispyGlazeLayer';
import { IridescentBagMesh } from '../src/render/meshes/IridescentBagMesh';
import { createSculptedToy } from '../src/render/meshes/SculptedToyFactory';
import { SlimePoolRenderer } from '../src/render/meshes/SlimePoolRenderer';
import { VfxBurstSystem } from '../src/render/vfx/VfxBurstSystem';
import { dt, play, point } from './engine-fixture';
import { filmViolations } from './film-violations';

it('etches four stable zones, strengthens nearby hits in place and evicts only the oldest on overflow', () => {
  const game = play('crystal_berry'), { shell, bus } = game;
  shell.debugAdvancePlate('tap');
  expect(shell.impacts).toHaveLength(0);
  shell.debugAdvancePlate('crack');
  const first = { ...shell.impacts[0] };
  shell.applyTap(point(0, first.y - .24), point(0, shell.bounds.y + .03), .6, bus);
  expect(shell.impacts).toEqual([first]);
  expect(shell.lastImpactPos.y).toBeCloseTo(first.y - .24);
  shell.debugAdvancePlate('buckle');
  shell.debugAdvancePlate('shatter');
  expect(shell.impacts).toEqual([{ ...first, strength: 1 }]);
  for (let i = 0; i < 3; i++) shell.debugAdvancePlate('crack');
  expect(shell.impacts).toHaveLength(4);
  const marks = shell.impacts.map(m => ({ ...m }));
  shell.step(3);
  expect(shell.impactStrength).toBeLessThan(.001);
  expect(shell.impacts).toEqual(marks);
  shell.debugAdvancePlate('crack');
  expect(shell.impacts).toHaveLength(4);
  expect(shell.impacts[0]).toMatchObject(shell.lastImpactPos);
  expect(shell.impacts.slice(1)).toEqual(marks.slice(1));
  game.recoatShell();
  expect(shell.impacts).toEqual([]);
  shell.debugAdvancePlate('buckle');
  expect(shell.impacts).toHaveLength(1);
  shell.configure(false, SHELL_BY_ID.dark_chocolate);
  expect(shell.impacts).toEqual([]);
});

it('scores immediately, then reaches the end of the peel at 220 ms without overshooting', () => {
  const { shell, bus } = play('crystal_berry'), plate = shell.plates[0];
  let events = 0;
  bus.on('shell:shatter', () => { expect(plate.shattered).toBe(true); events++; });
  expect(plate.peel).toBe(0);
  shell.debugAdvancePlate('shatter', bus);
  expect(events).toBe(1);
  for (let i = 1; i <= 22; i++) {
    const before = plate.peel;
    shell.step(.01);
    expect(plate.peel).toBeGreaterThan(before);
    expect(plate.peel).toBeCloseTo(.01 + .99 * i / 22, 6);
  }
  expect(plate.peel).toBe(1);
  shell.step(.1);
  expect(plate.peel).toBe(1);
  expect(events).toBe(1);
});

it('throws broad chunks, long splinters and fine chips that rebound, rest and expire independently', () => {
  const { shell } = play('crystal_berry');
  shell.debugAdvancePlate('shatter');
  const chunks = shell.shards.filter(s => s.active), chips = shell.crumbs.filter(s => s.active);
  expect(chunks).toHaveLength(6);
  expect([3, 4]).toContain(chips.length);
  expect(chips.every(s => s.crumb && s.scale < .05)).toBe(true);
  expect(chunks.some(s => s.sx / s.sz > 2)).toBe(true);
  expect(chunks.some(s => s.sx / s.sz < 1.5)).toBe(true);
  const pieces = [...chunks, ...chips];
  expect(pieces.every(s => s.maxLife >= 5.5 && s.maxLife <= 8.5)).toBe(true);
  for (const s of [chunks[0], chips[0]]) Object.assign(s, { x: 1.6, y: DISH_Y + .001, vy: -2 });
  shell.step(dt);
  expect(chips[0].vy).toBeGreaterThan(chunks[0].vy);
  expect(chunks[0].vy).toBeGreaterThan(0);
  for (let i = 0; i < 300; i++) shell.step(dt);
  for (const s of pieces) expect(s).toMatchObject({ active: true, bounced: true, y: DISH_Y, vx: 0, vy: 0, vz: 0 });
  shell.step(3.5);
  expect(pieces.every(s => !s.active)).toBe(true);
});

it('updates the same four shader slots and both tinted batches across all six recoats', () => {
  const game = play(), { shell } = game;
  const data = createSculptedToy(game.getCurrentToy());
  const surface = { pos: data.restPositions };
  const layer = new CrispyGlazeLayer(data, shell, shell.bounds.y + .03, SHELL_STYLES[0]);
  const [mesh, pieces, crumbs] = layer.group.children as [T.Mesh, T.InstancedMesh, T.InstancedMesh];
  const shader = { ...T.ShaderLib.physical, uniforms: {} as Record<string, T.IUniform> };
  (mesh.material as T.MeshPhysicalMaterial).onBeforeCompile(shader as T.WebGLProgramParametersWithUniforms, {} as T.WebGLRenderer);
  expect(shader.fragmentShader).toContain('uniform vec4 uImpacts[4]');
  const slots = layer.uniforms.uImpacts.value;
  expect(shader.uniforms.uImpacts.value).toBe(slots);
  expect(slots).toHaveLength(4);
  for (const style of SHELL_STYLES) {
    shell.reset(style);
    layer.setStyle(style);
    layer.update(surface);
    expect(slots.every(v => !v.lengthSq())).toBe(true);
    expect(pieces.count + crumbs.count).toBe(0);
    expect(layer.uniforms.uTranslucent.value).toBe(Number(style.translucent));
    for (let i = 0; i < 4; i++) shell.debugAdvancePlate('crack');
    shell.debugAdvancePlate('shatter');
    shell.step(.14);
    layer.update(surface);
    expect(slots.map(v => v.toArray())).toEqual(shell.impacts.map(m => [m.x, m.y, m.z, m.strength]));
    expect(pieces.count).toBe(6);
    expect(crumbs.count).toBeGreaterThanOrEqual(3);
    for (const batch of [pieces, crumbs]) {
      expect(batch.material).toMatchObject({ transparent: style.translucent, roughness: style.roughness });
      expect(new Set(Array.from({ length: batch.count }, (_, i) => batch.instanceColor!.getX(i))).size).toBeGreaterThan(1);
    }
    const shard = shell.shards[0], matrix = new T.Matrix4();
    const scale = (remaining: number) => {
      shard.life = shard.maxLife - remaining;
      layer.update(surface);
      pieces.getMatrixAt(0, matrix);
      return matrix.getMaxScaleOnAxis();
    };
    const full = scale(2);
    expect(scale(.7)).toBeCloseTo(full, 6);
    expect(scale(.35)).toBeCloseTo(full / 2, 6);
    expect(scale(.02)).toBeLessThan(full * .01);
  }
  layer.dispose();
  data.geometry.dispose();
});

it.each(TOY_CATALOG)('keeps both beats of the live peel inside both sheets on $id', toy => {
  const game = new GameEngine({ sandboxMode: true });
  game.selectToy(toy.id);
  game.updateRecipe({ bagEnabled: true, shellEnabled: true });
  const { shell, sculpt } = game, bag = new IridescentBagMesh();
  const pool = toy.shape === 'slime_pool' ? new SlimePoolRenderer(game) : undefined;
  const data = pool?.sheet ?? createSculptedToy(toy);
  if (!pool) game.bindSculptMesh(data.restPositions, data.indices);
  const live = pool?.sheet ?? sculpt;
  const bounds = pool ? { minX: -1.76, maxX: 1.76, minY: 0, maxY: .94, minZ: -1.76, maxZ: 1.76 }
    : sculpt.computeBounds();
  const layer = new CrispyGlazeLayer(data, shell, toy.bounds.y + .03, SHELL_STYLES[0]);
  const geometry = (layer.group.children[0] as T.Mesh).geometry;
  const { aLayer, position } = geometry.attributes;
  const top = Array.from({ length: position.count }, (_, i) => i).filter(i => !aLayer.getX(i) && !aLayer.getZ(i));
  let time = 0;
  for (const style of SHELL_STYLES) {
    bag.reset();
    layer.setStyle(style);
    shell.reset(style);
    // Include the side walls as well as the crown, with one intact plate left.
    for (let i = 0; i < shell.plates.length - 1; i++) shell.debugAdvancePlate('shatter');
    const heights: number[] = [];
    for (const delta of [0, .066, .075, .078, .001]) {
      shell.step(delta);
      time += delta;
      pool?.update(time, delta);
      layer.update(live, delta);
      const points = layer.coatingPositions!;
      bag.update(live, bounds, [], 1, time, points, pool?.lip);
      expect(filmViolations(bag, points), style.id).toBe(0);
      if (toy.id === 'taba_paw') heights.push(Math.max(...top.map(i => position.getY(i))));
    }
    expect(shell.plates[0].peel).toBe(1);
    if (heights.length) {
      const [start, lifted, turning, flipped] = heights;
      expect(lifted).toBeGreaterThan(start);
      expect(turning).toBeGreaterThan(lifted);
      expect(flipped - lifted).toBeGreaterThan(2 * (lifted - start));
    }
  }
  bag.dispose();
  layer.dispose();
  if (pool) pool.dispose();
  else data.geometry.dispose();
});

it('selects matte flecks, crystalline glints or a soft powder puff by audio kind', () => {
  const game = play(), fx = new VfxBurstSystem(new T.Scene(), game);
  for (const style of SHELL_STYLES) {
    fx.bursts.reset();
    game.shell.reset(style);
    game.shell.debugAdvancePlate('shatter', game.bus);
    fx.update(0, .02);
    const batches = (fx.bursts.group.children as T.InstancedMesh[]).filter(b => b.count);
    if (style.audioKind === 'choco') {
      expect(batches).toHaveLength(1);
      expect(batches[0].geometry).toBeInstanceOf(T.TetrahedronGeometry);
      expect((batches[0].material as T.MeshPhysicalMaterial).roughness).toBeGreaterThan(.7);
    } else {
      const billboard = batches.find(b => b.material instanceof T.ShaderMaterial)!;
      const powder = (billboard.material as T.ShaderMaterial).defines.POWDER;
      expect(Boolean(powder)).toBe(style.audioKind === 'icing');
      expect(batches.length).toBe(style.audioKind === 'sugar' ? 2 : 1);
    }
    fx.update(1, 1);
    expect(batches.every(b => !b.count)).toBe(true);
  }
  fx.dispose();
});
