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
