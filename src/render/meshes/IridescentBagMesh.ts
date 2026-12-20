import * as T from 'three';
import type { FingerContact } from '../../core/types';
import { isMobileDevice } from '../../platform/BrowserCompat';
import type { SculptBounds } from '../StudioStage';

const smooth = T.MathUtils.smoothstep;

interface Fold { x: number; z: number; nx: number; nz: number; energy: number }

function wrinkle(f: Fold, x: number, z: number) {
  const dx = x - f.x, dz = z - f.z;
  if (f.energy < .004 || dx * dx + dz * dz > 1.5) return 0;
  if (!f.nx && !f.nz) {
    const r = Math.hypot(dx, dz);
    return .035 * f.energy * Math.exp(-3 * r) * Math.sin(26 * r + .8);
  }
  const along = dx * f.nx + dz * f.nz, across = dz * f.nx - dx * f.nz;
  // Short paired ridges trail the finger. Air bunches up just ahead of it.
  const trail = Math.exp(-4.7 * (along + .26) ** 2 - 10 * across ** 2);
  const ridge = Math.cos(30 * across + 2 * Math.sin(5 * along));
  const air = Math.exp(-25 * (along - .18) ** 2 - 6 * across ** 2);
  return f.energy * (.048 * trail * ridge + .029 * air);
}

function film() {
  const uniforms = { uSealSweep: { value: 1 }, uSealGlow: { value: 0 } };
  const mat = new T.MeshPhysicalMaterial({
    transparent: true, opacity: .3, depthWrite: false, roughness: .05, clearcoat: 1,
    clearcoatRoughness: .043, ior: 1.48, iridescence: .63, iridescenceIOR: 1.34,
    specularIntensity: 1, envMapIntensity: 1.24,
  });
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'varying vec2 vFilm;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvFilm = uv;');
    shader.fragmentShader = `
      varying vec2 vFilm;
      uniform float uSealSweep, uSealGlow;
    ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
      float angleFilm = 1. - saturate(dot(normal, normalize(vViewPosition)));
      float fresnelFilm = pow(angleFilm, 2.12);
      float endBand = abs(vFilm.y * 2. - 1.);
      float seal = smoothstep(.827, .842, endBand);
      float ribs = pow(.5 + .5 * cos(vFilm.x * 490.), 4.) * seal;
      float line = 1. - smoothstep(.002, .009, min(abs(endBand - .857), abs(endBand - .968)));
      float border = smoothstep(.485, .498, abs(vFilm.x - .5));
      vec3 spectrum = .69 + .31 * cos(vec3(.0, 2.09, 4.19) + angleFilm * 12.
        + 3. * sin(7. * vFilm.x + 4. * vFilm.y));
      float edgeFilm = fresnelFilm + .33 * seal + .44 * ribs + line + .73 * border;
      vec3 gleam = max(vec3(0.), outgoingLight - totalDiffuse);
      // Paired highlight and refracted shadow keep the embossed ribs legible on ivory.
      float shadow = max(seal * (1. - ribs), border) * (1. - line);
      vec3 pearl = mix(spectrum * (.68 + edgeFilm), vec3(.17,.26,.48), shadow * .83);
      outgoingLight = min(gleam * 2.1, vec3(3.)) + pearl + vec3(.74,.9,1.) * line;
      diffuseColor.a *= clamp(.09 + 1.08 * edgeFilm + .69 * shadow + dot(gleam, vec3(.65)), .09, 2.65);
      if (uSealGlow > .005 && seal > .2) {
        float dist = abs(vFilm.x - uSealSweep);
        float bar = 1. - smoothstep(.004, .014, dist);
        float halo = exp(-dist * 33.);
        float sheen = step(vFilm.x, uSealSweep) * (.16 + .2 * ribs + .12 * line);
        float heat = uSealGlow * seal;
        outgoingLight += heat * (vec3(.15, 1.2, 1.85) * halo + vec3(2.2) * bar
          + mix(spectrum, vec3(.53, .92, 1.), .62) * sheen);
        diffuseColor.a = mix(diffuseColor.a, .96, heat * (.6 * bar + .4 * halo));
      }
      #include <opaque_fragment>
    `);
  };
  return { mat, uniforms };
}

