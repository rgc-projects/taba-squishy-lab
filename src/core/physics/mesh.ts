import type { Vec3 } from '../types';

export type Indices = Uint16Array | Uint32Array | null;

// Signed tetrahedra, omitting the common 1/6 factor since we use only ratios.
export function volume6(vertices: Float32Array, indices: Indices): number {
  let volume = 0;
  const count = indices?.length ?? vertices.length / 3;
  for (let i = 0; i + 2 < count; i += 3) {
    const a = 3 * (indices?.[i] ?? i);
    const b = 3 * (indices?.[i + 1] ?? i + 1);
    const c = 3 * (indices?.[i + 2] ?? i + 2);
    volume += vertices[a] * (vertices[b + 1] * vertices[c + 2] - vertices[b + 2] * vertices[c + 1])
      + vertices[a + 1] * (vertices[b + 2] * vertices[c] - vertices[b] * vertices[c + 2])
      + vertices[a + 2] * (vertices[b] * vertices[c + 1] - vertices[b + 1] * vertices[c]);
  }
  return volume;
}

// A small closed mesh for headless play until the detailed toy is bound.
export function ellipsoid(bounds: Vec3) {
  const rings = 16, slices = 32;
  const positions = [0, .03 + 2 * bounds.y, 0];
  const indices: number[] = [];
  const south = 1 + (rings - 1) * slices;
  for (let j = 1; j < rings; j++) {
    const phi = Math.PI * j / rings;
    for (let i = 0; i < slices; i++) {
      const a = i * Math.PI * 2 / slices;
      positions.push(bounds.x * Math.sin(phi) * Math.cos(a),
        .03 + bounds.y * (1 + Math.cos(phi)), bounds.z * Math.sin(phi) * Math.sin(a));
      const v = 1 + (j - 1) * slices + i;
      const w = 1 + (j - 1) * slices + (i + 1) % slices;
      if (j === 1) indices.push(0, w, v);
      if (j === rings - 1) indices.push(v, w, south);
      else indices.push(v, w, v + slices, w, w + slices, v + slices);
    }
  }
  positions.push(0, .03, 0);
  return { positions: new Float32Array(positions), indices: new Uint16Array(indices) };
}

// Weld duplicate positions for adjacency only, keeping render seams and vertex order intact.
export function adjacency(rest: Float32Array, indices: Indices) {
  const n = rest.length / 3;
  const welded = new Map<string, number>();
  const ids = new Uint32Array(n);
  const sets: Set<number>[] = [];
  for (let i = 0; i < n; i++) {
    const k = 3 * i;
    const key = [rest[k], rest[k + 1], rest[k + 2]].map(v => Math.round(v * 1e6)).join(',');
    const id = welded.get(key) ?? i;
    welded.set(key, id);
    ids[i] = id;
    sets[i] = sets[id] ?? new Set();
  }
  const count = indices?.length ?? n;
  const boundary = new Set<number>();
  for (let i = 0; i + 2 < count; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = i + j, b = i + (j + 1) % 3;
      const v = ids[indices?.[a] ?? a], w = ids[indices?.[b] ?? b];
      if (v === w) continue;
      if (!boundary.delete(w * n + v)) boundary.add(v * n + w);
      sets[v].add(w);
      sets[w].add(v);
    }
  }
  const offsets = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) offsets[i + 1] = offsets[i] + sets[i].size;
  const neighbors = new Uint32Array(offsets[n]);
  for (let i = 0; i < n; i++) neighbors.set(Array.from(sets[i]), offsets[i]);
  return { offsets, neighbors, closed: boundary.size === 0 && count % 3 === 0 };
}
