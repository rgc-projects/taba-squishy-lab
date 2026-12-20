import * as T from 'three';
import type { GameEngine } from '../../core/GameEngine';
import type { SlimeFluidField } from '../../core/physics/SlimeFluidField';
import { isMobileDevice } from '../../platform/BrowserCompat';
import { SquishyMaterialLibrary, applyToyMaterial } from '../materials/SquishyMaterialLibrary';
import { instances, release, resinCharm, upload } from './ResinCharms';

function grid(field: SlimeFluidField) {
  const { size: n, mask, radius } = field;
  const cells: number[] = [], triangles: number[] = [];
  const remap = new Int32Array(mask.length).fill(-1);
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) { remap[i] = cells.length; cells.push(i); }
  }
  for (let z = 0; z < n - 1; z++) for (let x = 0; x < n - 1; x++) {
    const a = z * n + x;
    const corners = [a, a + n, a + n + 1, a + 1].map(i => remap[i]).filter(i => i >= 0);
    if (corners.length >= 3) triangles.push(corners[0], corners[1], corners[2]);
    if (corners.length === 4) triangles.push(corners[0], corners[2], corners[3]);
  }
  const geometry = new T.BufferGeometry();
  const position = new T.BufferAttribute(new Float32Array(cells.length * 3), 3);
  cells.forEach((i, k) => position.setXYZ(k,
    radius * (2 * (i % n) / (n - 1) - 1), field.restHeight[i], radius * (2 * Math.floor(i / n) / (n - 1) - 1)));
  geometry.setIndex(triangles);
  geometry.setAttribute('position', position.setUsage(T.DynamicDrawUsage));
  for (const name of ['normal','color','aStress','aDetail']) {
    const size = name === 'aDetail' ? 2 : name === 'aStress' ? 1 : 3;
    geometry.setAttribute(name, new T.BufferAttribute(new Float32Array(cells.length * size), size)
      .setUsage(T.DynamicDrawUsage));
  }
  geometry.boundingSphere = new T.Sphere(new T.Vector3(0,.5,0), 1.8);
  return { geometry, cells, radius, vertexCount: cells.length, restPositions: position.array.slice() as Float32Array,
    indices: geometry.index!.array as Uint16Array, pos: position.array };
}

function lathe(points: number[][], segs = isMobileDevice() ? 64 : 128) {
  return new T.LatheGeometry(points.map(([x,y]) => new T.Vector2(x,y)), segs);
}

function charmBatch(kind: 'moon' | 'star' | 'heart') {
  return instances(resinCharm(kind), new T.MeshPhysicalMaterial({
    clearcoat: 1, roughness: .17, iridescence: .31, metalness: .15,
  }), 16);
}

export class SlimePoolRenderer {
  readonly group = new T.Group();
  readonly surface: T.Mesh<T.BufferGeometry,T.MeshPhysicalMaterial>;
  readonly library = new SquishyMaterialLibrary();
  readonly sheet: ReturnType<typeof grid>;
  readonly lip = new Float32Array(192 * 3);
  private readonly cells: number[];
  private readonly bowl = new T.Mesh(lathe([
    [0,.065],[.9,.065],[.98,.005],[1.11,.005],[1.19,.065],[1.37,.103],[1.55,.17],
    [1.68,.32],[1.73,.56],[1.758,.746],[1.748,.778],[1.71,.791],[1.675,.764],
    [1.65,.54],[1.605,.35],[1.45,.22],[1.27,.158],[0,.158],
  ]), new T.MeshPhysicalMaterial({
    color: 0xe1f6ff, transparent: true, opacity: .32, roughness: .21, clearcoat: 1,
    clearcoatRoughness: .061, ior: 1.52, iridescence: .22, depthWrite: false, side: T.DoubleSide,
  }));
  private readonly rim = new T.Mesh(new T.TorusGeometry(1.714,.044,14,isMobileDevice() ? 64 : 128),
    new T.MeshPhysicalMaterial({ color: 0xe4fcff, transparent: true, opacity: .56, clearcoat: 1,
      roughness: .058, iridescence: .32 }));
  private readonly meniscus = new T.Mesh(lathe([
    [0,.16],[1.29,.16],[1.46,.22],[1.588,.35],[1.65,.543],[1.597,.531],
  ]), new T.MeshPhysicalMaterial({ clearcoat: 1, roughness: .11, side: T.DoubleSide }));
  private readonly charms = { star: charmBatch('star'), moon: charmBatch('moon'), heart: charmBatch('heart') };
  readonly bubbles = instances(new T.SphereGeometry(1, 24, 16), new T.MeshPhysicalMaterial({
    color: 0xc7f7ff, transparent: true, opacity: .71, clearcoat: 1, roughness: .05, ior: 1.36,
    iridescence: .84, iridescenceIOR: 1.45, envMapIntensity: 1.48,
  }), 20);
  private readonly tmp = new T.Object3D();
  private readonly colors = [0xffea96,0xffafdf,0xa2fff0].map(hex => new T.Color(hex));