function pouch(W: number, H: number) {
  const stride = W + 1, count = stride * (H + 1);
  const geometry = new T.BufferGeometry();
  const triangles: number[] = [], uv = new Float32Array(count * 4);
  // Share the entire perimeter so the two heat-sealed skins meet exactly.
  function index(x: number, z: number, bottom: boolean) {
    const id = z * stride + x;
    return bottom && x && z && x < W && z < H ? id + count : id;
  }
  for (const lower of [false, true]) {
    for (let z = 0; z <= H; z++) for (let x = 0; x <= W; x++) {
      const a = index(x, z, lower);
      uv.set([x / W, z / H], a * 2);
      if (x === W || z === H) continue;
      const b = index(x + 1, z, lower), c = index(x, z + 1, lower), d = index(x + 1, z + 1, lower);
      if (lower) triangles.push(a,b,c,b,d,c);
      else triangles.push(a,c,b,b,c,d);
    }
  }
  geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(count * 6), 3).setUsage(T.DynamicDrawUsage));
  geometry.setAttribute('normal', new T.BufferAttribute(new Float32Array(count * 6), 3).setUsage(T.DynamicDrawUsage));
  geometry.setAttribute('uv', new T.BufferAttribute(uv, 2));
  geometry.setIndex(triangles);
  return geometry;
}

export class IridescentBagMesh {
  private readonly w: number;
  private readonly h: number;
  private readonly stride: number;
  private readonly count: number;
  private readonly film = film();
  readonly mesh: T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>;
  private sealed = true;
  private readonly roof: Float32Array;
  private readonly envelope: Float32Array;
  private folds = new Map<number, Fold>();
  private lastTime = 0;
  private relaxing = true;

  get animating() {
    return this.relaxing || this.folds.size > 0 || (this.sealed && this.film.uniforms.uSealGlow.value > 0);
  }

