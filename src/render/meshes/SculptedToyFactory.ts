import * as T from 'three';
import type { ToyDefinition, ToyMaterialPreset } from '../../core/types';
import { bunny, macaronMesh, Sample, toast } from './SculptedMoldProfiles';

export interface SculptedToyMeshData {
  geometry: T.BufferGeometry;
  restPositions: Float32Array;
  indices: Uint16Array | Uint32Array;
  vertexCount: number;
  baseColors: Float32Array;
  recolor(preset: ToyMaterialPreset): void;
}

const { sin, cos, abs, sqrt, pow, exp, atan2, hypot } = Math;
const smooth = T.MathUtils.smoothstep;
const floor = .025000001;
const dome = (q: number) => pow(Math.max(0, 1 - q), .65);
const softMax = (a: number, b: number, k: number) =>
  Math.max(a, b) + Math.max(0, k - abs(a - b)) ** 2 / (4 * k);

// Solve the radial intersection with a union of soft ellipses. Opposite
// hemispheres use identical outlines, including the valleys between toes.
function radius(field: (r: number) => number) {
  let lo = 0, hi = 1.8;
  for (let i = 0; i < 16; i++) {
    const r = (lo + hi) / 2;
    if (field(r) > 0) lo = r;
    else hi = r;
  }
  return (lo + hi) / 2;
}

function paw(s: Sample, x: number, y: number, z: number) {
  const a = atan2(z, abs(x)), dx = cos(a), dz = sin(a);
  const edge = radius(r => {
    const u = dx * r, v = dz * r;
    const pad = 1 - (u / .84) ** 2 - ((v - .19) / .82) ** 2;
    const inner = 1 - ((u - .24) / .276) ** 2 - ((v + .62) / .406) ** 2;
    const outer = 1 - ((u - .71) / .298) ** 2 - ((v + .33) / .394) ** 2;
    return softMax(pad, softMax(inner, outer, .1), .26);
  });
  s.x = x * edge;
  s.z = z * edge;
  const u = abs(s.x), v = s.z;
  const bean = Math.min(((u - .235) / .19) ** 2 + ((v + .59) / .276) ** 2,
    ((u - .688 + .22 * (v + .303)) / .187) ** 2 + ((v + .303) / .249) ** 2);
  const heart = (u / .524) ** 2 + ((v - .319 + .16 * sin(Math.min(1, u / .52) * Math.PI)
    - .091 * exp(-90 * u * u)) / .371) ** 2;
  const q = Math.min(heart, bean);
  const top = smooth(y, 0, .33);
  const pad = dome(q) * top;
  const cushion = y < 0 ? -(1 - (1 + y) ** 4) : 1 - (1 - y) ** 2;
  s.y = .337 * (1 + cushion) + .337 * pad;
  s.accent = (1 - smooth(q, .89, 1.14)) * top;
  s.value = 1 - .095 * exp(-65 * (q - 1.08) ** 2) * top;
  s.milk = .16 * pad ** 3;
  s.gloss = s.accent;
}

function pudding(s: Sample, x: number, y: number, z: number) {
  const a = atan2(z, x), r = hypot(x, z);
  const k = pow(r ** 7 + abs(y) ** 7, -1 / 7);
  const h = .5 + .5 * y * k, radial = r * k;
  const taper = (1.026 - .32 * h) * (1 + .033 * cos(10 * a) * radial ** 4);
  s.x = x * k * taper;
  s.z = z * k * taper;
  const drip = (.5 + .5 * cos(7 * a + .68 * sin(3 * a))) ** 5;
  const syrup = h - .887 + (.138 + .099 * sin(4 * a)) * drip + .02 * cos(5 * a);
  s.accent = smooth(syrup, -.017, .014);
  const bulge = 1 + .018 * exp(-((syrup - .024) ** 2) * 390);
  s.x *= bulge;
  s.z *= bulge;
  const top = smooth(h, .87, .99);
  const twist = radial * (1 + .12 * sin(6 * a + 7 * radial));
  const cream = dome((twist / .361) ** 2) * top;
  const cherry = dome((radial / .159) ** 2) * top;
  s.y = .759 * h + .132 * cream + .13 * cherry;
  s.milk = smooth(cream, .005, .27);
  s.tint(0xc41437, smooth(cherry, .005, .32));
  s.gloss = s.accent * (1 - s.milk) + s.mix;
}

