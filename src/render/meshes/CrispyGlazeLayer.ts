import * as T from 'three';
import type { SoftBodySculptEngine } from '../../core/physics/SoftBodySculptEngine';
import { PLATE_DIRS, type ShellSystem } from '../../core/systems/ShellSystem';
import type { SculptedToyMeshData } from './SculptedToyFactory';

const offset = .032;
const white = new T.Color(0xffffff);

export class CrispyGlazeLayer {
  readonly group = new T.Group();
  readonly triSeamFactor: Float32Array;
  readonly triPlateIds: Uint8Array;
  private readonly shell = new T.Mesh(new T.BufferGeometry(), new T.MeshPhysicalMaterial({
    vertexColors: true, transparent: true, opacity: .27, depthWrite: false, ior: 1.51,
    roughness: .075, clearcoat: 1, clearcoatRoughness: .051, envMapIntensity: 1.36,
  }));
  private readonly shards: T.InstancedMesh<T.TetrahedronGeometry, T.MeshPhysicalMaterial>;
  private readonly tmp = new T.Object3D();
  private readonly tint = new T.Color();
  private readonly seam: Float32Array;

  constructor(private data: SculptedToyMeshData, private system: ShellSystem, centerY: number) {
    const { indices, restPositions } = data;
    const n = indices.length;
    this.triSeamFactor = new Float32Array(n / 3);
    this.triPlateIds = new Uint8Array(n / 3);
    this.seam = new Float32Array(n);
    const direction = new T.Vector3(), point = new T.Vector3();
    const sites = PLATE_DIRS.map(d => new T.Vector3(d.x,d.y,d.z));
    for (let i = 0; i < n; i += 3) {
      direction.set(0, 0, 0);
      for (let j = 0; j < 3; j++) direction.add(point.fromArray(restPositions, 3 * indices[i + j]));
      direction.y -= centerY * 3;
      direction.normalize();
      let best = -2, second = -2, id = 0;
      for (let k = 0; k < sites.length; k++) {
        const dot = direction.dot(sites[k]);
        if (dot > best) { second = best; best = dot; id = k; }
        else second = Math.max(second, dot);
      }
      this.triPlateIds[i / 3] = id;
      const seam = this.triSeamFactor[i / 3] = Math.exp(-54 * (best - second));
      // Interpolate the distance at corners for a fine line across triangle edges.
      for (let j = 0; j < 3; j++) {
        point.fromArray(restPositions, 3 * indices[i + j]);
        point.y -= centerY;
        point.normalize();
        let other = -2;
        for (let k = 0; k < sites.length; k++) {
          if (k !== id) other = Math.max(other, point.dot(sites[k]));
        }
        this.seam[i + j] = Math.max(seam * .42, Math.exp(-99 * Math.max(0, point.dot(sites[id]) - other)));
      }
    }
    for (const name of ['position','normal','color']) {
      this.shell.geometry.setAttribute(name, new T.BufferAttribute(new Float32Array(n * 3), 3)
        .setUsage(T.DynamicDrawUsage));
    }
    this.shell.renderOrder = 3;
    this.shell.frustumCulled = false;
    this.shell.material.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
        float fracture = smoothstep(1.01, 1.9, vColor.r);
        diffuseColor.a += .69 * fracture;
        outgoingLight += vec3(.83, .95, 1.) * (fracture + .32 * totalSpecular);
        #include <opaque_fragment>
      `);
    };
    this.shards = new T.InstancedMesh(new T.TetrahedronGeometry(.67), new T.MeshPhysicalMaterial({
      roughness: .095, clearcoat: 1, iridescence: .26, transparent: true, opacity: .79,
      flatShading: true, envMapIntensity: 1.53,
    }), system.shards.length);
    this.shards.frustumCulled = false;
    this.shards.renderOrder = 4;
    this.shards.count = 0;
    this.group.add(this.shell, this.shards);
  }

  update(sculpt: SoftBodySculptEngine) {
    this.group.visible = this.system.enabled;
    if (!this.group.visible) return;
    const { indices, geometry } = this.data;
    const { position, normal, color } = this.shell.geometry.attributes;
    const normals = geometry.attributes.normal.array, p = sculpt.pos;
    const tint = this.tint.set(this.system.color).lerp(white, .65);
    let count = 0;
    for (let t = 0; t < this.triPlateIds.length; t++) {
      const plate = this.system.plates[this.triPlateIds[t]];
      if (plate.shattered) continue;
      const stress = plate.stress * .84 + (plate.cracked ? .83 : 0);
      for (let j = 0; j < 3; j++) {
        const i = 3 * t + j, k = 3 * indices[i];
        const seam = this.seam[i] * stress;
        const x = normals[k], y = normals[k + 1], z = normals[k + 2];
        position.setXYZ(count, p[k] + offset*x, p[k+1] + offset*y, p[k+2] + offset*z);
        normal.setXYZ(count, x, y, z);
        color.setXYZ(count++, tint.r + seam * 1.35, tint.g + seam * 1.54, tint.b + seam * 1.68);
      }
    }
    this.shell.geometry.setDrawRange(0, count);
    position.needsUpdate = normal.needsUpdate = color.needsUpdate = true;

    const pieces = this.shards, tmp = this.tmp;
    pieces.count = 0;
    for (const s of this.system.shards) {
      if (!s.active) continue;
      tmp.position.set(s.x,s.y,s.z);
      tmp.rotation.set(s.rx,s.ry,s.rz);
      tmp.scale.set(1,.46,.74).multiplyScalar(s.scale * Math.min(1, (s.maxLife - s.life) * 4));
      tmp.updateMatrix();
      pieces.setMatrixAt(pieces.count, tmp.matrix);
      pieces.setColorAt(pieces.count++, tint.set(s.color).lerp(white, .47));
    }
    pieces.instanceMatrix.needsUpdate = true;
    if (pieces.instanceColor) pieces.instanceColor.needsUpdate = true;
  }

  dispose() {
    this.group.removeFromParent();
    for (const mesh of [this.shell, this.shards]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.shards.dispose();
  }
}
