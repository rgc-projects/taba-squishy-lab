import * as T from 'three';
import { PLATE_DIRS, type ShellSystem } from '../../core/systems/ShellSystem';
import type { ShellStyleDef } from '../../core/types';
import { instances, release } from './ResinCharms';
import type { SculptedToyMeshData } from './SculptedToyFactory';

type Coatable = Pick<SculptedToyMeshData, 'restPositions' | 'indices' | 'vertexCount' | 'geometry'>;

// Split vertices only along plate boundaries. The seam distance and speckles
// stay in rest space, so neither crawls across the coating while kneading.
function buildPlates({ restPositions, indices, vertexCount }: Coatable, centerY: number) {
  const sites = PLATE_DIRS.map(d => new T.Vector3(d.x, d.y, d.z));
  type Wall = { cut: number[]; seam: number[] };
  const plates = sites.map(normal => ({
    faces: [] as number[], walls: new Map<number, Wall>(), x: 0, y: 0, z: 0, count: 0,
    normal, tangent: new T.Vector3(),
  }));
  const sources: number[] = [], rest: number[] = [], layer: number[] = [];
  const vertices = new Map<number, number>(), edges = new Map<number, number>();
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
    point.sub(center).normalize();
    let other = -2;
    for (let k = 0; k < sites.length; k++) {
      if (k !== id) other = Math.max(other, point.dot(sites[k]));
    }
    rest.push(point.dot(sites[id]) - other);
    layer.push(id, height, Number(wall));
    return index;
  }

  for (let i = 0; i < indices.length; i += 3) {
    dir.set(0, 0, 0);
    for (let j = 0; j < 3; j++) dir.add(point.fromArray(restPositions, 3 * indices[i + j]));
    dir.multiplyScalar(1 / 3).sub(center).normalize();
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

  // Anchor the vein to the actual triangle boundary, including coarse meshes.
  let capacity = indices.length;
  for (const [key, id] of edges) {
    const a = Math.floor(key / vertexCount), b = key % vertexCount;
    const neighbor = edges.get(b * vertexCount + a);
    if (neighbor === undefined || id === neighbor) continue;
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
  for (const name of ['position', 'normal']) {
    geometry.setAttribute(name, new T.BufferAttribute(new Float32Array(sources.length * 3), 3)
      .setUsage(T.DynamicDrawUsage));
  }
  const Index = sources.length > 65535 ? Uint32Array : Uint16Array;
  geometry.setIndex(new T.BufferAttribute(new Index(capacity), 1).setUsage(T.DynamicDrawUsage));
  return { geometry, sources, plates, heightMax };
}

const varyings = `
  varying vec4 vRest;
  varying vec4 vPlate;
`;

function coatingMaterial(uniforms: Record<string, T.IUniform>) {
  const mat = new T.MeshPhysicalMaterial({ ior: 1.51, envMapIntensity: 1.12 });
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = varyings + `
      attribute vec4 aRest;
      attribute vec3 aLayer;
      uniform float uStress[${PLATE_DIRS.length}];
      uniform float uSink[${PLATE_DIRS.length}];
      uniform float uPeel[${PLATE_DIRS.length}];
    ` + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vRest = aRest;
      int plateId = int(aLayer.x);
      vPlate = vec4(uStress[plateId], aLayer.z, uSink[plateId], uPeel[plateId]);
    `);
    shader.fragmentShader = varyings + `
      uniform vec3 uRimColor, uCrackColor, uCreviceColor, uFleckColor;
      uniform float uHasFlecks, uTranslucent;
      uniform float uCoatProgress, uCoatHeight, uFrostRim;
      uniform vec3 uImpactPoint;
      uniform float uImpactGlow, uCrackWidth;

      // Worley F2 - F1 vanishes at the boundary of two irregular cells.
      float shellVein(vec2 p) {
        vec2 cell = floor(p), f = fract(p);
        vec2 nearest = vec2(8.);
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
          vec2 offset = vec2(float(i), float(j));
          vec3 h = fract((cell + offset).xyx * vec3(.1031, .11369, .13787));
          h += dot(h, h.yzx + 19.19);
          vec2 d = offset + .14 + .72 * fract((h.xx + h.yz) * h.zy) - f;
          float r = dot(d, d);
          nearest = vec2(min(nearest.x, r), min(nearest.y, max(nearest.x, r)));
        }
        return sqrt(nearest.y) - sqrt(nearest.x);
      }

      float shellWeb(vec3 p, float stress, float aa) {
        vec3 delta = p - uImpactPoint;
        float reach = 1. - smoothstep(.07, .38 + .28 * stress, length(delta));
        if (reach * stress < .001) return 0.;
        // Oblique rest-space projection keeps the cap and sides continuous.
        vec2 uv = p.xz + p.y * vec2(.45, -.57);
        vec2 ray = delta.xz + delta.y * vec2(.45, -.57);
        float fine = shellVein(uv * 15.3);
        float cells = shellVein(uv * 5.7 + .16 * fine);
        float angle = atan(ray.y, ray.x + .00001) * 4. + 1.4 * cells + .57 * fine;
        float spoke = abs(sin(angle)) * length(ray) * .25;
        float edge = min(spoke, min(cells * .11, fine * .06 + .024 * cells));
        float w = .0027 * uCrackWidth;
        float line = 1. - smoothstep(w * .28, w + aa, edge);
        return line * reach * stress * (.48 + .52 * uImpactGlow);
      }
      float shellFlecks(vec3 p) {
        vec3 cell = fract(floor(p) * vec3(.1031, .11369, .13787));
        cell += dot(cell, cell.yzx + 19.19);
        vec3 seed = fract((cell.xxy + cell.yzz) * cell.zyx);
        vec3 q = fract(p) - .25 - seed * .5;
        float grain = length(q * vec3(1., 1.4, .82));
        // The crystal's gold flecks taper into little six-pointed stars.
        if (uTranslucent > .5) {
          vec3 rays = abs(q);
          float longest = max(max(rays.x, rays.y), rays.z);
          grain = 1.32 * (rays.x + rays.y + rays.z) - .83 * longest;
        }
        float aa = min(.08, fwidth(grain) * .65);
        return 1. - smoothstep(.105 - aa, .14 + aa, grain);
      }
    ` + shader.fragmentShader
      .replace('#include <normal_fragment_begin>', `
        #include <normal_fragment_begin>
        vec3 cutNormal = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
        if (vPlate.y > .5) normal = nonPerturbedNormal = cutNormal;
      `)
      .replace('#include <opaque_fragment>', `
        float rim = pow(1. - saturate(abs(dot(normal, normalize(vViewPosition)))), 2.4);
        outgoingLight += uRimColor * rim * mix(.46, 1.65, uTranslucent);
        if (uHasFlecks > .5) {
          float fleck = shellFlecks(vRest.xyz * 9.5);
          outgoingLight = mix(outgoingLight, uFleckColor * (1. + uTranslucent), fleck * .92);
        }
        float stress = vPlate.x;
        float pixel = max(.0002, fwidth(vRest.w));
        float width = .006 * uCrackWidth + pixel * .62;
        float line = 1. - smoothstep(width * .4, width + pixel * .64, abs(vRest.w));
        float web = shellWeb(vRest.xyz, stress, min(.008, .58 * length(fwidth(vRest.xyz))));
        float seam = max(line * smoothstep(.55, 1., stress), web);
        // Keep matte icing creases darker than the surrounding lit surface.
        vec3 fracture = uCrackColor * (roughness > .5 ? .72 : 1.65 + 1.1 * uTranslucent);
        float edge = stress * (1. - smoothstep(width, width * 2.3 + pixel, abs(vRest.w)));
        float shadow = max(.4 * web, edge * stress * mix(.32 + .36 * uTranslucent, 1., vPlate.z));
        outgoingLight = mix(outgoingLight, uCreviceColor, shadow);
        outgoingLight = mix(outgoingLight, mix(fracture, uCreviceColor, vPlate.z * vPlate.z), seam);
        vec3 cut = mix(diffuse * .48 + uRimColor * .33, uCreviceColor, vPlate.z);
        outgoingLight = mix(outgoingLight, cut, vPlate.y * .9);
        outgoingLight += uRimColor * (web * .28 * uImpactGlow + vPlate.w * (.7 * rim + .35 * vPlate.y));
        diffuseColor.a = mix(diffuseColor.a, 1., max(max(seam, shadow), max(rim, vPlate.y * .85)));
        if (uCoatProgress < .999) {
          float drip = .055 * sin(vRest.x * 11. + vRest.z * 3.) + .042 * cos(vRest.z * 9.5 - vRest.x * 4.);
          float frontier = mix(uCoatHeight + .18, -.16, uCoatProgress) + drip;
          if (vRest.y < frontier) discard;
          float rimBand = exp(-max(0., vRest.y - frontier) * 28.);
          vec3 coatGlow = mix(uRimColor * 1.45 + vec3(.35), vec3(.66, .92, 1.15), uFrostRim);
          outgoingLight += coatGlow * rimBand * (1. - uCoatProgress * .45);
        }
        #include <opaque_fragment>
      `);
  };
  return mat;
}

export function createShellShardGeometry() {
  const outline = [[.68, .07], [.32, -.39], [-.28, -.51], [-.63, -.12], [-.46, .31], [.13, .48]];
  const xyz = [0, .16, 0, 0, -.065, 0], indices: number[] = [];
  // Inset top and underside around two sharp bevels, bowed like the original cap.
  for (const [scale, height] of [[.9, .16], [1, .11], [1, -.025], [.92, -.065]]) {
    for (const [x, z] of outline) {
      const bow = (.21 * x * x + .11 * z * z) * scale * scale;
      xyz.push(x * scale, height - bow, z * scale);
    }
  }
  for (let i = 0; i < 6; i++) {
    const a = 2 + i, b = 2 + (i + 1) % 6;
    indices.push(0, a, b, 1, b + 18, a + 18);
    for (let row = 0; row < 18; row += 6) {
      const u = a + row, v = b + row;
      indices.push(u, u + 6, v, v, u + 6, v + 6);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3));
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
    uTranslucent: { value: 0 },
    uCoatProgress: { value: 1 }, uCoatHeight: { value: 1.5 }, uFrostRim: { value: 0 },
    uSink: { value: new Float32Array(PLATE_DIRS.length) },
    uStress: { value: new Float32Array(PLATE_DIRS.length) },
    uPeel: { value: new Float32Array(PLATE_DIRS.length) },
    uImpactPoint: { value: new T.Vector3() }, uImpactGlow: { value: 0 }, uCrackWidth: { value: 1 },
  };
  private readonly surface: ReturnType<typeof buildPlates>;
  private readonly shell: T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>;
  private readonly shards: ReturnType<typeof instances>;
  private readonly tmp = new T.Object3D();
  private mask = -1;
  private buckledMask = -1;
  private peelingMask = -1;
  private style?: ShellStyleDef;
  private coatTime = 1;

  constructor(private data: Coatable, private system: ShellSystem, centerY: number, style: ShellStyleDef) {
    this.surface = buildPlates(data, centerY);
    for (const p of system.plates) {
      const pivot = this.surface.plates[p.id];
      pivot.tangent.set(p.tiltX, 0, p.tiltZ).projectOnPlane(pivot.normal).normalize();
    }
    this.uniforms.uCoatHeight.value = this.surface.heightMax;
    this.shell = new T.Mesh(this.surface.geometry, coatingMaterial(this.uniforms));
    this.shell.renderOrder = 3;
    this.shell.frustumCulled = false;
    const chunk = createShellShardGeometry();
    this.shards = instances(chunk, new T.MeshPhysicalMaterial({
      flatShading: true, envMapIntensity: 1.32, ior: 1.51,
    }), system.shards.length);
    this.shards.renderOrder = 4;
    this.group.add(this.shell, this.shards);
    this.setStyle(style);
  }

  setStyle(style: ShellStyleDef) {
    if (this.style === style) return;
    this.style = style;
    const u = this.uniforms;
    u.uTranslucent.value = Number(style.translucent);
    u.uRimColor.value.set(style.rimColor);
    u.uCrackColor.value.set(style.crackColor);
    u.uCreviceColor.value.set(style.creviceColor);
    u.uHasFlecks.value = Number(!!style.fleckColor);
    u.uFleckColor.value.set(style.fleckColor ?? style.color);
    for (const mat of [this.shell.material, this.shards.material]) {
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
    u.uImpactPoint.value.copy(this.system.lastImpactPos);
    u.uImpactGlow.value = this.system.impactStrength;
    u.uCrackWidth.value = this.system.tuning.crackWidth;
    let mask = 0, buckled = 0, peeling = 0;
    for (const p of this.system.plates) {
      if (p.peel >= 1) mask |= 1 << p.id;
      else if (p.peel > 0) peeling |= 1 << p.id;
      if (p.stage === 'buckled') buckled |= 1 << p.id;
      u.uStress.value[p.id] = p.cracked ? 1 : Math.min(.5, .5 * p.stress / this.system.tuning.crackThreshold);
      u.uSink.value[p.id] = p.sink;
      u.uPeel.value[p.id] = p.peel;
    }
    if (mask === this.mask && buckled === this.buckledMask && peeling === this.peelingMask) return;
    this.peelingMask = peeling;
    this.buckledMask = buckled;
    this.mask = mask;
    const { plates, geometry } = this.surface;
    const index = geometry.index!;
    let count = 0;
    for (let id = 0; id < plates.length; id++) {
      if (mask & (1 << id)) continue;
      const { faces, walls } = plates[id];
      index.array.set(faces, count);
      count += faces.length;
      for (const [neighbor, wall] of walls) {
        const exposed = (mask & (1 << neighbor)) || (peeling & ((1 << id) | (1 << neighbor)));
        if (!exposed && !(buckled & (1 << neighbor))) continue;
        if (!exposed && (buckled & (1 << id)) && id > neighbor) continue;
        const edge = exposed ? wall.cut : wall.seam;
        index.array.set(edge, count);
        count += edge.length;
      }
    }
    geometry.setDrawRange(0, count);
    index.needsUpdate = true;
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

  update(sculpt: { pos: ArrayLike<number> }, dt = 0) {
    if (this.coatTime < 1) {
      this.coatTime = Math.min(1, this.coatTime + dt / .72);
      this.uniforms.uCoatProgress.value = 1 - (1 - this.coatTime) ** 3;
    }
    this.group.visible = this.system.enabled;
    if (!this.group.visible) return;
    this.updatePlates();
    const { geometry, sources } = this.surface;
    if (geometry.drawRange.count) {
      const { position, normal, aLayer, aRest } = geometry.attributes;
      const normals = this.data.geometry.attributes.normal.array, p = sculpt.pos;
      for (let i = 0; i < sources.length; i++) {
        const k = 3 * sources[i];
        const id = aLayer.getX(i), plate = this.system.plates[id];
        if (plate.peel >= 1) {
          position.setXYZ(i, p[k], p[k+1], p[k+2]);
          continue;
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
          // Rotate the free lip further than the hinge. Keep lateral travel
          // inside the film's .11 support margin even on stretched molds.
          const lever = T.MathUtils.clamp(along, -.18, .24);
          const angle = plate.peel * (.48 + 1.45 * lever);
          const lift = .085 * plate.peel + lever * Math.sin(angle);
          const curl = lever * (Math.cos(angle) - 1);
          const dx = normals[k] * offset + n.x * lift + t.x * curl;
          const dz = normals[k+2] * offset + n.z * lift + t.z * curl;
          position.setXYZ(i, p[k] + T.MathUtils.clamp(dx, -.105, .105),
            Math.max(.025, p[k+1] + normals[k+1] * offset + n.y * lift + t.y * curl),
            p[k+2] + T.MathUtils.clamp(dz, -.105, .105));
          normal.setXYZ(i, normals[k] - t.x * angle, normals[k+1] - t.y * angle, normals[k+2] - t.z * angle);
          continue;
        }
        position.setXYZ(i, p[k] + normals[k] * offset, Math.max(.025, p[k+1] + normals[k+1] * offset),
          p[k+2] + normals[k+2] * offset);
        normal.setXYZ(i, normals[k], normals[k+1], normals[k+2]);
      }
      position.needsUpdate = normal.needsUpdate = true;
    }

    const pieces = this.shards, tmp = this.tmp;
    pieces.count = 0;
    for (const s of this.system.shards) {
      if (!s.active) continue;
      tmp.position.set(s.x, s.y, s.z);
      tmp.rotation.set(s.rx, s.ry, s.rz);
      tmp.scale.setScalar(1.35 * s.scale * Math.min(1, (s.maxLife - s.life) / .85));
      tmp.updateMatrix();
      pieces.setMatrixAt(pieces.count++, tmp.matrix);
    }
    if (pieces.count) pieces.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.group.removeFromParent();
    this.shell.geometry.dispose();
    this.shell.material.dispose();
    release(this.shards);
  }
}
