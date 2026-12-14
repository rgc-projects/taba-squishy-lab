import type { FingerContact, SoftBodyMaterialParams, StepMetrics, Vec3 } from '../types';
import { adjacency, type Indices, volume6 } from './mesh';
import { spoonScoopDepth, stampImprintDepth } from './StampKernel';

const FLOOR = .025000001; // round upward in Float32
const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));

// Unit slope at the knee, then approach the old hard limit asymptotically.
export function pullScale(x: number, y: number, z: number, span: Vec3, plasticity: number, coupling = 1) {
  const reach = Math.max(Math.abs(x) / span.x, Math.abs(y) / span.y, Math.abs(z) / span.z);
  const room = (1.03 - .22 * clamp(plasticity)) * clamp(coupling);
  const knee = 1.6 - room;
  if (reach <= knee) return 1;
  if (!room) return 1.6 / reach;
  return (knee + room * Math.tanh((reach - knee) / room)) / reach;
}

interface Grab {
  anchor: Vec3;
  weights: Float32Array;
  drag: Vec3;
  age: number;
}

function pullField({ anchor, weights, drag }: Grab, fade: number) {
  const distance = Math.hypot(drag.x, drag.y, drag.z);
  const inv = 1 / Math.max(1e-6, distance);
  return { anchor, weights, fade, x: drag.x * fade, y: drag.y * fade, z: drag.z * fade,
    nx: drag.x * inv, ny: drag.y * inv, nz: drag.z * inv,
    neck: .94 * fade * distance / (.79 + distance) };
}

export function pinchAxis(fingers: readonly FingerContact[]) {
  let best = 0, x = 0, z = 0, height = 0;
  for (const a of fingers) {
    for (const b of fingers) {
      if (a.mode !== 'knead' || b.mode !== 'knead' || a === b) continue;
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
      const len = Math.hypot(dx, dz);
      if (len < .01) continue;
      const nx = dx / len, nz = dz / len;
      const opposed = Math.min(a.pushDir.x * nx + a.pushDir.z * nz,
        -b.pushDir.x * nx - b.pushDir.z * nz);
      const strength = clamp(opposed) * clamp(Math.min(a.pressure, b.pressure));
      if (strength <= best) continue;
      best = strength;
      x = nx;
      z = nz;
      height = (a.pos.y + b.pos.y) * .5;
    }
  }
  return { x, z, height, strength: best };
}

export class SoftBodySculptEngine {
  pos = new Float32Array(0);
  rest = new Float32Array(0);
  holdShape = false;
  private params!: SoftBodyMaterialParams;
  private graph = adjacency(this.rest, null);
  private indices: Indices = null;
  private restVolume = 0;
  private grabs = new Map<number, Grab>();
  private returning: Grab[] = [];
  private pullInfluence = new Float32Array(0);
  private stretched = false;
  private base = new Float32Array(0);
  private release = new Float32Array(0);
  private releaseAge = 0;
  private releasing = false;
  private pressed = false;
  private stamped = false;
  private jiggleAge = Infinity;
  private jiggleField = new Float32Array(0);
  private surfaceY = new Float32Array(0);
  private energy = 0;
  private compression = 0;
  private sleeping = true;
  private version = 0;
  private previous = new Float32Array(0);
  private center = { x: 0, y: 0, z: 0 };
  private span = { x: 1, y: 1, z: 1 };

  get revision() { return this.version; }

  // Compare the final Float32 surface, not intermediate volume and jiggle corrections.
  private publish() {
    for (let i = 0; i < this.pos.length; i++) {
      if (this.previous[i] === this.pos[i]) continue;
      this.previous.set(this.pos);
      this.version++;
      return;
    }
  }

