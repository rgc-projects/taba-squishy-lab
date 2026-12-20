import * as T from 'three';
import { MAX_IMPACTS, PLATE_DIRS, type ShellSystem } from '../../core/systems/ShellSystem';
import type { ShellShardState, ShellStyleDef } from '../../core/types';
import { instances, release, upload } from './ResinCharms';
import { coatingMaterial, shardMaterial } from './ShellShader';
import type { SculptedToyMeshData } from './SculptedToyFactory';

type Coatable = Pick<SculptedToyMeshData, 'restPositions' | 'indices' | 'vertexCount' | 'geometry'>;

// Low-frequency warp of the Voronoi field, shared by faces and vein distances.
function warp(p: T.Vector3) {
  const { x, y, z } = p;
  p.x += .022 * Math.sin(16 * z + 7 * x - 11 * y) + .009 * Math.cos(31 * y + 37 * z);
  p.y += .019 * Math.sin(13 * x - 17 * z + 4 * y);
  p.z += .024 * Math.cos(14 * x + 9 * y + 6 * z) - .008 * Math.sin(34 * x - 29 * y);
  return p.normalize();
}

// Split vertices only along plate boundaries. The seam distance and speckles
// stay in rest space, so neither crawls across the coating while kneading.
function buildPlates({ restPositions, indices, vertexCount }: Coatable, centerY: number) {
  const sites = PLATE_DIRS.map(d => new T.Vector3(d.x, d.y, d.z));
  type Wall = { cut: number[]; seam: number[] };
  const plates = sites.map(normal => ({
    faces: [] as number[], walls: new Map<number, Wall>(), x: 0, y: 0, z: 0, count: 0,
    normal, tangent: new T.Vector3(),
  }));
  const sources: number[] = [], rest: number[] = [], layer: number[] = [], faults: number[] = [];
  const vertices = new Map<number, number>(), edges = new Map<number, number>();
  const lips: { a: number; b: number; idA: number; idB: number; weight: number }[] = [];
  const point = new T.Vector3(), center = new T.Vector3(0, centerY, 0), dir = new T.Vector3();
  let heightMax = 0;

  function vertex(source: number, id: number, wall = false, height = 1) {
    const key = (id * 3 + (wall ? 1 + height : 0)) * vertexCount + source;
    const existing = vertices.get(key);
    if (existing !== undefined) return existing;
    const index = sources.length;
    vertices.set(key, index);
    sources.push(source);
    point.fromArray(restPositions, 3 * source);
    rest.push(point.x, point.y, point.z);
    if (!wall) {
      heightMax = Math.max(heightMax, point.y);
      plates[id].x += point.x;
      plates[id].y += point.y;
      plates[id].z += point.z;
      plates[id].count++;
    }
    warp(point.sub(center));
    let other = -2, neighbor = 0;
    for (let k = 0; k < sites.length; k++) {
      const dot = point.dot(sites[k]);
      if (k !== id && dot > other) { other = dot; neighbor = k; }
    }
    const signed = point.dot(sites[id]) - other;
    faults.push(signed, neighbor);
    rest.push(Math.abs(signed));
    layer.push(id, height, Number(wall));
    return index;
  }

  for (let i = 0; i < indices.length; i += 3) {
    dir.set(0, 0, 0);
    for (let j = 0; j < 3; j++) dir.add(point.fromArray(restPositions, 3 * indices[i + j]));
    warp(dir.multiplyScalar(1 / 3).sub(center));
    let best = -2, id = 0;
    for (let k = 0; k < sites.length; k++) {
      const dot = dir.dot(sites[k]);
      if (dot > best) { best = dot; id = k; }
    }
    for (let j = 0; j < 3; j++) {
      const a = indices[i + j], b = indices[i + (j + 1) % 3];
      plates[id].faces.push(vertex(a, id));
      edges.set(a * vertexCount + b, id);
    }
  }

  for (const plate of plates) {
    plate.x /= plate.count || 1;
    plate.y /= plate.count || 1;
    plate.z /= plate.count || 1;
  }

  // Keep the actual lip distance separate from the continuous signed fault.
  // Interpolating three zero boundary values would paint a solid triangle.
  let capacity = indices.length;
  for (const [key, id] of edges) {
    const a = Math.floor(key / vertexCount), b = key % vertexCount;
    const neighbor = edges.get(b * vertexCount + a);
    if (neighbor === undefined || id === neighbor) continue;
    // Each ordinary seam point has two outgoing half-edges. Relax those teeth
    // toward their chord only when exposed; leave three-way junctions pinned.
    const lip = lips[a];
    if (!lip) lips[a] = { a: 3 * b, b: -1, idA: id, idB: neighbor, weight: .265 + .06 * Math.sin(73 * a) };
    else if (lip.b === -1) lip.b = 3 * b;
    else lip.weight = 0;
    rest[4 * vertex(a, id) + 3] = rest[4 * vertex(b, id) + 3] = 0;
    const walls = plates[id].walls;
    const wall = walls.get(neighbor) ?? { cut: [], seam: [] };
    const topA = vertex(a, id, true), topB = vertex(b, id, true);
    const baseA = vertex(a, id, true, 0), baseB = vertex(b, id, true, 0);
    wall.cut.push(topB, topA, baseA, topB, baseA, baseB);
    // Connect the two moving lips directly, avoiding overlapping translucent walls.
    const otherA = vertex(a, neighbor, true), otherB = vertex(b, neighbor, true);
    wall.seam.push(topB, topA, otherA, topB, otherA, otherB);
    walls.set(neighbor, wall);
    capacity += 6;
  }

  const geometry = new T.BufferGeometry();
  geometry.setAttribute('aRest', new T.Float32BufferAttribute(rest, 4));
  geometry.setAttribute('aLayer', new T.Float32BufferAttribute(layer, 3));
  geometry.setAttribute('aFault', new T.Float32BufferAttribute(faults, 2));
  for (const name of ['position', 'normal']) {
    geometry.setAttribute(name, new T.BufferAttribute(new Float32Array(sources.length * 3), 3)
      .setUsage(T.DynamicDrawUsage));
  }
  const Index = sources.length > 65535 ? Uint32Array : Uint16Array;
  geometry.setIndex(new T.BufferAttribute(new Index(capacity), 1).setUsage(T.DynamicDrawUsage));
  return { geometry, sources, plates, heightMax, lips };
}

