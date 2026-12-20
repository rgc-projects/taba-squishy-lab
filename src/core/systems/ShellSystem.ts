import { SeededRng } from '@rgc/game-kit/core';
import type { EventBus } from '../EventBus';
import { SHELL_BY_ID } from '../data/toys';
import { pinchAxis } from '../physics/SoftBodySculptEngine';
import type { FingerContact, ShellAudioKind, ShellPlateState, ShellShardState, ShellStyleDef, ShellStyleId, ShellTuning, Vec3 } from '../types';
import { createShard, integrateShards, launchShard } from './ShellShards';

export const DEFAULT_SHELL_TUNING: Readonly<ShellTuning> = Object.freeze({
  crackThreshold: .34, buckleThreshold: .72, shatterThreshold: 1, shatterCooldown: .20,
  sinkDepth: .030, shardBounce: .34, crackWidth: 1,
});

// Preserve the initial knock and carry fractional overshoot across the
// calibrated 4-beat ASMR load curve: fast initial crack (~250ms), savory
// sunken buckle beat (~300ms), then decisive pop shatter (~900ms).
const loadCurve = [.07, .34, .66, 1];
const stressCurve = [.07, DEFAULT_SHELL_TUNING.crackThreshold, DEFAULT_SHELL_TUNING.buckleThreshold, 1];
function remap(value: number, from: number[], to: number[]) {
  if (value <= from[0]) return value;
  const i = value < from[1] ? 0 : value < from[2] ? 1 : 2;
  const fraction = (value - from[i]) / (from[i + 1] - from[i]);
  return to[i] + fraction * (to[i + 1] - to[i]);
}

function pressureGain(stress: number, load: number) {
  const energy = remap(stress, stressCurve, loadCurve) + load;
  return remap(energy, loadCurve, stressCurve) - stress;
}

// Spherical Voronoi sites on the exposed dome (28 clean plates).
// Paired with a low base-anchored dome origin (shellCenterY) so the entire visible
// toy — from bottom dish rim and toe sides up to the crown — maps evenly without
// stretched lower aprons.
export const PLATE_DIRS: readonly Vec3[] = Array.from({ length: 28 }, (_, i) => {
  const y = 1 - .94 * i / 27;
  const radius = Math.sqrt(1 - y * y), angle = i * 2.39996323;
  return { x: radius * Math.cos(angle), y, z: radius * Math.sin(angle) };
});

export function shellCenterY(boundsY: number): number {
  return Math.min(.22, Math.max(.06, boundsY * .24));
}

export const MAX_IMPACTS = 4;
const PEEL_SECONDS = .22;
const rigidity = { intact: 1, cracked: .65, buckled: .28, shattered: 0 };
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;

function direction(pos: Vec3, center: Vec3) {
  const x = pos.x - center.x, y = pos.y - center.y, z = pos.z - center.z;
  const len = Math.hypot(x, y, z);
  return len ? { x: x / len, y: y / len, z: z / len } : { x: 0, y: 1, z: 0 };
}

function closest(dir: Vec3, plates: ShellPlateState[]) {
  let best: ShellPlateState | undefined, score = -2;
  for (const plate of plates) {
    const align = dot(plate.dir, dir);
    if (align > score) { best = plate; score = align; }
  }
  return best;
}

// Only the nearest few seams carry a fracture across the dome.
const neighbors = PLATE_DIRS.map(dir => PLATE_DIRS.map((other, id) => ({ id, align: dot(dir, other) }))
  .filter(n => n.align > .72 && PLATE_DIRS[n.id] !== dir)
  .sort((a, b) => b.align - a.align));

export class ShellSystem {
  enabled = false;
  frozen = false;
  bounds: Vec3 = { x: 1, y: 1, z: 1 };
  styleId: ShellStyleId = 'dark_chocolate';
  color = SHELL_BY_ID[this.styleId].color;
  audioKind: ShellAudioKind = SHELL_BY_ID[this.styleId].audioKind;
  readonly plates: ShellPlateState[] = [];
  readonly shards: ShellShardState[] = [];
  readonly crumbs: ShellShardState[] = [];
  readonly impacts: (Vec3 & { strength: number })[] = [];
  readonly tuning: ShellTuning = { ...DEFAULT_SHELL_TUNING };
  readonly lastImpactPos: Vec3 = { x: 0, y: 0, z: 0 };
  impactStrength = 0;

  private shatterCooldown = 0;
  private landingCooldown = 0;
  private nextImpact = 0;
  private readonly frameLoad = new Float64Array(PLATE_DIRS.length);
  private perfectAwarded = false;
  private rng: () => number;

