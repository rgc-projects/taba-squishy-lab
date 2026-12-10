import * as THREE from 'three';
import type { ToyDefinition, Vec3 } from '../../core/types';

export interface ToyMeshData {
  geometry: THREE.BufferGeometry;
  vertexCount: number;
}

export interface AttachedMeshData {
  geometry: THREE.BufferGeometry;
  /** Index into main toy's SculptClayEngine vertex array */
  anchorIds: Uint32Array;
  /** Offset from anchor rest position */
  restOffsets: Float32Array;
  vertexCount: number;
}

export interface ShellMeshData extends AttachedMeshData {
  triPlateIds: Uint8Array;
  /** 0..1 proximity to Voronoi fracture seam (lights up bright frosty white when cracked!) */
  triSeamFactor: Float32Array;
  baseColors: Float32Array;
}

export interface SlimePoolData {
  geometry: THREE.BufferGeometry;
  /** Maps each mesh vertex to its cell index in SlimeFluidField (0..size*size-1) */
  cellIndices: Uint32Array;
  vertexCount: number;
}

const PLATE_DIRS: Vec3[] = [
  { x: 0, y: 1, z: 0 },
  { x: 0.72, y: 0.69, z: 0 },
  { x: -0.72, y: 0.69, z: 0 },
  { x: 0, y: 0.69, z: 0.72 },
  { x: 0, y: 0.69, z: -0.72 },
  { x: 0.52, y: 0.68, z: 0.52 },
  { x: -0.52, y: 0.68, z: 0.52 },
  { x: 0.52, y: 0.68, z: -0.52 },
  { x: -0.52, y: 0.68, z: -0.52 },
  { x: 0.96, y: 0.28, z: 0 },
  { x: -0.96, y: 0.28, z: 0 },
  { x: 0, y: 0.28, z: 0.96 },
  { x: 0, y: 0.28, z: -0.96 },
  { x: 0.68, y: 0.25, z: 0.68 },
].map((d) => {
  const len = Math.hypot(d.x, d.y, d.z) || 1;
  return { x: d.x / len, y: d.y / len, z: d.z / len };
});

