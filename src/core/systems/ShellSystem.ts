import { SeededRng } from '@rgc/game-kit/core';
import type { EventBus } from '../EventBus';
import { SHELL_BY_ID } from '../data/toys';
import { pinchAxis } from '../physics/SoftBodySculptEngine';
import type { FingerContact, ShellAudioKind, ShellPlateState, ShellShardState, ShellStyleDef, ShellStyleId, Vec3 } from '../types';

// Spherical Voronoi sites on the exposed cap. The closest plate maximizes
// the dot product with the normalized center-to-contact vector.
export const PLATE_DIRS: readonly Vec3[] = Array.from({ length: 28 }, (_, i) => {
  const y = 1 - .94 * i / 27;
  const radius = Math.sqrt(1 - y * y), angle = i * 2.39996323;
  return { x: radius * Math.cos(angle), y, z: radius * Math.sin(angle) };
});

const MAX_SHARDS = 196;
const DISH_Y = .038;
const rigidity = { intact: 1, cracked: .65, buckled: .28, shattered: 0 };
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;

function direction(pos: Vec3, center: Vec3) {
  const x = pos.x - center.x, y = pos.y - center.y, z = pos.z - center.z;
  const len = Math.hypot(x, y, z);
  return len ? { x: x / len, y: y / len, z: z / len } : { x: 0, y: 1, z: 0 };
}