  constructor(rng?: () => number) {
    const seeded = new SeededRng(17);
    this.rng = rng ?? (() => seeded.next());
    for (let i = 0; i < PLATE_DIRS.length; i++) {
      const d = PLATE_DIRS[i];
      this.plates.push({
        id: i,
        dir: { ...d },
        stress: 0,
        stage: 'intact',
        get cracked() { return this.stage !== 'intact'; },
        get buckled() { return this.stage === 'buckled' || this.stage === 'shattered'; },
        get shattered() { return this.stage === 'shattered'; },
        sink: 0,
        peel: 0,
        tiltX: Math.cos(i * 2.39996323 + .64),
        tiltZ: Math.sin(i * 2.39996323 + .64),
      });
    }
    // Six flakes and one buckle chip per plate, plus generous fine sub-chips during disintegration.
    for (let i = 0; i < PLATE_DIRS.length * 7; i++) this.shards.push(createShard(this.color));
    for (let i = 0; i < PLATE_DIRS.length * 10; i++) this.crumbs.push(createShard(this.color));
  }

  setTuning(patch: Partial<ShellTuning>) {
    const t = this.tuning;
    for (const key of Object.keys(DEFAULT_SHELL_TUNING) as (keyof ShellTuning)[]) {
      const value = patch[key];
      if (value !== undefined && Number.isFinite(value)) t[key] = Math.max(0, value);
    }
    t.shatterThreshold = Math.max(.03, t.shatterThreshold);
    t.buckleThreshold = Math.min(t.shatterThreshold - .01, Math.max(.02, t.buckleThreshold));
    t.crackThreshold = Math.min(t.buckleThreshold - .01, Math.max(.01, t.crackThreshold));
    t.shardBounce = Math.min(1, t.shardBounce);
    t.crackWidth = Math.min(2, Math.max(.5, t.crackWidth));
    this.shatterCooldown = Math.min(this.shatterCooldown, t.shatterCooldown);
  }

  resetTuning() { this.setTuning(DEFAULT_SHELL_TUNING); }

  private impact(pos: Vec3, strength: number) {
    Object.assign(this.lastImpactPos, pos);
    this.impactStrength = Math.min(1, Math.max(this.impactStrength, strength));
  }

  private etch({ x, y, z }: Vec3, intensity: number) {
    const strength = Math.min(1, Math.max(.4, intensity));
    let nearest, distance = .28 ** 2;
    for (const mark of this.impacts) {
      const d = (mark.x - x) ** 2 + (mark.y - y) ** 2 + (mark.z - z) ** 2;
      if (d <= distance) { nearest = mark; distance = d; }
    }
    // Reinforce the original engraving, never drag its spokes with the finger.
    if (nearest) {
      nearest.strength = Math.max(nearest.strength, strength);
      return;
    }
    this.impacts[this.nextImpact] = { x, y, z, strength };
    this.nextImpact = (this.nextImpact + 1) % MAX_IMPACTS;
  }

  setRng(rng: () => number): void {
    this.rng = rng;
  }

  reset(style: ShellStyleDef, bus?: EventBus): void {
    this.configure(true, style, bus);
  }

  configure(enabled: boolean, style: ShellStyleDef, bus?: EventBus): void {
    this.enabled = enabled;
    this.frozen = false;
    this.styleId = style.id;
    this.color = style.color;
    this.audioKind = style.audioKind;
    this.perfectAwarded = false;
    this.shatterCooldown = this.landingCooldown = 0;
    this.impactStrength = 0;
    this.impacts.length = 0;
    this.nextImpact = 0;
    this.lastImpactPos.x = this.lastImpactPos.y = this.lastImpactPos.z = 0;
    for (const shard of this.shards) shard.active = false;
    for (const crumb of this.crumbs) crumb.active = false;
    for (const plate of this.plates) {
      plate.stress = 0;
      plate.stage = 'intact';
      plate.sink = 0;
      plate.peel = 0;
    }
    bus?.emit('shell:reset', { color: this.color, styleId: this.styleId, audioKind: this.audioKind });
  }

  /** Remaining intact shell ratio (0..1), used to add crunchy rigidity before cracking */
  getIntactRatio(): number {
    if (!this.enabled) return 0;
    let intact = 0;
    for (const p of this.plates) {
      intact += rigidity[p.stage];
    }
    return intact / this.plates.length;
  }

  getShatteredCount(): number {
    let count = 0;
    for (const p of this.plates) {
      if (p.shattered) count++;
    }
    return count;
  }