  constructor(private engine: GameEngine) {
    const { geometry, cells } = this.sheet = grid(engine.slimeField);
    for (let i = 0; i < 192; i++) {
      const a = i * Math.PI / 96;
      this.lip.set([1.76 * Math.cos(a), .82, 1.76 * Math.sin(a)], 3*i);
    }
    this.cells = cells;
    this.surface = new T.Mesh(geometry, this.library.material);
    this.surface.receiveShadow = true;
    this.rim.rotation.x = Math.PI / 2;
    this.rim.position.y = .768;
    this.bowl.renderOrder = 2;
    this.group.add(this.surface, this.bowl, this.meniscus, this.rim, ...Object.values(this.charms));
  }

  get suspendedAddin() {
    const { addin } = this.engine.recipe;
    return addin === 'gold_leaf' || addin === 'dried_petals' ? addin : 'none';
  }

  refreshAppearance() {
    const preset = this.engine.getMaterialPreset(), mat = this.surface.material;
    const useTransmission = this.engine.settings.highQuality && !isMobileDevice();
    applyToyMaterial(mat, preset, this.engine.recipe, null, useTransmission);
    const jelly = this.engine.recipe.finish === 'translucent_jelly';
    if (jelly) {
      mat.clearcoat = 1;
      mat.clearcoatRoughness = .045;
      mat.roughness = .06;
      mat.sheen = .26;
    }
    mat.iridescence = jelly ? .33 : .03;
    mat.iridescenceThicknessRange = [170, 460];
    mat.transmission = Math.min(.23, mat.transmission);
    this.meniscus.material.color.set(preset.baseColor);
  }

  update(time: number, dt: number) {
    const field = this.engine.slimeField, tmp = this.tmp;
    const fluid = this.group.visible = this.engine.isSlimeFluidMode();
    this.bubbles.count = 0;
    for (const b of this.engine.bubbles.bubbles) {
      if (b.popped) continue;
      const pulse = b.stress ** 2 * (.13 + .11 * Math.sin(time * 44 + b.id));
      tmp.position.copy(b.worldPos);
      tmp.rotation.set(0,0,0);
      tmp.scale.setScalar(b.radius * (1 + pulse) * (fluid ? 1.23 : 1));
      tmp.updateMatrix();
      this.bubbles.setMatrixAt(this.bubbles.count++, tmp.matrix);
    }
    if (this.bubbles.count) upload(this.bubbles);
    if (!fluid) return false;
    this.library.update(time, dt, .94);
    const { position, normal, color, aStress } = this.surface.geometry.attributes;
    let changed = false;
    for (let k = 0; k < this.cells.length; k++) {
      const i = this.cells[k], n = i * 3;
      if (!changed && position.getY(k) === field.smoothHeight[i] && normal.getX(k) === field.normals[n]
        && normal.getY(k) === field.normals[n+1] && normal.getZ(k) === field.normals[n+2] && color.getX(k) === field.dyeR[i]
        && color.getY(k) === field.dyeG[i] && color.getZ(k) === field.dyeB[i]) continue;
      changed = true;
      position.setY(k, field.smoothHeight[i]);
      normal.setXYZ(k, field.normals[n], field.normals[n+1], field.normals[n+2]);
      color.setXYZ(k, field.dyeR[i], field.dyeG[i], field.dyeB[i]);
      aStress.setX(k, Math.min(1, 2.3 * Math.abs(field.smoothHeight[i] - field.restHeight[i])));
    }
    if (changed) position.needsUpdate = normal.needsUpdate = color.needsUpdate = aStress.needsUpdate = true;
    for (const mesh of Object.values(this.charms)) mesh.count = 0;
    if (this.suspendedAddin !== 'none') return changed;
    for (const charm of field.charms) {
      const mesh = this.charms[charm.kind];
      const y = charm.y + .008 * Math.sin(time * 2 + charm.angle);
      tmp.position.set(charm.x,y,charm.z);
      tmp.rotation.set(-Math.PI / 2 + .12 * Math.sin(charm.angle), 0, charm.angle);
      tmp.scale.setScalar(charm.scale);
      tmp.updateMatrix();
      mesh.setMatrixAt(mesh.count, tmp.matrix);
      mesh.setColorAt(mesh.count++, this.colors[charm.colorIndex]);
    }
    for (const mesh of Object.values(this.charms)) upload(mesh);
    return changed;
  }

  dispose() {
    this.group.removeFromParent();
    for (const obj of [this.surface, this.bowl, this.meniscus, this.rim]) {
      obj.geometry.dispose();
      obj.material.dispose();
    }
    for (const mesh of [...Object.values(this.charms), this.bubbles]) release(mesh);
  }
}