export function createShellShardGeometry(crumb = false) {
  const outline = crumb ? [[.64, .18], [.24, -.45], [-.55, -.24], [-.3, .51]]
    : [[.68, .07], [.32, -.39], [-.28, -.51], [-.63, -.12], [-.46, .31], [.13, .48]];
  const n = outline.length, fracture = [0, .32];
  const xyz = [0, .16, 0, 0, -.065, 0], indices: number[] = [];
  // Inset top and underside around two sharp bevels, bowed like the original cap.
  for (const [scale, height] of [[.9, .16], [1, .11], [1, -.025], [.92, -.065]]) {
    for (const [x, z] of outline) {
      const bow = (.21 * x * x + .11 * z * z) * scale * scale;
      xyz.push(x * scale, height - bow, z * scale);
      fracture.push(height === .16 ? 0 : height === -.065 ? .42 : 1);
    }
  }
  for (let i = 0; i < n; i++) {
    const a = 2 + i, b = 2 + (i + 1) % n;
    indices.push(0, a, b, 1, b + 3 * n, a + 3 * n);
    for (let row = 0; row < 3 * n; row += n) {
      const u = a + row, v = b + row;
      indices.push(u, u + n, v, v, u + n, v + n);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3));
  geo.setAttribute('aBreak', new T.Float32BufferAttribute(fracture, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export class CrispyGlazeLayer {
  readonly group = new T.Group();
  readonly uniforms = {
    uRimColor: { value: new T.Color() }, uCrackColor: { value: new T.Color() },
    uCreviceColor: { value: new T.Color() },
    uFleckColor: { value: new T.Color() }, uHasFlecks: { value: 0 },
    uTranslucent: { value: 0 }, uLowQuality: { value: 0 },
    uCenterY: { value: 0 },
    uCoatProgress: { value: 1 }, uCoatHeight: { value: 1.5 }, uFrostRim: { value: 0 },
    uSink: { value: new Float32Array(PLATE_DIRS.length) },
    uStress: { value: new Float32Array(PLATE_DIRS.length) },
    uPeel: { value: new Float32Array(PLATE_DIRS.length) },
    // Packed (stress, sink, peel) into a single vec3[] uniform so 56 plates use only 56 vertex uniform slots.
    uPlateState: { value: Array.from({ length: PLATE_DIRS.length }, () => new T.Vector3()) },
    uImpacts: { value: Array.from({ length: MAX_IMPACTS }, () => new T.Vector4(0, 0, 0, 0)) },
    uImpactPoint: { value: new T.Vector3() }, uImpactGlow: { value: 0 }, uCrackWidth: { value: 1 },
  };
  private readonly surface: ReturnType<typeof buildPlates>;
  private readonly shell: T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>;
  private readonly shards: ReturnType<typeof instances>;
  private readonly crumbs: ReturnType<typeof instances>;
  private readonly tint = new T.Color();
  private readonly tmp = new T.Object3D();
  private readonly plateState = new Uint8Array(PLATE_DIRS.length);
  private stateReady = false;
  private style?: ShellStyleDef;
  private coatTime = 1;
  private sinkDepth = -1;

  constructor(private data: Coatable, private system: ShellSystem, centerY: number, style: ShellStyleDef) {
    this.surface = buildPlates(data, centerY);
    this.uniforms.uCenterY.value = centerY;
    for (const p of system.plates) {
      const pivot = this.surface.plates[p.id];
      pivot.tangent.set(p.tiltX, 0, p.tiltZ).projectOnPlane(pivot.normal).normalize();
    }
    this.uniforms.uCoatHeight.value = this.surface.heightMax;
    this.shell = new T.Mesh(this.surface.geometry, coatingMaterial(this.uniforms));
    this.shell.renderOrder = 3;
    this.shell.frustumCulled = false;
    this.shards = instances(createShellShardGeometry(), shardMaterial(this.uniforms), system.shards.length);
    this.crumbs = instances(createShellShardGeometry(true), shardMaterial(this.uniforms), system.crumbs.length);
    for (const batch of [this.shards, this.crumbs]) {
      batch.renderOrder = 4;
      batch.castShadow = batch.receiveShadow = true;
      batch.setColorAt(0, this.tint);
      batch.instanceColor!.setUsage(T.DynamicDrawUsage);
    }
    this.group.add(this.shell, this.shards, this.crumbs);
    this.setStyle(style);
  }

  setQuality(highQuality: boolean) {
    this.uniforms.uLowQuality.value = highQuality ? 0 : 1;
  }

  setStyle(style: ShellStyleDef) {
    if (this.style === style) return;
    this.style = style;
    this.sinkDepth = -1;
    const u = this.uniforms;
    u.uTranslucent.value = Number(style.translucent);
    u.uRimColor.value.set(style.rimColor);
    u.uCrackColor.value.set(style.crackColor);
    u.uCreviceColor.value.set(style.creviceColor);
    u.uHasFlecks.value = Number(!!style.fleckColor);
    u.uFleckColor.value.set(style.fleckColor ?? style.color);
    for (const mat of [this.shell.material, this.shards.material, this.crumbs.material]) {
      mat.color.set(style.color);
      mat.transparent = style.translucent;
      mat.opacity = style.translucent ? style.opacity : 1;
      mat.depthWrite = !style.translucent;
      mat.side = style.translucent ? T.FrontSide : T.DoubleSide;
      mat.roughness = style.roughness;
      mat.clearcoat = style.clearcoat;
      mat.clearcoatRoughness = .025 + .4 * style.roughness;
      mat.iridescence = style.iridescence;
      mat.needsUpdate = true;
    }
  }

  private updatePlates() {
    const u = this.uniforms;
    for (let i = 0; i < MAX_IMPACTS; i++) {
      const hit = this.system.impacts[i], slot = u.uImpacts.value[i];
      if (hit) slot.set(hit.x, hit.y, hit.z, hit.strength);
      else slot.set(0, 0, 0, 0);
    }
    u.uImpactPoint.value.copy(this.system.lastImpactPos);
    u.uImpactGlow.value = this.system.impactStrength;
    u.uCrackWidth.value = this.system.tuning.crackWidth;
    let moved = this.sinkDepth !== this.system.tuning.sinkDepth;
    this.sinkDepth = this.system.tuning.sinkDepth;
    let topologyChanged = !this.stateReady;
    for (const p of this.system.plates) {
      const next = (p.peel >= 1 ? 1 : p.peel > 0 ? 2 : 0) | (p.stage === 'buckled' ? 4 : 0);
      if (this.plateState[p.id] !== next) {
        this.plateState[p.id] = next;
        topologyChanged = true;
      }
      const stress = p.cracked ? 1 : Math.min(.68, .68 * p.stress / this.system.tuning.crackThreshold);
      u.uStress.value[p.id] = stress;
      moved ||= u.uSink.value[p.id] !== Math.fround(p.sink) || u.uPeel.value[p.id] !== Math.fround(p.peel);
      u.uSink.value[p.id] = p.sink;
      u.uPeel.value[p.id] = p.peel;
      u.uPlateState.value[p.id].set(stress, p.sink, p.peel);
    }
    if (!topologyChanged) return moved;
    this.stateReady = true;
    const { plates, geometry } = this.surface;
    const index = geometry.index!;
    let count = 0;
    for (let id = 0; id < plates.length; id++) {
      const cur = this.plateState[id];
      if (cur & 1) continue;
      const { faces, walls } = plates[id];
      index.array.set(faces, count);
      count += faces.length;
      for (const [neighbor, wall] of walls) {
        const nbr = this.plateState[neighbor];
        const exposed = Boolean((nbr & 1) || ((cur | nbr) & 2));
        if (!exposed && !(nbr & 4)) continue;
        if (!exposed && (cur & 4) && id > neighbor) continue;
        const edge = exposed ? wall.cut : wall.seam;
        index.array.set(edge, count);
        count += edge.length;
      }
    }
    geometry.setDrawRange(0, count);
    index.needsUpdate = true;
    return true;
  }

  // The film and the GPU must see exactly the same extruded, tilted vertices.
  get coatingPositions() {
    const g = this.surface.geometry;
    return this.group.visible && g.drawRange.count ? g.attributes.position.array : undefined;
  }

  startCoatAnimation(freezeSpray: boolean) {
    this.coatTime = 0;
    this.uniforms.uCoatProgress.value = 0;
    this.uniforms.uFrostRim.value = Number(freezeSpray);
  }

  update(sculpt: { pos: ArrayLike<number> }, dt = 0, surfaceChanged = true) {
    const coating = this.coatTime < 1;
    if (coating) {
      this.coatTime = Math.min(1, this.coatTime + dt / .72);
      this.uniforms.uCoatProgress.value = 1 - (1 - this.coatTime) ** 3;
    }
    const visible = this.group.visible;
    this.group.visible = this.system.enabled;
    if (!this.group.visible) return visible;
    const moved = this.updatePlates() || surfaceChanged || !visible;
    const { geometry, sources, lips } = this.surface;
    if (moved && geometry.drawRange.count) {
      const { position, normal, aLayer, aRest } = geometry.attributes;
      const normals = this.data.geometry.attributes.normal.array, p = sculpt.pos;
      for (let i = 0; i < sources.length; i++) {
        const k = 3 * sources[i];
        const id = aLayer.getX(i), plate = this.system.plates[id];
        if (plate.peel >= 1) {
          position.setXYZ(i, p[k], p[k+1], p[k+2]);
          continue;
        }
        let x = p[k], y = p[k+1], z = p[k+2];
        const lip = lips[sources[i]];
        if (lip && lip.b >= 0 && ((this.plateState[lip.idA] | this.plateState[lip.idB]) & 3)) {
          const { a, b, weight } = lip;
          x += (p[a] + p[b] - 2 * x) * weight;
          y += (p[a+1] + p[b+1] - 2 * y) * weight;
          z += (p[a+2] + p[b+2] - 2 * z) * weight;
        }
        let offset = this.style!.thickness * aLayer.getY(i);
        if (plate.buckled && aLayer.getY(i)) {
          const pivot = this.surface.plates[id];
          const dx = aRest.getX(i) - pivot.x, dz = aRest.getZ(i) - pivot.z;
          const tilt = T.MathUtils.clamp((dx * plate.tiltX + dz * plate.tiltZ) * .032, -.018, .018);
          offset += (tilt - this.system.tuning.sinkDepth) * plate.sink * (1 - plate.peel);
        }
        if (plate.peel > 0) {
          const pivot = this.surface.plates[id], n = pivot.normal, t = pivot.tangent;
          const along = (aRest.getX(i) - pivot.x) * t.x + (aRest.getY(i) - pivot.y) * t.y
            + (aRest.getZ(i) - pivot.z) * t.z;
          // Take up the slack first, then roll the free edge away from the hinge.
          const unstick = T.MathUtils.smoothstep(plate.peel, 0, .3);
          const flip = T.MathUtils.smootherstep(plate.peel, .3, 1);
          const lever = T.MathUtils.clamp(along, -.18, .24);
          const angle = .055 * unstick + flip * (.67 + 1.87 * lever);
          const sin = Math.sin(angle), cos = Math.cos(angle);
          const lift = .018 * unstick + .078 * flip + lever * sin;
          const curl = lever * (cos - 1) - offset * sin;
          offset *= cos;
          // Chord points are convex combinations of live vertices, so this
          // clamp always leaves room within the film's .11 horizontal margin.
          const dx = normals[k] * offset + n.x * lift + t.x * curl;
          const dz = normals[k+2] * offset + n.z * lift + t.z * curl;
          position.setXYZ(i, x + T.MathUtils.clamp(dx, -.105, .105),
            Math.max(.025, y + normals[k+1] * offset + n.y * lift + t.y * curl),
            z + T.MathUtils.clamp(dz, -.105, .105));
          const tilt = sin / cos;
          normal.setXYZ(i, normals[k] - t.x * tilt, normals[k+1] - t.y * tilt, normals[k+2] - t.z * tilt);
          continue;
        }
        position.setXYZ(i, x + normals[k] * offset, Math.max(.025, y + normals[k+1] * offset), z + normals[k+2] * offset);
        normal.setXYZ(i, normals[k], normals[k+1], normals[k+2]);
      }
      position.needsUpdate = normal.needsUpdate = true;
    }

    this.drawDebris(this.shards, this.system.shards);
    this.drawDebris(this.crumbs, this.system.crumbs);
    return moved || coating;
  }

  private drawDebris(pieces: typeof this.shards, pool: ShellShardState[]) {
    const { tmp, tint } = this;
    pieces.count = 0;
    for (const s of pool) {
      if (!s.active) continue;
      const size = 1.35 * s.scale * T.MathUtils.smoothstep(s.maxLife - s.life, 0, .7);
      const resting = s.bounced && !s.vy;
      tmp.position.set(s.x, resting ? .003 + size * .16 : s.y, s.z);
      tmp.rotation.set(s.rx, s.ry, s.rz);
      tmp.scale.set(size * s.sx, size, size * s.sz);
      tmp.updateMatrix();
      const tone = .89 + .23 * s.tint + (s.crumb ? .14 : 0);
      tint.setRGB(tone, .96 * tone + .04, .88 * tone + .09);
      pieces.setColorAt(pieces.count, tint);
      pieces.setMatrixAt(pieces.count++, tmp.matrix);
    }
    if (pieces.count) upload(pieces);
  }

  dispose() {
    this.group.removeFromParent();
    this.shell.geometry.dispose();
    this.shell.material.dispose();
    release(this.shards);
    release(this.crumbs);
  }
}