  getShatteredRatio(): number {
    if (!this.enabled) return 0;
    return this.getShatteredCount() / this.plates.length;
  }

  getActiveShardCount(): number {
    let count = 0;
    for (const s of this.shards) {
      if (s.active) count++;
    }
    return count;
  }

  getLocalResistance(contactPos: Vec3, toyCenter: Vec3): number {
    if (!this.enabled) return 0;
    const plate = closest(direction(contactPos, toyCenter), this.plates)!;
    if (plate.stage === 'intact') return .62 * (1 - plate.stress * .45);
    return plate.stage === 'cracked' ? .26 : 0;
  }

  localRigidity(pos: Vec3): number {
    if (!this.enabled) return 0;
    return rigidity[closest(direction(pos, this.center()), this.plates)!.stage];
  }

  private contact(plate: ShellPlateState, pos: Vec3, intensity: number) {
    this.impact(pos, intensity);
    return { styleId: this.styleId, audioKind: this.audioKind, plateId: plate.id, pos: { ...pos }, intensity };
  }

  private center() {
    return { x: 0, y: shellCenterY(this.bounds.y), z: 0 };
  }

  tapSurface(pos: Vec3, pressure: number, bus: EventBus) {
    const shellContact = this.localRigidity(pos) > 0;
    if (!shellContact) return { shellContact, intensity: pressure };
    const center = this.center();
    const intensity = this.getLocalResistance(pos, center) > .26 ? pressure * .18 : pressure;
    this.applyTap(pos, center, pressure, bus);
    return { shellContact, intensity };
  }

  // A spoon knocks and breaks any remaining shell plate, and reaches the filling through a hole.
  tapIntact(pos: Vec3, intensity: number, bus: EventBus): boolean {
    if (!this.enabled) return false;
    const plate = closest(direction(pos, this.center()), this.plates);
    if (!plate || plate.shattered) return false;
    this.tapPlate(plate, pos, intensity, bus);
    return true;
  }

  // Load all plates before resolving the pressure transmitted to the soft body.
  stepContacts(fingers: FingerContact[], fluid: boolean, dt: number, bus: EventBus) {
    let fingerSpeed = 0;
    const center = this.enabled && fingers.length ? this.center() : null;
    const pinch = center && fingers.length > 1 ? pinchAxis(fingers).strength : 0;
    if (center) this.frameLoad.fill(0);
    for (const f of fingers) {
      const speed = Math.hypot(f.vel.x, f.vel.y, f.vel.z);
      if (!Number.isFinite(speed)) continue;
      fingerSpeed = Math.max(fingerSpeed, speed);
      if (center) this.applyPressure(f.anchor ?? f.pos, center, f.pressure, speed, dt, bus, pinch, this.frameLoad);
    }
    const effectiveFingers = !center ? fingers : fingers.map(f => {
      const resistance = this.getLocalResistance(f.anchor ?? f.pos, center);
      if (!resistance) return f;
      const stiffness = this.frozen ? 1.28 : this.audioKind === 'sugar' ? 1.06 : this.audioKind === 'icing' ? .78 : .94;
      const grip = 1 - resistance * stiffness;
      return { ...f, grip, pressure: f.pressure * (!fluid && f.mode === 'stretch' ? 1 : grip) };
    });
    return { fingerSpeed, effectiveFingers };
  }

  applyTap(contactPos: Vec3, toyCenter: Vec3, intensity: number, bus: EventBus): void {
    if (!this.enabled) return;
    const plate = closest(direction(contactPos, toyCenter), this.plates);
    if (plate && !plate.shattered) this.tapPlate(plate, contactPos, intensity, bus);
  }

  private materialFactor(): number {
    const flavor = this.audioKind === 'icing' ? 1.12 : this.audioKind === 'sugar' ? .88 : 1;
    return flavor * (this.frozen ? .68 : 1);
  }

  private tapPlate(plate: ShellPlateState, contactPos: Vec3, intensity: number, bus?: EventBus): void {
    const scale = this.materialFactor();
    if (!plate.cracked) {
      const gain = .13 * intensity * scale;
      if (plate.stress + gain >= this.tuning.crackThreshold) {
        this.loadPlate(plate, gain, contactPos, intensity, bus);
        return;
      }
      plate.stress += gain;
      const hit = this.contact(plate, contactPos, intensity);
      bus?.emit('shell:tap', hit);
    } else {
      this.etch(contactPos, .36 * intensity);
      const hit = this.contact(plate, contactPos, .36 * intensity);
      bus?.emit('shell:crack', hit);
      this.loadPlate(plate, .16 * intensity * scale, contactPos, intensity, bus);
    }
  }

