import * as T from 'three';
import { expect, it, vi } from 'vitest';
import { ADDIN_BY_ID, SHELL_STYLES, TOY_BY_ID } from '../src/core/data/toys';
import { GameEngine } from '../src/core/GameEngine';
import { createSculptedToy } from '../src/render/meshes/SculptedToyFactory';
import { SlimePoolRenderer } from '../src/render/meshes/SlimePoolRenderer';
import { AddinInstancedLayer, VfxBurstSystem } from '../src/render/vfx/VfxBurstSystem';

const inclusions = ['gold_leaf', 'dried_petals'] as const;
type Batch = T.InstancedMesh<T.BufferGeometry, T.MeshPhysicalMaterial>;

it.each(inclusions)('renders %s as one sculpted batch attached to the moving bunny', kind => {
  const layer = new AddinInstancedLayer();
  const mold = createSculptedToy(TOY_BY_ID.jelly_bunny);
  layer.configure(kind, mold, 'jelly_bunny');
  layer.update(0);
  expect(layer.group.children).toHaveLength(1);
  const mesh = layer.group.children[0] as Batch;
  expect(mesh.count).toBe(ADDIN_BY_ID[kind].count);
  const { position, normal, color } = mesh.geometry.attributes;
  const vertex = new T.Vector3();
  const points = Array.from({ length: position.count }, (_, i) => new T.Vector3().fromBufferAttribute(position, i));
  const box = new T.Box3().setFromPoints(points).getSize(vertex);
  expect(box.z).toBeGreaterThan(.005);
  expect(box.z).toBeLessThan(box.y / 8);
  expect(points.every((_, i) => vertex.fromBufferAttribute(normal, i).length() > .99)).toBe(true);
  if (kind === 'gold_leaf') {
    expect(mesh.material).toMatchObject({ metalness: .82, roughness: .20 });
    const facets = new Set(points.map((_, i) => normal.getX(i)));
    expect(facets.size).toBeGreaterThanOrEqual(5);
  } else {
    const peak = (sign: number) => Math.max(...points.filter(p => Math.sign(p.x) === sign).map(p => p.y));
    expect(Math.min(peak(-1), peak(1)) - peak(0)).toBeGreaterThan(.02);
    expect(mesh.material.vertexColors).toBe(true);
    expect(color.count).toBe(position.count);
  }
  const before = mesh.instanceMatrix.array.slice();
  mold.geometry.translate(.25, .32, -.16);
  layer.update(0);
  for (let i = 0; i < mesh.count; i++) {
    const offset = 16 * i + 12;
    const { x, y, z } = vertex.fromArray(before, offset);
    expect(z > .4 && Math.abs(x) < .7 && Math.abs(y - .82) < .3).toBe(false);
    vertex.fromArray(mesh.instanceMatrix.array, offset);
    expect(vertex.x - x).toBeCloseTo(.25);
    expect(vertex.y - y).toBeCloseTo(.32);
    expect(vertex.z - z).toBeCloseTo(-.16);
  }
  const dispose = vi.spyOn(mesh.geometry, 'dispose');
  const release = vi.spyOn(mesh.material, 'dispose');
  layer.configure(kind, mold, 'jelly_bunny');
  expect(dispose).not.toHaveBeenCalled();
  layer.configure('none');
  expect(layer.group.children).toHaveLength(0);
  expect(dispose).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
  layer.dispose();
  mold.geometry.dispose();
});

it.each(inclusions)('sprinkles %s into the pool at mixed depths below the coating and within its rim', kind => {
  const game = new GameEngine({ sandboxMode: true });
  game.selectToy('galaxy_slime');
  const pool = new SlimePoolRenderer(game), fx = new VfxBurstSystem(new T.Scene(), game);
  game.enterCraftMode();
  game.updateRecipe({ addin: kind });
  pool.update(0, 0);
  fx.addins.configure(pool.suspendedAddin, pool.sheet);
  fx.update(.1, .1);
  const mesh = fx.addins.group.children[0] as Batch;
  const active = (fx.bursts.group.children as Batch[]).filter(batch => batch.count > 0);
  expect(active).toHaveLength(1);
  expect(active[0].count).toBe(ADDIN_BY_ID[kind].count);
  expect(active[0].material.metalness).toBe(mesh.material.metalness);
  const matrix = new T.Matrix4(), point = new T.Vector3();
  const supports = fx.addins.inclusionPositions!;
  const support = new T.Vector3();
  let error = 0;
  const tops: number[] = [];
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    const positions = mesh.geometry.attributes.position;
    let top = -Infinity;
    for (let j = 0; j < positions.count; j++) {
      point.fromBufferAttribute(positions, j).applyMatrix4(matrix);
      support.fromArray(supports, (i * positions.count + j) * 3);
      error = Math.max(error, point.distanceTo(support));
      const { x, y, z } = point;
      if (Math.hypot(x, z) > game.slimeField.radius) throw new Error('Inclusion outside pool');
      top = Math.max(top, y - game.slimeField.sampleHeightWorld(x, z));
    }
    tops.push(top);
  }
  expect(error).toBeLessThan(1e-6);
  expect(Math.max(...tops)).toBeLessThan(Math.min(...SHELL_STYLES.map(s => s.thickness)));
  expect(Math.max(...tops)).toBeGreaterThan(0);
  expect(Math.min(...tops)).toBeLessThan(0);
  game.updateRecipe({ addin: 'star_charms' });
  fx.addins.configure(pool.suspendedAddin, pool.sheet);
  expect(fx.addins.group.children).toHaveLength(0);
  expect(fx.addins.inclusionPositions).toBeUndefined();
  fx.dispose();
  pool.dispose();
});