  constructor(mobile = isMobileDevice()) {
    this.w = mobile ? 28 : 48;
    this.h = mobile ? 20 : 36;
    this.stride = this.w + 1;
    this.count = this.stride * (this.h + 1);
    this.roof = new Float32Array(this.count);
    this.envelope = new Float32Array(this.count);
    this.mesh = new T.Mesh(pouch(this.w, this.h), this.film.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  setSealSweep(progress: number, sealed: boolean) {
    const u = this.film.uniforms;
    u.uSealSweep.value = T.MathUtils.clamp(progress, 0, 1);
    u.uSealGlow.value = 1;
    this.sealed = sealed;
  }

  resetSealSweep() {
    this.sealed = true;
    this.film.uniforms.uSealSweep.value = 1;
    this.film.uniforms.uSealGlow.value = 0;
  }

  reset() {
    this.resetSealSweep();
    this.relaxing = true;
    this.lastTime = 0;
    this.folds.clear();
    this.envelope.fill(0);
  }

  update(sculpt: { pos: ArrayLike<number> }, b: SculptBounds, fingers: readonly FingerContact[],
    crinkleEnergy: number, timeSec: number, coating?: ArrayLike<number>, lip?: ArrayLike<number>,
    inclusions?: ArrayLike<number>) {
    const dt = Math.min(.1, Math.max(0, timeSec - this.lastTime));
    this.lastTime = timeSec;
    const glow = this.film.uniforms.uSealGlow;
    if (this.sealed && glow.value > 0) {
      glow.value *= Math.exp(-4.8 * dt);
      if (glow.value < .005) glow.value = 0;
    }
    const { w: W, h: H, stride, count } = this;
    const cx = (b.maxX + b.minX) / 2, cz = (b.maxZ + b.minZ) / 2;
    // Keep all four support nodes inside the fully open panel (columns 2..46,
    // rows 4..32), even at maximum stretch with the thickest coating or
    // a curled petal projecting tangentially over a ridge.
    const halfX = (b.maxX - b.minX) / 2, halfZ = (b.maxZ - b.minZ) / 2;
    const margin = inclusions ? .16 : .11;
    const rx = Math.max(halfX + .31, (halfX + margin) * W / (W - 4));
    const rz = Math.max((halfZ + .28) * 1.2, (halfZ + margin) * H / (H - 8));
    const top = this.roof;
    top.fill(0);
    // Conservatively splat each vertex onto its four surrounding film nodes.
    function cover(p: ArrayLike<number>) {
      for (let i = 0; i < p.length; i += 3) {
        const x = Math.floor((1 + (p[i] - cx) / rx) * W / 2);
        const z = Math.floor((1 + (p[i + 2] - cz) / rz) * H / 2);
        const k = z * stride + x, h = p[i + 1] + (lip ? .13 : .055);
        top[k] = Math.max(top[k], h);
        top[k + 1] = Math.max(top[k + 1], h);
        top[k + stride] = Math.max(top[k + stride], h);
        top[k + stride + 1] = Math.max(top[k + stride + 1], h);
      }
    }
    cover(sculpt.pos);
    if (coating) cover(coating);
    if (lip) cover(lip);
    if (inclusions) cover(inclusions);
    // Limit local slope in both directions to bridge hollows under taut film.
    for (const step of [1, -1, stride, -stride]) {
      const drop = Math.abs(step) === 1 ? .245 : .32;
      for (let i = step > 0 ? step : count + step - 1; i >= 0 && i < count; i += Math.sign(step)) {
        if (Math.abs(step) === 1 && i % stride === (step > 0 ? 0 : W)) continue;
        top[i] = Math.max(top[i], top[i - step] - drop);
      }
    }
    for (const [id, f] of this.folds) {
      f.energy *= Math.exp(-5.6 * dt);
      // Keep quiet contacts alive so a stationary finger cannot retrigger
      // the initial fold every time its energy decays through the threshold.
      if (f.energy < .005 && !fingers.some(active => active.id === id)) this.folds.delete(id);
    }
    for (const f of fingers) {
      const fold = this.folds.get(f.id) ?? { x: f.pos.x, z: f.pos.z, nx: 0, nz: 0, energy: .7 };
      const dx = f.pos.x - fold.x, dz = f.pos.z - fold.z, movement = Math.hypot(dx, dz);
      if (movement > .001) {
        fold.nx = dx / movement;
        fold.nz = dz / movement;
        fold.energy = Math.min(1, fold.energy + movement * (2.7 + 2 * f.pressure) + crinkleEnergy * dt * 1.7);
      }
      fold.x = f.pos.x;
      fold.z = f.pos.z;
      this.folds.set(f.id, fold);
    }

    const position = this.mesh.geometry.attributes.position, relax = Math.exp(-5 * dt);
    this.relaxing = false;
    for (let j = 0; j <= H; j++) for (let i = 0; i <= W; i++) {
      const k = j * stride + i, u = 2 * i / W - 1, v = 2 * j / H - 1;
      const edge = Math.abs(u), end = Math.abs(v);
      const corner = smooth(edge, .84, 1) * smooth(end, .88, 1);
      const notch = j === 2 ? .075 * smooth(edge, .93, 1) : 0;
      const x = cx + u * (rx - .062 * corner - notch), z = cz + v * (rz - .058 * corner);
      const seam = .175 + .009 * Math.sin(1.79 * i) + .012 * Math.cos(2.3 * j);
      const open = (1 - smooth(edge, .92, 1)) * (1 - smooth(end, .78, .848));
      let ripple = .008 * Math.sin(20 * x + 7 * z) * Math.sin(16 * z - 8 * x);
      for (const f of this.folds.values()) ripple += wrinkle(f, x, z);
      const target = Math.max(top[k], .28 + .46 * (b.maxY - .2) * (1 - u * u) * (1 - v * v));
      const roof = this.envelope[k] = Math.max(target, this.envelope[k] * relax);
      if (roof > target + .00001) this.relaxing = true;
      position.setXYZ(k, x, seam + open * (roof + .033 * Math.tanh(ripple / .033) - seam), z);
      position.setXYZ(k + count, x, seam + open * ((lip ? .002 : .014) - seam), z);
    }
    position.needsUpdate = true;
    const posArr = position.array as Float32Array;
    const normAttr = this.mesh.geometry.attributes.normal as T.BufferAttribute;
    const normArr = normAttr.array as Float32Array;
    for (let j = 0; j <= H; j++) {
      const upRow = Math.max(0, j - 1) * stride;
      const dnRow = Math.min(H, j + 1) * stride;
      const row = j * stride;
      for (let i = 0; i <= W; i++) {
        const k = row + i;
        const l = (row + Math.max(0, i - 1)) * 3;
        const r = (row + Math.min(W, i + 1)) * 3;
        const u = (upRow + i) * 3;
        const d = (dnRow + i) * 3;
        const tx = posArr[r] - posArr[l], ty = posArr[r + 1] - posArr[l + 1], tz = posArr[r + 2] - posArr[l + 2];
        const bx = posArr[d] - posArr[u], by = posArr[d + 1] - posArr[u + 1], bz = posArr[d + 2] - posArr[u + 2];
        const nx = by * tz - bz * ty;
        const ny = bz * tx - bx * tz;
        const nz = bx * ty - by * tx;
        const inv = 1 / Math.max(1e-6, Math.hypot(nx, ny, nz));
        const o = k * 3;
        normArr[o] = nx * inv;
        normArr[o + 1] = ny * inv;
        normArr[o + 2] = nz * inv;
        if (i && j && i < W && j < H) {
          const bo = (k + count) * 3;
          normArr[bo] = 0;
          normArr[bo + 1] = -1;
          normArr[bo + 2] = 0;
        }
      }
    }
    normAttr.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