const seeds = Array.from({ length: 95 }, (_, i) => {
  const y = -.91 + i * .0179, a = i * 2.39996323, r = sqrt(1 - y * y);
  return [r * cos(a), y, r * sin(a)];
});

function berry(s: Sample, x: number, y: number, z: number) {
  let q = 1;
  for (const [sx, sy, sz] of seeds) {
    if (abs(y - sy) > .16) continue;
    q = Math.min(q, (x - sx) ** 2 + .58 * (y - sy) ** 2 + (z - sz) ** 2);
  }
  const pit = exp(-q * 284), seed = exp(-q * 1070);
  const a = atan2(z, x), r = hypot(x, z);
  const lobe = cos(6 * a + .58 * r);
  const tip = .395 + .243 * lobe;
  const leaf = smooth(y, .65, .78) * (1 - smooth(r - tip, -.04, .035));
  const k = 1 - .072 * pit + .041 * seed;
  const body = .921 + .39 * y - .086 * y * y;
  s.x = x * body * k;
  s.z = z * body * k;
  s.y = .457 * (1 + y * k) + leaf * (.037 + .022 * lobe) + .055 * exp(-r * r * 68) * leaf;
  s.accent = .34 * pit + .18 * (1 - y);
  s.tint(0xffcb49, smooth(seed, .055, .48));
  if (leaf > 0) s.tint(lobe > .84 ? 0xaedc45 : 0x54af38, leaf);
  s.value = 1 - .16 * pit + .1 * leaf * lobe;
  s.gloss = 1 - leaf;
}

function bear(s: Sample, x: number, y: number, z: number) {
  const k = radius(r => {
    const u = abs(x * r), v = y * r, w = z * r;
    const head = 1 - (u / .938) ** 2 - ((v + .144) / .942) ** 2 - w * w;
    const ear = 1 - ((u - .699) / .31) ** 2 - ((v - .657) / .361) ** 2 - ((w + .045) / .33) ** 2;
    return softMax(head, ear * .48, .153);
  });
  const u = abs(x * k), v = y * k, w = z * k;
  const cheeks = exp(-13 * (u - .565) ** 2 - 14 * (v + .23) ** 2);
  s.x = x * k * (1 + .065 * cheeks);
  s.y = Math.max(0, (v + .935) * .51);
  s.z = w * (1 + .15 * cheeks * smooth(w, 0, .56));
  const ear = ((u - .71) / .21) ** 2 + ((v - .682) / .246) ** 2;
  s.accent = (1 - smooth(ear, .41, 1.09)) * smooth(w, 0, .18);
  s.z -= .052 * s.accent;
}

function waffle(s: Sample, x: number, y: number, z: number) {
  const k = pow(x ** 10 + y ** 10 + z ** 10, -.1);
  const u = x * k, v = y * k, w = z * k;
  const layer = 1 - smooth(abs(v), .153, .26);
  const side = 1 + .042 * layer - .062 * exp(-310 * (abs(v) - .29) ** 2);
  s.x = u * side;
  s.z = w * side;
  const cell = (t: number) => abs((abs(t) % .439) - .2195) / .18;
  const q = pow(cell(u) ** 6 + cell(w) ** 6, 1 / 6);
  const pocket = (1 - smooth(q, .49, 1.107)) * smooth(abs(v), .836, .973);
  s.y = .5 + .5 * v * (1 - .33 * pocket);
  s.accent = .86 * pocket + .22 * (1 - abs(v));
  s.milk = layer * (.94 + .05 * sin(5 * u + 6 * w));
  s.value = 1 - .30 * pocket + .051 * sin(129 * u) * sin(93 * w);
  s.gloss = layer;
}

const models = { cat_paw: paw, pudding, berry, cloud_bear: bear, waffle, toast, bunny };

// Integer lattice IDs weld all twelve edges and eight corners of a cube.
// Cyclic face axes preserve outward winding before the equal-area sphere map.
function manifold(n: number, visit: (x: number, y: number, z: number) => void) {
  const ids = new Map<number, number>(), triangles: number[] = [];
  const point = [0, 0, 0];
  for (let face = 0; face < 6; face++) {
    const axis = face % 3, positive = face >= 3;
    point[axis] = positive ? n : 0;
    const grid: number[] = [];
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        point[(axis + 1) % 3] = positive ? i : n - i;
        point[(axis + 2) % 3] = j;
        const key = (point[0] * (n + 1) + point[1]) * (n + 1) + point[2];
        if (!ids.has(key)) {
          ids.set(key, ids.size);
          visit(2 * point[0] / n - 1, 2 * point[1] / n - 1, 2 * point[2] / n - 1);
        }
        const d = ids.get(key)!, m = grid.length;
        if (i && j) {
          const a = grid[m - n - 2], b = grid[m - n - 1], c = grid[m - 1];
          triangles.push(a, b, d, a, d, c);
        }
        grid.push(d);
      }
    }
  }
  return new Uint16Array(triangles);
}