  applyPressure(contactPos: Vec3, toyCenter: Vec3, compression: number, fingerSpeed: number,
    dt: number, bus: EventBus, pinch = 0, frameLoad?: Float64Array): void {
    if (!this.enabled || compression < .08) return;
    const dir = direction(contactPos, toyCenter);
    const nearest = closest(dir, this.plates);
    // Poking straight into the center of an open hole reaches the filling;
    // pressing or rubbing near the jagged rim crumbles adjacent plates outward.
    if (nearest?.shattered && fingerSpeed <= .35 && dot(nearest.dir, dir) > .92) return;
    let first = -2, second = -2;
    for (const p of this.plates) {
      if (p.shattered) continue;
      const align = dot(p.dir, dir);
      if (align > first) { second = first; first = align; }
      else if (align > second) second = align;
    }
    if (first < .48) return;
    this.impact(contactPos, compression * .65);
    const pressure = Math.min(1, compression / .74) * (.68 + .32 * compression);
    const rubBoost = 1 + Math.min(.32, fingerSpeed * .20);
    const matScale = this.materialFactor();
    for (const plate of this.plates) {
      if (plate.shattered) continue;
      const align = dot(plate.dir, dir);
      if (align < .48) continue;
      // Keep pressure localized to the plate directly under the fingertip.
      const focus = (align - .48) / Math.max(.001, first - .48);
      const load = align === first ? 1 : align >= second ? .68 * Math.sqrt(focus) : .15 * focus ** 2;
      const rate = plate.buckled ? 1.08 : plate.cracked ? 1.12 : 1.22;
      const force = pressure * load * (1 + .54 * pinch);
      // Coincident fingers share a pad. Only the strongest force at this
      // site counts per tick, so five touches can't pulverize it on a tap.
      const previous = frameLoad?.[plate.id] ?? 0;
      if (force <= previous) continue;
      const gain = (force - previous) * 1.18 * dt * rate * rubBoost * matScale;
      if (frameLoad) frameLoad[plate.id] = force;
      this.loadPlate(plate, pressureGain(plate.stress, gain), contactPos, compression, bus);
    }
  }

  private fracture(plate: ShellPlateState, stage: 'crack' | 'buckle', pos: Vec3, intensity: number, bus?: EventBus) {
    plate.stage = stage === 'crack' ? 'cracked' : 'buckled';
    this.etch(pos, intensity);
    if (stage === 'buckle') {
      plate.sink = .65;
      launchShard(this.shards, this.rng, this.color, pos, plate.dir, 0, true);
    }
    const hit = this.contact(plate, pos, intensity);
    bus?.emit(`shell:${stage}`, hit);
  }

  private loadPlate(plate: ShellPlateState, gain: number, pos: Vec3, intensity: number, bus?: EventBus) {
    const { crackThreshold, buckleThreshold, shatterThreshold, shatterCooldown } = this.tuning;
    plate.stress = Math.min(shatterThreshold, plate.stress + gain);
    if (!plate.cracked && plate.stress >= crackThreshold) {
      this.fracture(plate, 'crack', pos, Math.min(1, intensity * 1.1), bus);
    }
    if (plate.stage === 'cracked' && plate.stress >= buckleThreshold) {
      this.fracture(plate, 'buckle', pos, intensity, bus);
      this.propagate(plate, pos, bus, false);
    }
    if (plate.buckled) {
      plate.sink = .65 + .35 * Math.max(0, plate.stress - buckleThreshold) / (shatterThreshold - buckleThreshold);
      if (plate.stress >= shatterThreshold && this.shatterCooldown <= 0) {
        this.shatterCooldown = shatterCooldown;
        this.shatterPlate(plate, pos, bus);
        this.propagate(plate, pos, bus, true);
      }
    }
  }

  private propagate(plate: ShellPlateState, pos: Vec3, bus?: EventBus, fromShatter = false) {
    let count = 0;
    for (const { id } of neighbors[plate.id]) {
      const next = this.plates[id];
      if (next.shattered) continue;
      const impulse = fromShatter ? (next.cracked ? .10 : .07) : (next.cracked ? .06 : .08);
      const cap = next.cracked
        ? (fromShatter ? this.tuning.shatterThreshold : this.tuning.buckleThreshold - .01)
        : (fromShatter ? this.tuning.buckleThreshold - .01 : this.tuning.crackThreshold);
      const headroom = cap - next.stress;
      if (headroom > 0) this.loadPlate(next, Math.min(impulse, headroom), pos, .48, bus);
      if (++count === 3) break;
    }
  }

