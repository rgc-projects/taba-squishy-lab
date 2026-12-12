import * as T from 'three';
import { expect, it } from 'vitest';
import { TOY_BY_ID } from '../src/core/data/toys';
import { volume6 } from '../src/core/physics/mesh';
import { createSculptedToy } from '../src/render/meshes/SculptedToyFactory';

it.each(['butter_toast', 'macaron_stack', 'jelly_bunny'] as const)(
  'builds %s as a single closed, outward-facing manifold at catalog size', id => {
    const toy = TOY_BY_ID[id], b = toy.bounds;
    const { geometry, restPositions, indices, vertexCount } = createSculptedToy(toy);
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox!;
    expect(min.y).toBeGreaterThanOrEqual(.025);
    expect(min.distanceTo(new T.Vector3(-b.x, .025, -b.z))).toBeLessThan(1e-6);
    expect(max.distanceTo(new T.Vector3(b.x, .025 + 2 * b.y, b.z))).toBeLessThan(1e-6);
    expect(volume6(restPositions, indices)).toBeGreaterThan(0);

    // Every directed edge must occur exactly once and have exactly one twin.
    const edges = new Set<number>(), vertices = new Set<number>();
    const triangle = new T.Triangle(), normal = new T.Vector3(), average = new T.Vector3();
    const { position, normal: normals } = geometry.attributes;
    let minArea = Infinity, worstAlignment = 1;
    for (let i = 0; i < indices.length; i += 3) {
      average.set(0, 0, 0);
      for (let k = 0; k < 3; k++) {
        const a = indices[i + k], b = indices[i + (k + 1) % 3];
        edges.add(a * vertexCount + b);
        vertices.add(a);
        average.add(normal.fromBufferAttribute(normals, a));
      }
      triangle.a.fromBufferAttribute(position, indices[i]);
      triangle.b.fromBufferAttribute(position, indices[i + 1]);
      triangle.c.fromBufferAttribute(position, indices[i + 2]);
      minArea = Math.min(minArea, triangle.getArea());
      worstAlignment = Math.min(worstAlignment, triangle.getNormal(normal).dot(average.normalize()));
    }
    expect(minArea).toBeGreaterThan(1e-6);
    expect(worstAlignment).toBeGreaterThan(0);
    expect(edges.size).toBe(indices.length);
    expect([...edges].every(e => edges.has(e % vertexCount * vertexCount + Math.floor(e / vertexCount)))).toBe(true);
    expect(vertices.size).toBe(vertexCount);
    expect(vertices.size - edges.size / 2 + indices.length / 3).toBe(2);
    geometry.dispose();
  });

it('raises a golden butter pat above a twin-arched crust and keeps it yellow when recolored', () => {
  const data = createSculptedToy(TOY_BY_ID.butter_toast);
  const { position } = data.geometry.attributes;
  const points = Array.from({ length: data.vertexCount }, (_, i) => i);
  const center = points.filter(i => Math.abs(position.getX(i)) < .05);
  const top = center.reduce((a, b) => position.getY(a) > position.getY(b) ? a : b);
  const crumb = points.filter(i => Math.abs(position.getX(i)) > .66);
  expect(position.getY(top) - Math.max(...crumb.map(i => position.getY(i)))).toBeGreaterThan(.14);
  const notch = Math.min(...center.map(i => position.getZ(i)));
  for (const sign of [-1, 1]) {
    expect(points.some(i => sign * position.getX(i) > .4 && position.getZ(i) < notch - .12)).toBe(true);
  }
  data.recolor(TOY_BY_ID.jelly_bunny.material);
  expect(new T.Color().fromArray(data.baseColors, 3 * top).getHex()).toBe(0xffe26a);
  data.geometry.dispose();
});

it('gives the macaron a protruding band and flutes on both shell feet', () => {
  const toy = TOY_BY_ID.macaron_stack, { geometry } = createSculptedToy(toy);
  const { position } = geometry.attributes;
  const radius = (i: number) => Math.hypot(position.getX(i), position.getZ(i));
  const height = (i: number) => (position.getY(i) - .025) / toy.bounds.y - 1;
  const points = Array.from({ length: position.count }, (_, i) => i);
  const filling = points.filter(i => Math.abs(height(i)) < .01);
  expect(Math.min(...filling.map(radius))).toBeCloseTo(toy.bounds.x);
  for (const sign of [-1, 1]) {
    const foot = points.filter(i => Math.abs(sign * height(i) - .28) < .03).map(radius);
    expect(Math.max(...foot)).toBeLessThan(toy.bounds.x);
    expect(Math.max(...foot) - Math.min(...foot)).toBeGreaterThan(.075);
  }
  geometry.dispose();
});

it('separates both bunny ears above the dome and masks the planar face off the back', () => {
  const { geometry } = createSculptedToy(TOY_BY_ID.jelly_bunny);
  const { position, uv, aDetail } = geometry.attributes;
  const points = Array.from({ length: position.count }, (_, i) => i);
  const ears = points.filter(i => position.getY(i) > 1.55);
  expect(ears.every(i => Math.abs(position.getX(i)) > .24)).toBe(true);
  for (const sign of [-1, 1]) {
    expect(ears.some(i => sign * position.getX(i) > .6 && position.getY(i) > 2.15)).toBe(true);
  }
  expect(points.every(i => Math.abs(uv.getX(i) - .5 - position.getX(i) / 2.48) < 1e-6 &&
    Math.abs(uv.getY(i) - .5 - (position.getY(i) - 1.04) / 2.48) < 1e-6)).toBe(true);
  expect(points.every(i => position.getZ(i) > 0 || aDetail.getX(i) === 0)).toBe(true);
  expect(points.every(i => position.getZ(i) < .78 || aDetail.getX(i) === 1)).toBe(true);
  geometry.dispose();
});
