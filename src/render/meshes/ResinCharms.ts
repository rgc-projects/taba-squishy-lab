import * as T from 'three';
import type { FloatingCharmState } from '../../core/types';

// A unit charm lies in XY with a small rolled bevel for softbox reflections.
export function resinCharm(kind: FloatingCharmState['kind']) {
  const s = new T.Shape();
  if (kind === 'star') {
    for (let i = 0; i < 10; i++) {
      const a = Math.PI * i / 5, r = i % 2 ? .46 : .94;
      const x = -Math.sin(a) * r, y = Math.cos(a) * r;
      if (i === 0) s.moveTo(x,y);
      else s.lineTo(x,y);
    }
  } else if (kind === 'heart') {
    s.moveTo(0,-.84);
    s.bezierCurveTo(-.22,-.56,-1,.03,-.89,.5);
    s.bezierCurveTo(-.79,.93,-.29,.97,0,.55);
    s.bezierCurveTo(.29,.97,.79,.93,.89,.5);
    s.bezierCurveTo(1,.03,.22,-.56,0,-.84);
  } else {
    s.moveTo(.43,.83);
    s.bezierCurveTo(-1.22,1.26,-1.24,-1.15,.37,-.82);
    s.quadraticCurveTo(.67,-.75,.79,-.51);
    s.bezierCurveTo(-.22,-.67,-.47,.52,.43,.83);
  }
  s.closePath();
  return new T.ExtrudeGeometry(s, {
    depth: .24, bevelSegments: 2, bevelThickness: .087, bevelSize: .063, curveSegments: 9,
  }).translate(0, 0, -.12);
}

// Fold each torn edge toward the same off-centre crease. Independent triangle
// normals give the foil several narrow highlights as the softboxes sweep by.
function goldLeaf() {
  const rim = [
    [.008, .075, .002], [-.029, .043, -.002], [-.027, .036, .002],
    [-.057, .009, .001], [-.038, -.029, -.004], [-.012, -.068, .003],
    [.035, -.024, -.003], [.055, -.012, 0], [.026, .041, -.004],
  ];
  const points: number[] = [];
  rim.forEach((p, i) => points.push(-.009, .006, .006, ...p, ...rim[(i + 1) % rim.length]));
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  geo.computeVertexNormals();
  return geo;
}

// Loft from the tapered stem to two round lobes with a cleft between them.
// The rolled edges and recessed midrib bend the light across the petal.
function cherryPetal() {
  const positions: number[] = [], colors: number[] = [], triangles: number[] = [];
  const columns = 16, rows = 6;
  let previous: number[] = [];
  for (let i = 0; i <= columns; i++) {
    const angle = Math.PI * (i / columns - .5);
    const x = Math.sin(angle), side = Math.abs(x), arch = Math.cos(angle);
    const vein = Math.exp(-80 * x * x);
    const stem = .023 - .129 * arch * (1 - .53 * side);
    const tip = .023 + .075 * arch - .037 * Math.max(0, 1 - side / .36);
    const column: number[] = [];
    for (let j = 0; j <= rows; j++) {
      const t = j / rows;
      if (j && (i === 0 || i === columns)) column.push(column[0]);
      else {
        column.push(positions.length / 3);
        const curl = .008 * x * x + .004 * t * (t + x) - .004 * vein;
        positions.push(.071 * x, stem + (tip - stem) * t, curl);
        const blush = Math.min(1, .76 * t + .21 * vein + .17 * side);
        colors.push(1, .21 + .79 * blush, .46 + .54 * blush);
      }
      if (!i || !j) continue;
      const a = previous[j - 1], b = column[j - 1], c = column[j], d = previous[j];
      if (b !== c) triangles.push(a, b, c);
      if (a !== d) triangles.push(a, c, d);
    }
    previous = column;
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geo.setIndex(triangles);
  geo.computeVertexNormals();
  return geo;
}

export function luxuryBatch(kind: 'gold_leaf' | 'dried_petals', capacity: number) {
  if (kind === 'gold_leaf') return instances(goldLeaf(), new T.MeshPhysicalMaterial({
    side: T.DoubleSide, metalness: .82, roughness: .20, envMapIntensity: 1.85,
    clearcoat: .32, clearcoatRoughness: .17, emissive: 0x351600, emissiveIntensity: .42,
  }), capacity);
  return instances(cherryPetal(), new T.MeshPhysicalMaterial({
    side: T.DoubleSide, vertexColors: true, roughness: .46, sheen: .45,
    sheenColor: 0xffb7d3, clearcoat: .24, clearcoatRoughness: .24,
  }), capacity);
}

export function instances(geo: T.BufferGeometry, mat: T.MeshPhysicalMaterial, capacity: number) {
  const mesh = new T.InstancedMesh(geo, mat, capacity);
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  return mesh;
}

export function upload(mesh: T.InstancedMesh) {
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

export function release(mesh: T.InstancedMesh<T.BufferGeometry,T.Material>) {
  mesh.removeFromParent();
  mesh.dispose();
  mesh.geometry.dispose();
  mesh.material.dispose();
}