function closest(dir: Vec3, plates: ShellPlateState[], skipShattered = false) {
  let best: ShellPlateState | undefined, score = -2;
  for (const plate of plates) {
    if (skipShattered && plate.shattered) continue;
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
  bounds: Vec3 = { x: 1, y: 1, z: 1 };
  styleId: ShellStyleId = 'dark_chocolate';
  color = SHELL_BY_ID[this.styleId].color;
  audioKind: ShellAudioKind = SHELL_BY_ID[this.styleId].audioKind;
  readonly plates: ShellPlateState[] = [];
  readonly shards: ShellShardState[] = [];

  private shatterCooldown = 0;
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
        tiltX: Math.cos(i * 2.39996323 + .64),
        tiltZ: Math.sin(i * 2.39996323 + .64),
      });
    }
    for (let i = 0; i < MAX_SHARDS; i++) {
      this.shards.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        vrx: 0,
        vry: 0,
        vrz: 0,
        scale: 0.14,
        life: 0,
        maxLife: 0,
        color: this.color,
      });
    }
  }

  setRng(rng: () => number): void {
    this.rng = rng;
  }

  reset(style: ShellStyleDef, bus?: EventBus): void {
    this.configure(true, style, bus);
  }

  configure(enabled: boolean, style: ShellStyleDef, bus?: EventBus): void {
    this.enabled = enabled;
    this.styleId = style.id;
    this.color = style.color;
    this.audioKind = style.audioKind;
    this.perfectAwarded = false;
    this.shatterCooldown = 0;
    for (const shard of this.shards) shard.active = false;
    for (const plate of this.plates) {
      plate.stress = 0;
      plate.stage = 'intact';
      plate.sink = 0;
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

  private contact(plate: ShellPlateState, pos: Vec3, intensity: number) {
    return { styleId: this.styleId, audioKind: this.audioKind, plateId: plate.id, pos: { ...pos }, intensity };
  }

  private center() {
    return { x: 0, y: this.bounds.y + .03, z: 0 };
  }

  tapSurface(pos: Vec3, pressure: number, bus: EventBus) {
    const shellContact = this.enabled && this.getShatteredRatio() < 1;
    if (!shellContact) return { shellContact, intensity: pressure };
    const center = this.center();
    const intensity = this.getLocalResistance(pos, center) > .26 ? pressure * .18 : pressure;
    this.applyTap(pos, center, pressure, bus);
    return { shellContact, intensity };
  }

  // A spoon can reach the exposed dessert through a gap. Unlike a fingertip,
  // it should never redirect its impact onto an adjacent unbroken plate.
  tapIntact(pos: Vec3, intensity: number, bus: EventBus): boolean {
    if (!this.enabled) return false;
    const plate = closest(direction(pos, this.center()), this.plates);
    if (plate?.stage !== 'intact') return false;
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
      if (center) this.applyPressure(f.pos, center, f.pressure, speed, dt, bus, pinch, this.frameLoad);
    }
    const effectiveFingers = !center ? fingers : fingers.map(f => {
      if (!fluid && f.mode !== 'knead') return f;
      const resistance = this.getLocalResistance(f.pos, center);
      return { ...f, pressure: f.pressure * (1 - resistance * .60) };
    });
    return { fingerSpeed, effectiveFingers };
  }

  applyTap(contactPos: Vec3, toyCenter: Vec3, intensity: number, bus: EventBus): void {
    if (!this.enabled) return;
    const plate = closest(direction(contactPos, toyCenter), this.plates, true);
    if (plate) this.tapPlate(plate, contactPos, intensity, bus);
  }

  private tapPlate(plate: ShellPlateState, contactPos: Vec3, intensity: number, bus: EventBus): void {
    if (!plate.cracked) {
      // Do not erase pressure already accumulated above the tap ceiling.
      if (plate.stress < .38) plate.stress = Math.min(.38, plate.stress + .07 * intensity);
      bus.emit('shell:tap', this.contact(plate, contactPos, intensity));
    } else {
      bus.emit('shell:crack', this.contact(plate, contactPos, .32 * intensity));
      this.loadPlate(plate, .10 * intensity, contactPos, intensity, bus);
    }
  }

  applyPressure(contactPos: Vec3, toyCenter: Vec3, compression: number, fingerSpeed: number,
    dt: number, bus: EventBus, pinch = 0, frameLoad?: Float64Array): void {
    if (!this.enabled || compression < .08) return;
    const dir = direction(contactPos, toyCenter);
    // The pad loads the nearest two sites directly. Its shoulders only pre-stress
    // the surrounding crust, even after the center has broken through.
    let first = -2, second = -2;
    for (const p of this.plates) {
      const align = dot(p.dir, dir);
      if (align > first) { second = first; first = align; }
      else if (align > second) second = align;
    }
    // Touchscreens without force sensing report .77 after input mapping.
    const pressure = Math.min(1, compression / .77) * (.63 + .3 * compression);
    for (const plate of this.plates) {
      if (plate.shattered) continue;
      const align = dot(plate.dir, dir);
      if (align < .44) continue;
      // Normalize to the closest site so the valleys between Voronoi sites
      // respond like the crown. The second plate follows just behind it.
      const focus = (align - .44) / Math.max(.001, first - .44);
      const load = align === first ? 1 : align >= second ? .99 * Math.sqrt(focus) : .14 * focus ** 2;
      const rate = plate.buckled ? (fingerSpeed > .4 ? .91 : .71) : plate.cracked ? .98 : 1.19;
      const force = pressure * load * (1 + .7 * pinch);
      // Coincident fingers share a pad. Only the strongest force at this
      // site counts per tick, so five touches can't pulverize it on a tap.
      const previous = frameLoad?.[plate.id] ?? 0;
      if (force <= previous) continue;
      const gain = (force - previous) * 1.05 * dt * rate;
      if (frameLoad) frameLoad[plate.id] = force;
      this.loadPlate(plate, gain, contactPos, compression, bus);
    }
  }

  private loadPlate(plate: ShellPlateState, gain: number, pos: Vec3, intensity: number, bus: EventBus) {
    plate.stress = Math.min(1, plate.stress + gain);
    if (!plate.cracked && plate.stress >= .42) {
      plate.stage = 'cracked';
      bus.emit('shell:crack', this.contact(plate, pos, Math.min(1, intensity * 1.1)));
    }
    if (plate.stage === 'cracked' && plate.stress >= .76) {
      plate.stage = 'buckled';
      plate.sink = .65;
      this.spawnShard(pos, plate.dir, true);
      bus.emit('shell:buckle', this.contact(plate, pos, intensity));
      this.propagate(plate, pos, bus);
    }
    if (plate.buckled) {
      plate.sink = .65 + .35 * (plate.stress - .76) / .24;
      if (plate.stress >= 1 && this.shatterCooldown <= 0) {
        this.shatterCooldown = .11;
        this.shatterPlate(plate, pos, bus);
        this.propagate(plate, pos, bus);
      }
    }
  }

  private propagate(plate: ShellPlateState, pos: Vec3, bus: EventBus) {
    let count = 0;
    for (const { id } of neighbors[plate.id]) {
      const next = this.plates[id];
      if (next.cracked) continue;
      this.loadPlate(next, .14, pos, .42, bus);
      if (++count === 3) break;
    }
  }

  /** Instantly shatter all remaining plates (for DevLab or celebratory burst) */
  shatterAll(toyCenter: Vec3, bus: EventBus): void {
    if (!this.enabled) return;
    for (const plate of this.plates) {
      if (plate.shattered) continue;
      const pos: Vec3 = {
        x: toyCenter.x + plate.dir.x * 1.1,
        y: Math.max(0.2, toyCenter.y + plate.dir.y * 1.0),
        z: toyCenter.z + plate.dir.z * 1.1,
      };
      this.shatterPlate(plate, pos, bus);
    }
  }

  private shatterPlate(plate: ShellPlateState, pos: Vec3, bus: EventBus): void {
    plate.stage = 'shattered';
    plate.sink = 1;
    plate.stress = 1;

    // Six flakes plus the earlier buckle crumb fit the pool even on a full clear.
    for (let k = 0; k < 6; k++) {
      this.spawnShard(pos, plate.dir);
    }

    const shatteredCount = this.getShatteredCount();
    bus.emit('shell:shatter', {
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
      bus.emit('shell:perfect_shatter', { bonusCoins: 20 });
    }
  }

  private spawnShard(origin: Vec3, dir: Vec3, crumb = false): void {
    let slot = this.shards.find((s) => !s.active);
    if (!slot) {
      // Recycle oldest shard
      slot = this.shards[0];
      for (const s of this.shards) {
        if (s.life > slot.life) slot = s;
      }
    }
    const spread = .65;
    slot.active = true;
    slot.x = origin.x + (this.rng() - 0.5) * 0.3;
    slot.y = Math.max(0.15, origin.y + (this.rng() - 0.5) * 0.25);
    slot.z = origin.z + (this.rng() - 0.5) * 0.3;
    slot.vx = dir.x * (.45 + this.rng() * .70) + (this.rng() - .5) * spread;
    slot.vy = .55 + this.rng() * .8;
    slot.vz = dir.z * (.45 + this.rng() * .70) + (this.rng() - .5) * spread;
    slot.rx = this.rng() * Math.PI * 2;
    slot.ry = this.rng() * Math.PI * 2;
    slot.rz = this.rng() * Math.PI * 2;
    slot.vrx = (this.rng() - .5) * 15;
    slot.vry = (this.rng() - .5) * 15;
    slot.vrz = (this.rng() - .5) * 15;
    slot.scale = crumb ? .045 : .11 + this.rng() * .065;
    slot.life = 0;
    slot.maxLife = 6.5 + this.rng() * 2;
    slot.color = this.color;
  }

  stepShards(dt: number): void {
    this.shatterCooldown = Math.max(0, this.shatterCooldown - dt);
    const gravity = -11.5;
    for (const s of this.shards) {
      if (!s.active) continue;
      s.life += dt;
      if (s.life >= s.maxLife) {
        s.active = false;
        continue;
      }
      if (s.y === DISH_Y && !s.vy && !s.vx && !s.vz) continue;
      s.vy += gravity * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.rx += s.vrx * dt;
      s.ry += s.vry * dt;
      s.rz += s.vrz * dt;

      // Roll descending flakes off a dome proxy instead of letting top pieces
      // fall through the core and disappear underneath the toy.
      const b = this.bounds;
      const r2 = (s.x / b.x) ** 2 + (s.z / b.z) ** 2;
      if (s.vy < 0 && r2 < 1 && s.y > b.y) {
        const surface = b.y * (1 + Math.sqrt(1 - r2)) + .06;
        if (s.y < surface) {
          const angle = Math.atan2(s.z, s.x);
          const speed = Math.min(1.65, Math.hypot(s.vx, s.vz) + dt * (1.6 + 5 * r2));
          s.vx = Math.cos(angle) * speed;
          s.vz = Math.sin(angle) * speed;
          s.y = Math.min(surface, s.y + dt * 1.5);
          s.vy = 0;
        }
      }
      const radius = Math.hypot(s.x, s.z);
      if (radius > 2.14) {
        s.x *= 2.14 / radius;
        s.z *= 2.14 / radius;
        s.vx *= -.22;
        s.vz *= -.22;
      }
      if (s.y < DISH_Y) {
        s.y = DISH_Y;
        s.vy = s.vy < -.42 ? -s.vy * .22 : 0;
        s.vx *= .58;
        s.vz *= .58;
        s.vrx *= .58;
        s.vry *= .58;
        s.vrz *= .58;
        // The broad face tips flat as sliding friction arrests the last bounce.
        s.rx += (Math.round(s.rx / Math.PI) * Math.PI - s.rx) * .42;
        s.rz += (Math.round(s.rz / Math.PI) * Math.PI - s.rz) * .42;
        if (!s.vy && Math.hypot(s.vx, s.vz) < .01) {
          s.vx = s.vz = s.vrx = s.vry = s.vrz = 0;
        }
      }
    }
  }
}