function sculpt(shape: ToyDefinition['shape'], samples: Sample[], mobile = false) {
  if (shape === 'slime_pool') throw new Error('Slime requires the masked fluid grid');
  if (shape === 'macaron') return macaronMesh(samples, mobile);
  const model = models[shape], square = shape === 'waffle' || shape === 'toast';
  function sphere(a: number, v: number, w: number) {
    return a * sqrt(1 - (v * v + w * w) * .5 + v * v * w * w / 3);
  }
  const n = mobile ? (square || shape === 'bunny' ? 28 : 26) : (square || shape === 'bunny' ? 48 : 44);
  const indices = manifold(n, (x, y, z) => {
    const s = new Sample();
    if (square) model(s, x, y, z);
    else model(s, sphere(x, y, z), sphere(y, z, x), sphere(z, x, y));
    samples.push(s);
  });
  // The cheek pads and loaf shoulders shift the sampled extrema off-axis.
  if (shape === 'toast' || shape === 'bunny') {
    const box = new T.Box3(), point = new T.Vector3();
    for (const s of samples) box.expandByPoint(point.set(s.x, s.y, s.z));
    const center = box.getCenter(point);
    for (const s of samples) {
      s.x = (s.x - center.x) / (box.max.x - center.x);
      s.y /= box.max.y;
      s.z = (s.z - center.z) / (box.max.z - center.z);
    }
  }
  return indices;
}

export function createSculptedToy(toy: ToyDefinition, preset = toy.material, mobile = false): SculptedToyMeshData {
  const { shape, bounds: b } = toy;
  const samples: Sample[] = [];
  const indices = sculpt(shape, samples, mobile), vertexCount = samples.length;
  const restPositions = new Float32Array(vertexCount * 3), baseColors = new Float32Array(vertexCount * 3);
  const uv = new Float32Array(vertexCount * 2), details = new Float32Array(vertexCount * 2);
  const front = shape === 'cloud_bear' || shape === 'bunny';
  samples.forEach((s, i) => {
    const px = s.x * b.x, py = floor + s.y * b.y * 2, pz = s.z * b.z;
    restPositions.set([px, py, pz], i * 3);
    uv.set([.5 + px / 2.48, .5 + (front ? py - 1.04 : -pz) / 2.48], i * 2);
    details.set([smooth(front ? s.z : s.y, .18, .58), s.gloss], i * 2);
  });
  const geometry = new T.BufferGeometry();
  geometry.setIndex(new T.BufferAttribute(indices, 1));
  geometry.setAttribute('position', new T.BufferAttribute(restPositions.slice(), 3).setUsage(T.DynamicDrawUsage));
  geometry.setAttribute('uv', new T.BufferAttribute(uv, 2));
  geometry.setAttribute('aDetail', new T.BufferAttribute(details, 2));
  geometry.setAttribute('aStress', new T.BufferAttribute(new Float32Array(vertexCount), 1).setUsage(T.DynamicDrawUsage));
  const colors = new T.BufferAttribute(baseColors.slice(), 3);
  geometry.setAttribute('color', colors);
  geometry.computeVertexNormals();
  function recolor(p: ToyMaterialPreset) {
    const base = new T.Color(p.baseColor), accent = new T.Color(p.accentColor), milk = new T.Color(p.sssColor);
    const color = new T.Color();
    samples.forEach((s, i) => {
      color.copy(base).lerp(accent, s.accent).lerp(milk, s.milk).lerp(s.paint, s.mix)
        .multiplyScalar(s.value).toArray(baseColors, i * 3);
    });
    colors.copyArray(baseColors);
    colors.needsUpdate = true;
  }
  recolor(preset);
  return { geometry, restPositions, indices, vertexCount, baseColors, recolor };
}

export { createDefaultBearFaceTexture, createDefaultBunnyFaceTexture } from './FaceTextures';
