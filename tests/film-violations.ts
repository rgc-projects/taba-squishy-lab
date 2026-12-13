import type { IridescentBagMesh } from '../src/render/meshes/IridescentBagMesh';

// All four support nodes enclosing a vertex must clear it, which also bounds
// the two triangles regardless of the diagonal used by the PVC mesh.
export function filmViolations(bag: IridescentBagMesh, vertices: ArrayLike<number>) {
  const p = bag.mesh.geometry.attributes.position, stride = 49, rows = 37;
  const left = p.getX(18 * stride), back = p.getZ(24);
  const sx = 48 / (p.getX(18 * stride + 48) - left), sz = 36 / (p.getZ(36 * stride + 24) - back);
  let failed = 0;
  for (let i = 0; i < vertices.length; i += 3) {
    const k = Math.floor((vertices[i] - left) * sx) + stride * Math.floor((vertices[i + 2] - back) * sz);
    for (const v of [k, k + 1, k + stride, k + stride + 1]) {
      if (!(p.getY(v) > vertices[i + 1] && p.getY(v + stride * rows) < vertices[i + 1])) failed++;
    }
  }
  return failed;
}
