import type { FingerContact, FloatingCharmState, StepMetrics, Vec3 } from '../types';

const DEFAULT_N = 96;
const R = 1.65;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

function rgb(hex: string) {
  const digits = hex.replace(/^#/, '');
  const value = parseInt(digits.length === 3 ? digits.replace(/./g, '$&$&') : digits, 16);
  return [16, 8, 0].map(shift => (((value >> shift) & 255) / 255) ** 2.2);
}

export class SlimeFluidField {
  readonly size: number;
  readonly radius = R;
  readonly cellCount: number;
  private readonly mid: number;
  private readonly dx: number;
  readonly mask: Uint8Array;
  readonly height: Float32Array;
  readonly restHeight: Float32Array;
  readonly smoothHeight: Float32Array;
  readonly normals: Float32Array;
  readonly vx: Float32Array;
  readonly vz: Float32Array;
  readonly dyeR: Float32Array;
  readonly dyeG: Float32Array;
  readonly dyeB: Float32Array;
  readonly charms: FloatingCharmState[] = [];
  holdShape = false;
  softnessBias = 0;

  private readonly vertical: Float32Array;
  private readonly floor: Float32Array;
  private readonly channels: Float32Array[];
  private readonly next: Float32Array[];
  private readonly cells: number[] = [];
  private readonly xs: Float32Array;
  private readonly zs: Float32Array;
  private colors = [rgb('#6352e8'), rgb('#24e3ff'), rgb('#ff8bf4')];
  private energy = 0;
  private sleeping = false;
  private wasHoldShape = false;

  constructor(size = DEFAULT_N) {
    this.size = size;
    this.mid = (size - 1) / 2;
    this.dx = R / this.mid;
    this.cellCount = size * size;
    const grid = () => new Float32Array(this.cellCount);
    this.mask = new Uint8Array(this.cellCount);
    this.height = grid();
    this.restHeight = grid();
    this.smoothHeight = grid();
    this.normals = new Float32Array(this.cellCount * 3);
    this.vx = grid();
    this.vz = grid();
    this.dyeR = grid();
    this.dyeG = grid();
    this.dyeB = grid();
    this.vertical = grid();
    this.floor = grid();
    this.channels = [this.vx, this.vz, this.dyeR, this.dyeG, this.dyeB];
    this.next = this.channels.map(grid);
    this.xs = grid();
    this.zs = grid();
    for (let i = 0; i < this.cellCount; i++) {
      const x = this.xs[i] = (i % size - this.mid) * this.dx;
      const z = this.zs[i] = (Math.floor(i / size) - this.mid) * this.dx;
      const r2 = x * x + z * z;
      if (r2 > R * R) continue;
      this.mask[i] = 1;
      this.cells.push(i);
      this.restHeight[i] = .64 - .1 * r2 / (R * R);
      // Stay above the solid glass bottom and its curved shoulder.
      const r = Math.sqrt(r2);
      this.floor[i] = .17 + .06 * clamp((r - 1.26) / .19, 0, 1)
        + .13 * clamp((r - 1.45) / .13, 0, 1) + .18 * clamp((r - 1.58) / .07, 0, 1);
    }
    this.reset();
  }

  setPalette(primaryHex: string, accentHex: string, sssHex: string): void {
    this.colors = [primaryHex, accentHex, sssHex].map(rgb);
    this.reset();
  }

  reset(): void {
    this.energy = 0;
    this.sleeping = false;
    this.height.set(this.restHeight);
    this.vertical.fill(0);
    for (const arr of this.channels) arr.fill(0);
    const [base, accent, highlight] = this.colors;
    for (const i of this.cells) {
      const x = this.xs[i], z = this.zs[i];
      const phase = 3 * Math.atan2(z, x) + 9 * Math.hypot(x, z) + 1.4 * Math.sin(5 * z + 2 * x);
      const ribbon = (.5 + .5 * Math.sin(phase)) ** 2;
      const vein = (.5 + .5 * Math.cos(phase * 2 + 2 * x)) ** 8;
      for (let c = 0; c < 3; c++) {
        const mix = base[c] + (accent[c] - base[c]) * ribbon;
        this.channels[c + 2][i] = mix + (highlight[c] - mix) * vein;
      }
    }
    this.updateNormals();
    this.charms.length = 0;
    const kinds = ['star', 'moon', 'heart'] as const;
    for (let i = 0; i < 16; i++) {
      const r = 1.4 * Math.sqrt((i + .35) / 16), angle = i * 2.39996;
      const x = r * Math.cos(angle), z = r * Math.sin(angle);
      this.charms.push({ x, z, y: this.sampleHeightWorld(x, z) + .025, angle, angularVel: 0,
        kind: kinds[i % 3], colorIndex: (i + Math.floor(i / 3)) % 3, scale: .085 + .012 * (i % 4) });
    }
  }

  worldToGrid(x: number, z: number) {
    return { gx: x / this.dx + this.mid, gz: z / this.dx + this.mid };
  }

  // Clamp backtraces just inside the wall so bilinear weights never draw
  // uninitialized dye from outside the bowl.
  private sample(field: Float32Array, x: number, z: number): number {
    const n = this.size, dx = this.dx, mid = this.mid;
    const limit = R - 1.5 * dx;
    const d2 = x * x + z * z;
    const scale = d2 > limit * limit ? limit / Math.sqrt(d2) : 1;
    const gx = x * scale / dx + mid, gz = z * scale / dx + mid;
    const ix = Math.floor(gx), iz = Math.floor(gz), i = iz * n + ix;
    const u = gx - ix, v = gz - iz;
    return (field[i] * (1 - u) + field[i + 1] * u) * (1 - v)
      + (field[i + n] * (1 - u) + field[i + n + 1] * u) * v;
  }

  sampleHeightWorld(x: number, z: number): number {
    return this.sample(this.height, x, z);
  }

  sampleVelocityWorld(x: number, z: number) {
    return { vx: this.sample(this.vx, x, z), vz: this.sample(this.vz, x, z) };
  }

  applyPoke(point: Vec3, strength = .55): void {
    this.sleeping = false;
    this.stir(point, .62, strength, 0, 0, 1);
    this.updateNormals();
  }

  private stir(pos: Vec3, radius: number, pressure: number, vx: number, vz: number,
    blend: number, spoon = false): void {
    const r = Math.max(.08, radius * (1 + this.softnessBias * .45)) * (spoon ? 1.22 : 1);
    const p = clamp(pressure, 0, 1);
    // A larger bowl displaces more fluid into a smooth crest around the scoop.
    const depth = spoon ? .63 : .53, crest = spoon ? .18 : .115;
    for (const i of this.cells) {
      const x = this.xs[i] - pos.x, z = this.zs[i] - pos.z;
      const q = (x * x + z * z * (spoon ? .77 : 1)) / (r * r);
      if (q > 4) continue;
      const brush = Math.exp(-1.3 * q) * p;
      const core = Math.exp(-2.6 * q);
      const rim = Math.exp(-5 * (q - 1) ** 2);
      const target = Math.max(this.floor[i], this.restHeight[i] + p * (crest * rim - depth * core));
      const gain = blend * brush;
      // The trailing edge slips over the groove instead of filling it back in.
      const trailing = x * vx + z * vz < 0 && target > this.height[i];
      this.height[i] += (target - this.height[i]) * gain * (trailing ? .24 : 1);
      this.vertical[i] *= 1 - gain;
      this.vx[i] += (clamp(vx, -5, 5) + x * 1.7 - this.vx[i]) * gain;
      this.vz[i] += (clamp(vz, -5, 5) + z * 1.7 - this.vz[i]) * gain;
    }
  }

  // Pull up a tapered strand between the captured point and the fingertip.
  // A shallow trough beside it and inward flow draw pigment into the ridge.
  private lift(f: FingerContact, dt: number): void {
    const a = f.anchor ?? f.pos;
    const dx = f.pos.x - a.x, dz = f.pos.z - a.z;
    const length2 = dx * dx + dz * dz;
    const tension = Math.tanh(Math.sqrt(length2) * 1.6);
    const r = Math.max(.12, f.radius * (.69 - tension * .24) * (1 + this.softnessBias * .25));
    const load = clamp(f.pressure, 0, 1);
    const blend = (1 - Math.exp(-34 * dt)) * load;
    const vx = clamp(f.vel.x, -5, 5), vz = clamp(f.vel.z, -5, 5);
    for (const i of this.cells) {
      const x = this.xs[i] - a.x, z = this.zs[i] - a.z;
      const t = length2 < 1e-6 ? 1 : clamp((x * dx + z * dz) / length2, 0, 1);
      const u = x - t * dx, v = z - t * dz;
      const q = (u * u + v * v) / (r * r);
      if (q > 5) continue;
      const tip = Math.exp(-((x - dx) ** 2 + (z - dz) ** 2) / (r * r));
      const ridge = (.10 + .10 * t + .12 * tip) * (.46 + .54 * tension);
      const height = ridge * Math.exp(-1.8 * q) - .063 * Math.exp(-3 * (q - 1.1) ** 2);
      const gain = blend * Math.exp(-.65 * q);
      const target = clamp(this.restHeight[i] + load * height, this.floor[i], .94);
      this.height[i] += (target - this.height[i]) * gain;
      this.vertical[i] *= 1 - gain;
      this.vx[i] += (vx * (.35 + .65 * t) - u * 2.3 - this.vx[i]) * gain;
      this.vz[i] += (vz * (.35 + .65 * t) - v * 2.3 - this.vz[i]) * gain;
    }
  }

  private advect(dt: number): void {
    const n = this.size;
    const drag = Math.exp(-2.4 * dt);
    for (const i of this.cells) {
      const x = this.xs[i] - this.vx[i] * dt, z = this.zs[i] - this.vz[i] * dt;
      for (let c = 0; c < this.channels.length; c++) {
        const field = this.channels[c];
        let value = x === this.xs[i] && z === this.zs[i] ? field[i] : this.sample(field, x, z);
        if (c < 2) {
          const mean = .25 * (field[i - n] + field[i + n] + field[i - 1] + field[i + 1]);
          value = drag * (.91 * value + .09 * mean);
        }
        this.next[c][i] = value;
      }
    }
    for (let c = 0; c < this.channels.length; c++) this.channels[c].set(this.next[c]);
  }

  private relax(dt: number): void {
    const n = this.size;
    const damping = Math.exp(-7 * dt);
    // Integrate all vertical velocities before updating height. Outside cells
    // have zero displacement, pinning the meniscus to the bowl.
    for (const i of this.cells) {
      const h = this.height, rest = this.restHeight;
      const d = h[i] - rest[i];
      const lap = h[i + 1] - rest[i + 1] + h[i - 1] - rest[i - 1]
        + h[i + n] - rest[i + n] + h[i - n] - rest[i - n] - 4 * d;
      this.vertical[i] = (this.vertical[i] + dt * (185 * lap - 10 * d)) * damping;
    }
    for (const i of this.cells) {
      this.height[i] = clamp(this.height[i] + this.vertical[i] * dt, this.floor[i], .94);
    }
  }

  private updateNormals(): void {
    const n = this.size, dx = this.dx;
    const h = this.height, s = this.smoothHeight, m = this.mask;
    for (const i of this.cells) {
      s[i] = (4 * h[i] + h[i - n] + h[i + n] + h[i - 1] + h[i + 1])
        / (4 + m[i - n] + m[i + n] + m[i - 1] + m[i + 1]);
    }
    for (const i of this.cells) {
      const x = (s[i - 1] || s[i]) - (s[i + 1] || s[i]);
      const z = (s[i - n] || s[i]) - (s[i + n] || s[i]);
      const len = Math.sqrt(x * x + z * z + 4 * dx * dx);
      this.normals[3 * i] = x / len;
      this.normals[3 * i + 1] = 2 * dx / len;
      this.normals[3 * i + 2] = z / len;
    }
  }

  private drift(dt: number): void {
    const dx = this.dx;
    for (const charm of this.charms) {
      const { x, z } = charm;
      const { vx, vz } = this.sampleVelocityWorld(x, z);
      const curl = (this.sample(this.vz, x + dx, z) - this.sample(this.vz, x - dx, z)
        - this.sample(this.vx, x, z + dx) + this.sample(this.vx, x, z - dx)) / (2 * dx);
      charm.angularVel += (clamp(.5 * curl + x * vz - z * vx, -9, 9) - charm.angularVel)
        * (1 - Math.exp(-9 * dt));
      charm.angle += charm.angularVel * dt;
      const nx = x + vx * dt, nz = z + vz * dt;
      const limit = Math.max(1, Math.hypot(nx, nz) / (R - charm.scale));
      charm.x = nx / limit;
      charm.z = nz / limit;
      charm.y = this.sampleHeightWorld(charm.x, charm.z) + .025;
    }
  }

  step(dt: number, fingers: readonly FingerContact[]): StepMetrics {
    if (this.wasHoldShape !== this.holdShape) {
      this.wasHoldShape = this.holdShape;
      if (!this.holdShape) this.sleeping = false;
    }
    if (fingers.length) this.sleeping = false;
    if (this.sleeping) {
      return { strainEnergy: this.energy, strainRate: 0, peakCompression: 0, wobbleEnergy: 0,
        contactPos: { x: 0, y: .64, z: 0 } };
    }
    const substeps = Math.max(1, Math.ceil(dt * 60));
    const h = dt / substeps;
    if (fingers.length || !this.holdShape) {
      for (let n = 0; n < substeps; n++) {
        for (const f of fingers) {
          if (f.mode === 'stretch') { this.lift(f, h); continue; }
          const spoon = f.tool === 'spoon';
          this.stir(f.pos, f.radius, f.pressure, f.vel.x, f.vel.z, 1 - Math.exp(-(spoon ? 40 : 32) * h), spoon);
        }
        this.advect(h);
        if (!this.holdShape) this.relax(h);
        this.drift(h);
      }
      this.updateNormals();
    }
    let peakCompression = 0, sum = 0, wave = 0, maxVel2 = 0;
    for (const i of this.cells) {
      const d = this.restHeight[i] - this.height[i];
      peakCompression = Math.max(peakCompression, d);
      sum += d * d;
      wave += this.vertical[i] ** 2;
      const v2 = this.vx[i] * this.vx[i] + this.vz[i] * this.vz[i];
      if (v2 > maxVel2) maxVel2 = v2;
    }
    const strainEnergy = Math.sqrt(sum / this.cells.length);
    const strainRate = (strainEnergy - this.energy) / Math.max(dt, 1e-6);
    const wobbleEnergy = this.holdShape ? 0 : Math.sqrt(wave / this.cells.length);
    this.energy = strainEnergy;
    if (!fingers.length && maxVel2 < 1e-5 && (this.holdShape || (strainEnergy < .0004 && wobbleEnergy < .0004))) {
      this.vx.fill(0);
      this.vz.fill(0);
      this.vertical.fill(0);
      this.sleeping = true;
    }
    return { strainEnergy, strainRate, peakCompression, wobbleEnergy,
      contactPos: { ...(fingers[0]?.pos ?? { x: 0, y: .64, z: 0 }) } };
  }
}