  loadMesh(restPositions: Float32Array, indices: Indices, params: SoftBodyMaterialParams): void {
    if (!restPositions.length || restPositions.length % 3 || !restPositions.every(Number.isFinite)
      || (indices && (indices.length % 3 || indices.some(i => i * 3 >= restPositions.length)))) {
      throw new RangeError('Invalid mesh positions or triangle indices');
    }
    this.rest = restPositions.slice();
    for (let k = 1; k < this.rest.length; k += 3) this.rest[k] = Math.max(FLOOR, this.rest[k]);
    this.graph = adjacency(this.rest, indices);
    this.indices = indices;
    this.restVolume = this.graph.closed ? volume6(this.rest, indices) : 0;
    this.pos = this.rest.slice();
    this.previous = this.rest.slice();
    this.base = this.rest.slice();
    this.release = this.rest.slice();
    this.jiggleField = new Float32Array(this.pos.length / 3);
    this.pullInfluence = new Float32Array(this.pos.length / 3);
    this.surfaceY = new Float32Array(this.pos.length / 3);
    this.setParams(params);
    const b = this.computeBounds();
    this.center = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, z: (b.minZ + b.maxZ) / 2 };
    this.span = { x: Math.max(.01, b.maxX - b.minX), y: Math.max(.01, b.maxY - b.minY),
      z: Math.max(.01, b.maxZ - b.minZ) };
    this.reset();
  }

  setParams(params: SoftBodyMaterialParams): void {
    this.params = { ...params };
    this.releasing = false;
  }

  reset(): void {
    this.pos.set(this.rest);
    this.previous.set(this.rest);
    this.version++;
    this.sleeping = true;
    this.compression = 0;
    this.base.set(this.rest);
    this.grabs.clear();
    this.returning.length = 0;
    this.stretched = false;
    this.energy = this.releaseAge = 0;
    this.jiggleAge = Infinity;
    this.releasing = this.pressed = this.stamped = false;
  }

  computeBounds() {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let k = 0; k < this.pos.length; k += 3) {
      minX = Math.min(minX, this.pos[k]);
      minY = Math.min(minY, this.pos[k + 1]);
      minZ = Math.min(minZ, this.pos[k + 2]);
      maxX = Math.max(maxX, this.pos[k]);
      maxY = Math.max(maxY, this.pos[k + 1]);
      maxZ = Math.max(maxZ, this.pos[k + 2]);
    }
    return { minX, minY, minZ, maxX, maxY, maxZ };
  }

  getVertexDisplacement(idx: number): Vec3 {
    const k = idx * 3;
    if (!Number.isInteger(idx) || k < 0 || k >= this.pos.length) throw new RangeError('Invalid vertex');
    return { x: this.pos[k] - this.rest[k], y: this.pos[k + 1] - this.rest[k + 1],
      z: this.pos[k + 2] - this.rest[k + 2] };
  }

  beginStretchGrab(id: number, anchor: Vec3, radius = .62): void {
    // Smooth the scalar influence once. The Laplacian commutes with multiplying
    // this field by the same drag vector for every vertex.
    const { offsets, neighbors } = this.graph;
    const weights = new Float32Array(this.pos.length / 3);
    const tmp = new Float32Array(weights.length);
    let nearest = 0, distance = Infinity;
    for (let i = 0; i < weights.length; i++) {
      const k = i * 3;
      const d = (this.pos[k] - anchor.x) ** 2 + (this.pos[k + 1] - anchor.y) ** 2
        + (this.pos[k + 2] - anchor.z) ** 2;
      if (d < distance) { nearest = i; distance = d; }
      weights[i] = d;
    }
    const sigma = Math.max(.12, radius * this.params.brushScale * (1.11 - .32 * clamp(this.params.plasticity)));
    for (let i = 0; i < weights.length; i++) {
      weights[i] = Math.exp(-Math.max(0, weights[i] - distance) / (2 * sigma ** 2));
    }
    for (let pass = 0; pass < 4; pass++) {
      tmp.set(weights);
      for (let i = 0; i < weights.length; i++) {
        const start = offsets[i], end = offsets[i + 1];
        if (end === start) continue;
        let sum = 0;
        for (let j = start; j < end; j++) sum += tmp[neighbors[j]];
        weights[i] = .55 * tmp[i] + .45 * sum / (end - start);
      }
    }
    const peak = Math.max(1e-8, weights[nearest]);
    for (let i = 0; i < weights.length; i++) weights[i] = clamp(weights[i] / peak);
    this.grabs.set(id, { anchor: { ...anchor }, weights, drag: { x: 0, y: 0, z: 0 }, age: 0 });
  }

  endStretchGrab(id: number): void {
    const grab = this.grabs.get(id);
    if (!grab) return;
    this.grabs.delete(id);
    // The final release uses the full surface snapshot. Until then keep the
    // released side in the shared extension budget so the other tip can't jump.
    if (!this.grabs.size) this.returning.length = 0;
    else {
      if (this.returning.length === 4) this.returning.shift();
      this.returning.push(grab);
    }
  }

  poke(origin: Vec3, dir: Vec3, strength = .55): void {
    this.removeJiggle();
    this.deform([{ id: -1, mode: 'knead', pos: origin, pushDir: dir, pressure: clamp(strength),
      radius: .78, vel: { x: 0, y: 0, z: 0 } }]);
    this.pressed = false;
    this.publish();
  }

  // Keep the slap independent of the contact solver. It can ring under a
  // stationary spoon without baking the oscillation into held clay.
  jiggleImpulse(origin: Vec3, strength = .72): void {
    if (!this.pos.length || !(strength > 0) || !Number.isFinite(origin.x) || !Number.isFinite(origin.z)) return;
    this.removeJiggle();
    const s = this.span, amplitude = .23 * s.y * clamp(strength);
    for (let i = 0; i < this.jiggleField.length; i++) {
      const k = i * 3;
      const q = ((this.pos[k] - origin.x) ** 2 + (this.pos[k + 2] - origin.z) ** 2) / (.065 * s.x * s.z);
      const h = clamp((this.pos[k + 1] - this.center.y) / s.y + .5);
      this.jiggleField[i] = q > 12 ? 0 : amplitude * h * (q - 1) * Math.exp(-q);
    }
    this.applyJiggle(0);
    this.publish();
  }

  private removeJiggle(): void {
    if (this.jiggleAge === Infinity) return;
    for (let i = 0; i < this.surfaceY.length; i++) this.pos[i * 3 + 1] = this.surfaceY[i];
    this.jiggleAge = Infinity;
  }

  private applyJiggle(age: number): number {
    if (age === Infinity) return 0;
    const { factor, envelope, residual } = this.response(age, false);
    if (envelope + residual < .0005) return 0;
    this.jiggleAge = age;
    let motion = 0;
    for (let i = 0; i < this.surfaceY.length; i++) {
      const k = i * 3 + 1, delta = this.jiggleField[i];
      this.surfaceY[i] = this.pos[k];
      this.pos[k] = Math.max(FLOOR, this.pos[k] + delta * factor);
      motion += delta * delta;
    }
    return envelope * Math.sqrt(motion / this.pos.length);
  }

  private deform(fingers: readonly FingerContact[], dt = 1/60): number {
    this.sleeping = false;
    if (!this.pressed) this.base.set(this.holdShape ? this.pos : this.rest);
    this.pressed = true;
    this.releasing = false;
    const p = this.params, s = this.span, c = this.center;
    const pinch = pinchAxis(fingers);
    const presses = fingers.filter(f => f.mode === 'knead').map(f => {
      const pad = f.tool === 'knead' && !pinch.strength && !this.holdShape;
      const pressure = clamp(f.pressure);
      const r = Math.max(.1, f.radius * p.brushScale * (pad ? .68 + .35 * pressure : 1));
      const d = f.pushDir;
      const norm = Math.hypot(d.x, d.y, d.z) || 1;
      // Quick elastic contact followed by material-dependent creep under constant load.
      const settle = pad ? 1 - (.18 + .11 * p.plasticity) * Math.exp(-(f.holdSec ?? 0) / (.19 + .22 * p.plasticity)) : 1;
      const depth = pressure * settle * clamp(p.brushScale, .5, 1.3);
      const vertical = Math.exp(-((f.pos.y - c.y) ** 2) / (2 * s.y ** 2));
      const down = clamp(-d.y / norm) * depth;
      return { pos: f.pos, tool: f.tool, stampPattern: f.stampPattern, r, down, load: down * vertical,
        dragX: pad ? (f.shear?.x ?? 0) * pressure : 0, dragZ: pad ? (f.shear?.z ?? 0) * pressure : 0,
        x: d.x / norm * depth, z: d.z / norm * depth };
    });
    let stretchAmount = 0;
    const pulls = fingers.filter(f => f.mode === 'stretch').map(f => {
      if (!this.grabs.has(f.id)) this.beginStretchGrab(f.id, f.pos, f.radius);
      const grab = this.grabs.get(f.id)!, { anchor, drag } = grab;
      const x = f.pos.x - anchor.x, y = f.pos.y - anchor.y, z = f.pos.z - anchor.z;
      const scale = pullScale(x, y, z, s, p.plasticity) * (f.grip ?? 1);
      stretchAmount = Math.max(stretchAmount, Math.hypot(x, y, z) * scale);
      drag.x = x * scale; drag.y = y * scale; drag.z = z * scale;
      return pullField(grab, 1);
    });
    for (let i = this.returning.length - 1; i >= 0; i--) {
      const grab = this.returning[i];
      if (!this.holdShape) grab.age += dt;
      const t = grab.age / (.024 + .038 * Math.min(3, p.recoverySec) + .04 * p.plasticity);
      if (t > 11) this.returning.splice(i, 1);
      else pulls.push(pullField(grab, (1 + t) * Math.exp(-t)));
    }
    this.stretched = pulls.length > 0;
    // Opposite grabs share one extension budget. Scaling their displacement
    // vectors together avoids a flat cut across the tip at the limit.
    let extension = 1;
    for (const a of pulls) {
      for (const b of pulls) {
        // Fade the shared soft knee with the departing finger, not the hard
        // span limit. The remaining grip already has its own soft knee.
        if (a !== b) extension = Math.max(extension, 1 / pullScale(a.x - b.x, a.y - b.y, a.z - b.z,
          s, p.plasticity, Math.min(a.fade, b.fade)));
      }
    }

    // Unilateral viscoelastic contact. The last depressed height is the local
    // memory, never an extra displacement added on every tick. Loading is
    // immediate, unloading follows the material even during a continuous drag.
    const trail = !pulls.length && !pinch.strength && presses.some(f => f.down > 0);
    this.stamped = presses.some(f => f.tool === 'stamp' && f.down > 0);
    const memory = Math.max(.01, p.recoverySec) * (.48 + .82 * clamp(p.plasticity)) * (this.stamped ? 1.45 : 1);
    const keep = this.holdShape ? 1 : Math.exp(-3 * dt / memory);
    for (let k = 0; k < this.pos.length; k += 3) {
      const x = this.base[k], y = this.base[k + 1], z = this.base[k + 2];
      const rx = x - c.x, rz = z - c.z;
      const h = clamp((y - c.y) / s.y + .5);
      let dx = 0, dz = 0, compression = 0, spread = 0, rim = 0;
      for (const f of presses) {
        const u = x - f.pos.x, v = z - f.pos.z, load = f.load;
        if (f.tool === 'stamp') {
          const depth = stampImprintDepth(u, v, f.r * 1.15, f.stampPattern ?? 'paw');
          // Limit the slope on small stamps and lift only the transition band.
          const recess = load * Math.min(.3, .45 * f.r / s.y);
          compression = Math.max(compression, recess * depth * depth);
          rim = Math.max(rim, recess * .85 * depth * (1 - depth));
          continue;
        }
        if (f.tool === 'spoon') {
          const scoop = spoonScoopDepth(u, v, f.r);
          compression = Math.max(compression, load * .5 * scoop.depth);
          rim = Math.max(rim, load * .09 * scoop.rim);
          continue;
        }
        const r2 = u * u + v * v;
        const near = Math.exp(-r2 / (1.6 * f.r ** 2));
        const broad = Math.exp(-r2 / (.55 * s.x * s.z));
        // Narrow crater on top of bulk compression. Displace material into
        // a broad annular rim and spread it more strongly near the table.
        compression = Math.max(compression, load * ((.29 + .2 * Math.min(1, load * 1.25)) * broad + .45 * near));
        rim = Math.max(rim, load * .26 * near * (1 - near));
        spread = Math.max(spread, load * (.38 * broad + .23 * (1 - near) * broad));
        const side = near * Math.exp(-((y - f.pos.y) ** 2) / (2 * f.r ** 2)) * (1 - pinch.strength);
        dx += f.x * side * f.r * .82 + f.dragX * near * h;
        dz += f.z * side * f.r * .82 + f.dragZ * near * h;
      }
      let dy = (rim * h - Math.min(.95, compression)) * s.y * h;
      if (trail) {
        const previous = (this.pos[k + 1] - y) * keep;
        dy = previous < 0 || dy < 0 ? Math.min(dy, previous) : Math.max(dy, previous);
      }
      const radial = spread * p.bulgeFactor * (1.36 - .68 * h);
      // Clay can retain an earlier expansion. Only push out to the new rim,
      // never compound the radius about the origin with each fresh stroke.
      const ax = this.rest[k] - c.x, az = this.rest[k + 2] - c.z;
      const prior = this.holdShape ? ((rx - ax) * ax + (rz - az) * az) / Math.max(.01, ax * ax + az * az) : 0;
      const expand = Math.max(0, radial - Math.max(0, prior));
      dx += ax * expand;
      dz += az * expand;
      if (pinch.strength) {
        const axial = rx * pinch.x + rz * pinch.z;
        const waist = Math.exp(-10 * ((y - pinch.height) / s.y) ** 2);
        const squeeze = pinch.strength * axial * (.22 + .46 * waist);
        dx -= squeeze * pinch.x;
        dz -= squeeze * pinch.z;
        dy += pinch.strength * s.y * .235 * h * Math.exp(-4 * (axial / Math.max(s.x, s.z)) ** 2);
      }
      let tx = 0, ty = 0, tz = 0, weight = 0;
      for (const pull of pulls) {
        const w = pull.weights[k / 3];
        weight += w * pull.fade;
        // Draw only the transition band toward the pull axis. The pinned
        // tip (w=1) stays 1:1 and the unstretched body (w=0) stays broad.
        const u = x - pull.anchor.x, v = y - pull.anchor.y, r = z - pull.anchor.z;
        const axial = u * pull.nx + v * pull.ny + r * pull.nz;
        const neck = pull.neck * w * (1 - w);
        tx += pull.x * w - neck * (u - axial * pull.nx);
        ty += pull.y * w - neck * (v - axial * pull.ny);
        tz += pull.z * w - neck * (r - axial * pull.nz);
      }
      if (this.stretched) this.pullInfluence[k / 3] = Math.min(1, weight);
      const divisor = Math.max(1, weight) * extension;
      this.pos[k] = c.x + clamp(rx + dx + tx / divisor, -2.1 * s.x, 2.1 * s.x);
      this.pos[k + 1] = clamp(y + dy + ty / divisor, FLOOR, c.y + s.y * (pulls.length ? 2.1 : .84));
      this.pos[k + 2] = c.z + clamp(rz + dz + tz / divisor, -2.1 * s.z, 2.1 * s.z);
    }
    if (!pulls.length && !this.holdShape && this.restVolume && presses.some(f => f.down > 0)) {
      this.preserveVolume();
    }
    return stretchAmount / extension;
  }

  private preserveVolume(): void {
    // Horizontal scaling changes the enclosed volume by scale squared. Keep
    // the crater height and floor constraint unchanged, even on irregular toys.
    const volume = volume6(this.pos, this.indices);
    if (volume * this.restVolume <= 0) return;
    const scale = clamp(Math.sqrt(this.restVolume / volume), .85, 1.32);
    const { x, z } = this.center;
    for (let k = 0; k < this.pos.length; k += 3) {
      this.pos[k] = x + (this.pos[k] - x) * scale;
      this.pos[k + 2] = z + (this.pos[k + 2] - z) * scale;
    }
  }

  // Stamped clay rises mostly through the slow residual, so the pattern
  // doesn't invert on the first rebound of a very elastic material.
  private response(t: number, stamped: boolean) {
    const p = this.params;
    const omega = 2 * Math.PI * Math.max(.01, p.wobbleFreq);
    const damp = Math.max(.01, p.wobbleDamp);
    const mix = clamp(p.wobbleAmp) * (1 - .5 * clamp(p.plasticity)) * (stamped ? .08 : 1);
    const envelope = mix * Math.exp(-damp * t);
    const elastic = envelope * (Math.cos(omega * t) + damp / omega * Math.sin(omega * t));
    const recovery = Math.max(.01, p.recoverySec) * (stamped ? 1.45 : 1);
    const residual = (1 - mix) * Math.exp(-3 * t / recovery);
    return { factor: elastic + residual, envelope, residual };
  }

  private recover(dt: number): number {
    this.pressed = false;
    if (this.holdShape) { this.sleeping = true; this.releasing = false; return 0; }
    if (this.sleeping && !this.energy) return 0;
    this.sleeping = false;
    if (!this.releasing) {
      this.release.set(this.pos);
      this.releaseAge = 0;
      this.releasing = true;
    }
    this.releaseAge += dt;
    const { factor, envelope, residual } = this.response(this.releaseAge, this.stamped);
    // A zero crossing is not rest. Wait for both elastic and slow-rise tails.
    if (envelope + residual < .0001) {
      this.pos.set(this.rest);
      this.sleeping = true;
      this.releasing = false;
      return 0;
    }
    // The stretched tip leads the shoulder. Blend two samples of the same
    // damped curve so slow-rise materials remain monotone at every vertex.
    const lag = this.stretched ? this.response(Math.max(0, this.releaseAge - .042), this.stamped).factor - factor : 0;
    let motion = 0;
    let local = factor;
    for (let i = 0; i < this.pos.length; i++) {
      if (lag && i % 3 === 0) local = factor + lag * (1 - this.pullInfluence[i / 3]);
      const delta = this.release[i] - this.rest[i];
      const value = this.rest[i] + delta * local;
      this.pos[i] = i % 3 === 1 ? Math.max(FLOOR, value) : value;
      motion += delta * delta;
    }
    return envelope * Math.sqrt(motion / this.pos.length);
  }

  step(dt: number, fingers: readonly FingerContact[], _timeSec = 0): StepMetrics & { stretchAmount: number } {
    for (const id of this.grabs.keys()) {
      if (!fingers.some(f => f.mode === 'stretch' && f.id === id)) this.endStretchGrab(id);
    }
    if (!fingers.length && this.sleeping && this.jiggleAge === Infinity && (this.holdShape || !this.energy)) {
      return { strainEnergy: this.energy, strainRate: 0, peakCompression: this.compression,
        stretchAmount: 0, wobbleEnergy: 0, contactPos: { ...this.center } };
    }
    const age = this.jiggleAge + dt;
    this.removeJiggle();
    const stretchAmount = fingers.length ? this.deform(fingers, dt) : 0;
    const wobbleEnergy = (fingers.length ? 0 : this.recover(dt)) + this.applyJiggle(age);
    this.publish();
    let sum = 0, peakCompression = 0;
    for (let k = 0; k < this.pos.length; k += 3) {
      const dy = this.rest[k + 1] - this.pos[k + 1];
      sum += (this.rest[k] - this.pos[k]) ** 2 + dy ** 2 + (this.rest[k + 2] - this.pos[k + 2]) ** 2;
      peakCompression = Math.max(peakCompression, dy / this.span.y);
    }
    const strainEnergy = Math.sqrt(3 * sum / this.pos.length);
    const strainRate = (strainEnergy - this.energy) / Math.max(dt, 1e-6);
    this.energy = strainEnergy;
    this.compression = peakCompression;
    return { strainEnergy, strainRate, peakCompression, stretchAmount, wobbleEnergy,
      contactPos: { ...(fingers[0]?.pos ?? this.center) } };
  }
}