function gauss2D(x: number, z: number, cx: number, cz: number, rx: number, rz: number): number {
  const dx = (x - cx) / rx;
  const dz = (z - cz) / rz;
  return Math.exp(-(dx * dx + dz * dz));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Generates high-resolution sculpted 3D squishy toy geometry with region vertex colors.
 * Driven 1:1 directly by SculptClayEngine for dramatic squashing, pinching, and stretching!
 */
export function createToyMeshData(
  toy: ToyDefinition,
  baseHex: string,
  accentHex: string,
): ToyMeshData {
  const { x: bx, y: by, z: bz } = toy.physics.bounds;
  const sphere = new THREE.SphereGeometry(1, 52, 36);
  const posAttr = sphere.attributes.position as THREE.BufferAttribute;
  const uvAttr = sphere.attributes.uv as THREE.BufferAttribute;
  const count = posAttr.count;
  const colors = new Float32Array(count * 3);

  const baseColor = new THREE.Color(baseHex);
  const accentColor = new THREE.Color(accentHex);
  const leafColor = new THREE.Color('#4ecc71');
  const seedColor = new THREE.Color('#ffe8a3');
  const tmpColor = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const sx = posAttr.getX(i);
    const sy = posAttr.getY(i);
    const sz = posAttr.getZ(i);
    const theta = Math.atan2(sz, sx);
    const rHoriz = Math.hypot(sx, sz);

    let x = sx * bx;
    let y = (sy * 0.5 + 0.5) * (2 * by) + 0.03;
    let z = sz * bz;
    tmpColor.copy(baseColor);

    if (toy.shape === 'cat_paw') {
      const toeWidth = 1.0 + 0.14 * smoothstep(0.4, -0.5, sz) - 0.12 * smoothstep(0.25, 0.95, sz);
      x *= toeWidth;
      const flatBottom = sy < -0.35 ? -0.35 + (sy + 0.35) * 0.42 : sy;
      y = (flatBottom * 0.5 + 0.5) * (1.72 * by) + 0.03;

      const topMask = smoothstep(0.05, 0.55, sy);
      if (topMask > 0.001) {
        const nx = x / bx;
        const nz = z / bz;
        const toe1 = gauss2D(nx, nz, -0.54, -0.34, 0.21, 0.24);
        const toe2 = gauss2D(nx, nz, -0.19, -0.54, 0.21, 0.25);
        const toe3 = gauss2D(nx, nz, 0.19, -0.54, 0.21, 0.25);
        const toe4 = gauss2D(nx, nz, 0.54, -0.34, 0.21, 0.24);
        const palmL = gauss2D(nx, nz, -0.22, 0.24, 0.3, 0.28);
        const palmR = gauss2D(nx, nz, 0.22, 0.24, 0.3, 0.28);
        const palmC = gauss2D(nx, nz, 0.0, 0.08, 0.34, 0.26);
        const palm = Math.min(1.05, Math.max(palmL, palmR, palmC) * 0.92 + (palmL + palmR) * 0.22);

        const padLift = Math.max(toe1, toe2, toe3, toe4, palm);
        y += padLift * topMask * 0.48 * by;

        const padColorMix = smoothstep(0.24, 0.62, padLift) * topMask;
        tmpColor.lerp(accentColor, padColorMix * 0.96);
      }
      const rim = smoothstep(0.75, 1.0, rHoriz);
      tmpColor.lerp(new THREE.Color('#ffffff'), rim * 0.12);
    } else if (toy.shape === 'berry') {
      const ny = sy;
      const profile = 0.88 + 0.22 * Math.sin((ny * 0.5 + 0.5) * Math.PI) + 0.14 * ny;
      const clampedProfile = Math.max(0.45, Math.min(1.12, profile));
      x = sx * bx * clampedProfile;
      z = sz * bz * clampedProfile;
      const flatY = ny < -0.5 ? -0.5 + (ny + 0.5) * 0.55 : ny;
      y = (flatY * 0.5 + 0.5) * (1.92 * by) + 0.03;

      if (ny > -0.7 && ny < 0.76) {
        const seedPattern = Math.sin(theta * 11 + ny * 9) * Math.cos(ny * 14 - theta * 3);
        if (seedPattern > 0.76) {
          const dent = (seedPattern - 0.76) * 0.16;
          x *= 1 - dent;
          z *= 1 - dent;
          tmpColor.lerp(seedColor, smoothstep(0.76, 0.95, seedPattern) * 0.85);
        }
      }
      if (ny > 0.72) {
        const petalWave = 0.79 + 0.07 * Math.cos(theta * 5);
        const leafMask = smoothstep(petalWave - 0.04, petalWave + 0.04, ny);
        if (leafMask > 0.01) {
          y += leafMask * 0.09 * by * (0.6 + 0.4 * Math.cos(theta * 5));
          tmpColor.lerp(leafColor, leafMask);
        }
      }
    } else if (toy.shape === 'pudding') {
      const t = sy * 0.5 + 0.5;
      const taper = 1.06 - 0.3 * t;
      const flute =
        1.0 +
        0.035 * Math.cos(theta * 10) * smoothstep(0.05, 0.25, t) * smoothstep(0.92, 0.65, t);
      x = sx * bx * taper * flute;
      z = sz * bz * taper * flute;
      const shapedT = t < 0.15 ? t * 0.45 : t > 0.88 ? 0.88 + (t - 0.88) * 0.45 : t;
      y = shapedT * (1.95 * by) + 0.03;

      const dripLine = 0.67 + 0.08 * Math.sin(theta * 6 + 0.4) + 0.045 * Math.cos(theta * 11);
      const caramelMask = smoothstep(dripLine - 0.035, dripLine + 0.035, t);
      if (caramelMask > 0.01) {
        y += caramelMask * 0.035;
        x *= 1 + caramelMask * 0.025;
        z *= 1 + caramelMask * 0.025;
        tmpColor.lerp(accentColor, caramelMask * 0.94);
      }
    } else if (toy.shape === 'mochi_bun') {
      const flatBottom = sy < -0.25 ? -0.25 + (sy + 0.25) * 0.38 : sy;
      const pillow = 1.0 + 0.08 * (1 - Math.abs(sy));
      x = sx * bx * pillow;
      z = sz * bz * pillow;
      y = (flatBottom * 0.5 + 0.5) * (1.84 * by) + 0.03;

      const pu = 0.5 + x / (bx * 2.15);
      const pv = 0.5 - z / (bz * 2.15);
      uvAttr.setXY(i, Math.max(0.02, Math.min(0.98, pu)), Math.max(0.02, Math.min(0.98, pv)));

      const waist = smoothstep(0.35, -0.3, sy);
      tmpColor.lerp(accentColor, waist * 0.14);
    }

    posAttr.setXYZ(i, x, y, z);
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  sphere.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  sphere.computeVertexNormals();

  return { geometry: sphere, vertexCount: count };
}

/**
 * Generates an 80x80 circular glossy Slime Pool mesh driven directly by SlimeFluidField!
 */
export function createSlimePoolData(size = 80, radius = 2.08): SlimePoolData {
  const N = size;
  const vertMap = new Int32Array(N * N).fill(-1);
  const positions: number[] = [];
  const colors: number[] = [];
  const cellIndices: number[] = [];

  for (let j = 0; j < N; j++) {
    const nz = (j / (N - 1)) * 2 - 1;
    for (let i = 0; i < N; i++) {
      const nx = (i / (N - 1)) * 2 - 1;
      const r = Math.hypot(nx, nz);
      if (r > 1.02) continue;
      const clampedR = r > 1.0 ? 1.0 / r : 1.0;
      const wx = nx * clampedR * radius;
      const wz = nz * clampedR * radius;
      const cellIdx = j * N + i;
      vertMap[cellIdx] = positions.length / 3;
      positions.push(wx, 0.2, wz);
      colors.push(0.5, 0.78, 1.0);
      cellIndices.push(cellIdx);
    }
  }

  const indices: number[] = [];
  for (let j = 0; j < N - 1; j++) {
    for (let i = 0; i < N - 1; i++) {
      const a = vertMap[j * N + i];
      const b = vertMap[j * N + i + 1];
      const c = vertMap[(j + 1) * N + i];
      const d = vertMap[(j + 1) * N + i + 1];
      if (a >= 0 && b >= 0 && c >= 0) indices.push(a, c, b);
      if (b >= 0 && c >= 0 && d >= 0) indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geom.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();

  return {
    geometry: geom,
    cellIndices: new Uint32Array(cellIndices),
    vertexCount: cellIndices.length,
  };
}

/**
 * Generates a glossy crispy sugar/wax shell directly anchored 1:1 to the toy's sculpted vertices.
 */
export function createShellMeshData(
  toyMesh: ToyMeshData,
  toy: ToyDefinition,
  shellHex: string,
): ShellMeshData {
  const srcGeom = toyMesh.geometry;
  const srcIndex = srcGeom.getIndex()!;
  const srcPos = srcGeom.attributes.position as THREE.BufferAttribute;
  const srcNorm = srcGeom.attributes.normal as THREE.BufferAttribute;

  const count = srcIndex.count;
  const triCount = count / 3;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const baseColors = new Float32Array(count * 3);
  const anchorIds = new Uint32Array(count);
  const restOffsets = new Float32Array(count * 3);
  const triPlateIds = new Uint8Array(triCount);
  const triSeamFactor = new Float32Array(triCount);

  const centerY = toy.physics.bounds.y * 0.92;
  const inflate = 0.062;
  // Deepen candy shell glaze contrast so cracking open reveals bright translucent jelly underneath!
  const baseColor = new THREE.Color(shellHex).multiplyScalar(0.76);
  baseColor.offsetHSL(-0.015, 0.14, -0.06);

  for (let t = 0; t < triCount; t++) {
    const i0 = srcIndex.getX(t * 3);
    const i1 = srcIndex.getX(t * 3 + 1);
    const i2 = srcIndex.getX(t * 3 + 2);

    const cx = (srcPos.getX(i0) + srcPos.getX(i1) + srcPos.getX(i2)) / 3;
    const cy = (srcPos.getY(i0) + srcPos.getY(i1) + srcPos.getY(i2)) / 3 - centerY;
    const cz = (srcPos.getZ(i0) + srcPos.getZ(i1) + srcPos.getZ(i2)) / 3;
    const cLen = Math.hypot(cx, cy, cz) || 1;
    const dx = cx / cLen;
    const dy = cy / cLen;
    const dz = cz / cLen;

    let bestPlate = 0;
    let bestDot = -2;
    let secondDot = -2;
    for (let p = 0; p < PLATE_DIRS.length; p++) {
      const pd = PLATE_DIRS[p];
      const dot = dx * pd.x + dy * pd.y + dz * pd.z;
      if (dot > bestDot) {
        secondDot = bestDot;
        bestDot = dot;
        bestPlate = p;
      } else if (dot > secondDot) {
        secondDot = dot;
      }
    }
    triPlateIds[t] = bestPlate;

    const nearSeam = smoothstep(0.14, 0.0, bestDot - secondDot);
    triSeamFactor[t] = nearSeam;
    const shade = 0.94 + ((bestPlate * 37) % 10) * 0.012;
    const verts = [i0, i1, i2];

    for (let k = 0; k < 3; k++) {
      const dst = t * 3 + k;
      const src = verts[k];
      const nx = srcNorm.getX(src);
      const ny = srcNorm.getY(src);
      const nz = srcNorm.getZ(src);
      const ox = nx * inflate;
      const oy = ny * inflate;
      const oz = nz * inflate;

      anchorIds[dst] = src;
      restOffsets[dst * 3] = ox;
      restOffsets[dst * 3 + 1] = oy;
      restOffsets[dst * 3 + 2] = oz;

      positions[dst * 3] = srcPos.getX(src) + ox;
      positions[dst * 3 + 1] = Math.max(0.04, srcPos.getY(src) + oy);
      positions[dst * 3 + 2] = srcPos.getZ(src) + oz;

      normals[dst * 3] = nx;
      normals[dst * 3 + 1] = ny;
      normals[dst * 3 + 2] = nz;

      const r = Math.min(1, baseColor.r * shade + nearSeam * 0.04);
      const g = Math.min(1, baseColor.g * shade + nearSeam * 0.04);
      const b = Math.min(1, baseColor.b * shade + nearSeam * 0.04);
      colors[dst * 3] = r;
      colors[dst * 3 + 1] = g;
      colors[dst * 3 + 2] = b;
      baseColors[dst * 3] = r;
      baseColors[dst * 3 + 1] = g;
      baseColors[dst * 3 + 2] = b;
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  return {
    geometry: geom,
    anchorIds,
    restOffsets,
    vertexCount: count,
    triPlateIds,
    triSeamFactor,
    baseColors,
  };
}

/**
 * Generates a silky high-res Taba clear cellophane pouch sharing the exact 52x36 smooth topology
 * of the toy mesh (1:1 continuous vertex binding -> ZERO jagged polygon creases even under extreme pinch/stretch!).
 */
export function createTabaBagData(toyMesh: ToyMeshData, _toy: ToyDefinition): AttachedMeshData {
  const geom = toyMesh.geometry.clone();
  geom.deleteAttribute('color');
  const posAttr = geom.attributes.position as THREE.BufferAttribute;
  const normAttr = geom.attributes.normal as THREE.BufferAttribute;
  const count = posAttr.count;

  const anchorIds = new Uint32Array(count);
  const restOffsets = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const nx = normAttr.getX(i);
    const ny = normAttr.getY(i);
    const nz = normAttr.getZ(i);

    // Gentle pillowy cellophane clearance + ultra-subtle soft film ripples
    const ripple = 1 + 0.08 * Math.sin(x * 7 + z * 6) * Math.cos(y * 5);
    const inflate = 0.135 * ripple;
    const ox = nx * inflate + x * 0.05;
    const oy = ny * inflate * 0.82 + 0.015;
    const oz = nz * inflate + z * 0.05;

    anchorIds[i] = i;
    restOffsets[i * 3] = ox;
    restOffsets[i * 3 + 1] = oy;
    restOffsets[i * 3 + 2] = oz;

    posAttr.setXYZ(i, x + ox, Math.max(0.03, y + oy), z + oz);
  }

  geom.computeVertexNormals();
  return {
    geometry: geom,
    anchorIds,
    restOffsets,
    vertexCount: count,
  };
}

export function createDefaultMochiFaceTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#fff5ea';
  ctx.fillRect(0, 0, 512, 512);

  const grad = ctx.createRadialGradient(256, 256, 60, 256, 256, 260);
  grad.addColorStop(0, '#fffaf4');
  grad.addColorStop(1, '#ffe4cf');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  ctx.fillStyle = 'rgba(255, 130, 165, 0.52)';
  ctx.beginPath();
  ctx.ellipse(158, 286, 44, 24, 0, 0, Math.PI * 2);
  ctx.ellipse(354, 286, 44, 24, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#3b2626';
  ctx.beginPath();
  ctx.arc(192, 242, 22, 0, Math.PI * 2);
  ctx.arc(320, 242, 22, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(185, 234, 8, 0, Math.PI * 2);
  ctx.arc(313, 234, 8, 0, Math.PI * 2);
  ctx.arc(200, 248, 3.5, 0, Math.PI * 2);
  ctx.arc(328, 248, 3.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#4a2c2c';
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(238, 272, 18, 0.15 * Math.PI, 0.92 * Math.PI);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(274, 272, 18, 0.08 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();

  ctx.fillStyle = '#ffb347';
  const drawStar = (cx: number, cy: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.quadraticCurveTo(cx, cy, cx + r, cy);
    ctx.quadraticCurveTo(cx, cy, cx, cy + r);
    ctx.quadraticCurveTo(cx, cy, cx - r, cy);
    ctx.quadraticCurveTo(cx, cy, cx, cy - r);
    ctx.fill();
  };
  drawStar(256, 152, 18);
  drawStar(150, 174, 11);
  drawStar(362, 174, 11);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