  // Install the single-step control only in development and tests.
  declare debugAdvancePlate: (stage: 'tap' | 'crack' | 'buckle' | 'shatter', bus?: EventBus) => void;
  static {
    if (import.meta.env?.DEV) {
      this.prototype.debugAdvancePlate = function (this: ShellSystem, stage, bus) {
        if (!this.enabled) return;
        const plate = this.plates.find(p => stage === 'shatter' ? !p.shattered : stage === 'buckle' ? !p.buckled : !p.cracked);
        if (!plate) return;
        const { x, y, z } = plate.dir, b = this.bounds;
        const pos = { x: x * b.x, y: this.center().y + y * b.y, z: z * b.z };
        if (stage === 'tap') return this.tapPlate(plate, pos, .9, bus);
        if (stage === 'shatter') return this.shatterPlate(plate, pos, bus);
        plate.stress = this.tuning[stage === 'crack' ? 'crackThreshold' : 'buckleThreshold'];
        this.fracture(plate, stage, pos, .9, bus);
      };
    }
  }

  /** The bulk clear is instantaneous, including any peel already in flight. */
  shatterAll(toyCenter: Vec3, bus: EventBus): void {
    if (!this.enabled) return;
    for (const plate of this.plates) {
      const pos: Vec3 = {
        x: toyCenter.x + plate.dir.x * 1.1,
        y: Math.max(0.2, toyCenter.y + plate.dir.y * 1.0),
        z: toyCenter.z + plate.dir.z * 1.1,
      };
      if (!plate.shattered) this.shatterPlate(plate, pos, bus);
      plate.peel = 1;
    }
  }

  private shatterPlate(plate: ShellPlateState, pos: Vec3, bus?: EventBus): void {
    this.impact(pos, 1);
    this.etch(pos, 1);
    plate.stage = 'shattered';
    plate.peel = .01;
    plate.sink = 1;
    plate.stress = this.tuning.shatterThreshold;

    for (let i = 0; i < 6; i++) launchShard(this.shards, this.rng, this.color, pos, plate.dir, i);
    const chips = 3 + Number(this.rng() < .5);
    for (let i = 0; i < chips; i++) launchShard(this.crumbs, this.rng, this.color, pos, plate.dir, i, true);

    const shatteredCount = this.getShatteredCount();
    bus?.emit('shell:shatter', {
      styleId: this.styleId, audioKind: this.audioKind,
      plateId: plate.id,
      pos: { ...pos },
      normal: { ...plate.dir },
      color: this.color,
      shatteredCount,
      totalPlates: this.plates.length,
    });

    if (!this.perfectAwarded && shatteredCount >= this.plates.length) {
      this.perfectAwarded = true;
      bus?.emit('shell:perfect_shatter', { bonusCoins: 20 });
    }
  }

  step(dt: number, bus?: EventBus): void {
    this.shatterCooldown = Math.max(0, this.shatterCooldown - dt);
    this.impactStrength *= Math.exp(-4 * dt);
    for (const plate of this.plates) {
      if (plate.peel > 0 && plate.peel < 1) {
        const prev = plate.peel;
        const next = plate.peel + .99 * dt / PEEL_SECONDS;
        plate.peel = next >= 1 - 1e-9 ? 1 : next;
        // Release secondary sub-chips as the peeling plate visibly crumbles into small pieces.
        if ((prev < .38 && plate.peel >= .38) || (prev < .72 && plate.peel >= .72)) {
          const b = this.bounds, d = plate.dir;
          const pos = { x: d.x * b.x * .92, y: Math.max(.18, this.center().y + d.y * b.y * 1.25), z: d.z * b.z * .92 };
          for (let i = 0; i < 4; i++) launchShard(this.crumbs, this.rng, this.color, pos, d, i + (prev < .5 ? 2 : 6), true);
        }
      }
    }
    const landing = integrateShards(this.shards, this.bounds, this.tuning.shardBounce, dt);
    integrateShards(this.crumbs, this.bounds, this.tuning.shardBounce, dt);
    this.landingCooldown -= dt;
    if (landing && this.landingCooldown <= 0) {
      this.landingCooldown = .065;
      bus?.emit('shell:land', { styleId: this.styleId, audioKind: this.audioKind, ...landing });
    }
  }

  stepShards(dt: number): void { this.step(dt); }
}
