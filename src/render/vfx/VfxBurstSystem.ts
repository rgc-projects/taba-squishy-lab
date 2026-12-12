import * as T from 'three';
import { ADDIN_BY_ID, SHELL_BY_ID } from '../../core/data/toys';
import type { GameEngine } from '../../core/GameEngine';
import type { AddinKind, ToyId, Vec3 } from '../../core/types';
import type { SculptedToyMeshData } from '../meshes/SculptedToyFactory';
import { instances, luxuryBatch, release, resinCharm, upload } from '../meshes/ResinCharms';

const up = new T.Vector3(0,0,1);
const pastel = ['#ffd280','#ff85a8','#85fff0','#f8c1ff','#fff5cc'];
const random = Math.random;
const capacity = 96;

type Surface = Pick<SculptedToyMeshData, 'geometry' | 'vertexCount' | 'restPositions'> & { radius?: number };
function isLuxury(kind: string) { return kind === 'gold_leaf' || kind === 'dried_petals'; }

function addinBatch(kind: AddinKind, count: number) {
  if (isLuxury(kind)) return luxuryBatch(kind, count);
  const glitter = kind === 'holo_glitter', pearl = kind === 'boba_pearls';
  const geometry = glitter ? new T.OctahedronGeometry(.023).scale(1,.81,.23)
    : pearl ? new T.SphereGeometry(.074,14,10)
    : kind === 'star_charms' ? resinCharm('star').scale(.086,.086,.086)
    : new T.CapsuleGeometry(.019,.084,3,7);
  return instances(geometry, new T.MeshPhysicalMaterial({
    roughness: glitter ? .12 : .22, metalness: glitter ? .63 : .04,
    iridescence: glitter ? 1 : .07, clearcoat: .97, envMapIntensity: glitter ? 2.2 : 1,
  }), count);
}

function anchorsFor(kind: AddinKind, data: Surface, count: number, toy?: ToyId) {
  const candidates: number[] = [], anchors: number[] = [];
  const { position, normal } = data.geometry.attributes;
  const luxury = isLuxury(kind);
  for (let i = 0; i < data.vertexCount; i++) {
    if (position.getY(i) <= .18 || normal.getY(i) <= -.27) continue;
    if (luxury) {
      const x = data.restPositions[3*i], y = data.restPositions[3*i+1], z = data.restPositions[3*i+2];
      if ((toy === 'cloud_bear' || toy === 'jelly_bunny') && z > .3 && Math.abs(x) < .84
        && Math.abs(y - (toy === 'cloud_bear' ? 1.06 : .82)) < .43) continue;
      if (toy === 'butter_toast' && Math.max(Math.abs(x), Math.abs(z)) < .55) continue;
      if (data.radius && x*x + z*z > (data.radius - .15) ** 2) continue;
    }
    candidates.push(i);
  }
  if (!candidates.length) candidates.push(0);
  // Space out larger decorations once at creation, then keep those exact
  // vertex attachments as the sculpt stretches, rotates and rebounds.
  const a = new T.Vector3(), b = new T.Vector3();
  const spacing = kind === 'dried_petals' ? .24 : .17;
  for (let k = 0; anchors.length < count; k++) {
    const id = candidates[Math.floor(((k + .5) * .618033989 % 1) * candidates.length)];
    if (luxury && k < count * 8) {
      a.fromBufferAttribute(position, id);
      if (anchors.some(j => a.distanceToSquared(b.fromBufferAttribute(position, j)) < spacing ** 2)) continue;
    }
    anchors.push(id);
  }
  return anchors;
}

export class AddinInstancedLayer {
  readonly group = new T.Group();
  private mesh?: ReturnType<typeof instances>;
  private anchors: number[] = [];
  private inclusionPoints?: Float32Array;
  private data?: Surface;
  private kind: AddinKind = 'none';
  private tmp = new T.Object3D();
  private normal = new T.Vector3();

  configure(kind: AddinKind, data?: Surface, toy?: ToyId) {
    if (this.kind === kind && this.data === data) return;
    if (this.mesh) release(this.mesh);
    this.mesh = undefined;
    this.kind = kind;
    this.data = data;
    this.inclusionPoints = undefined;
    this.anchors.length = 0;
    if (!data || kind === 'none') return;
    const { colors, count } = ADDIN_BY_ID[kind];
    const mesh = this.mesh = addinBatch(kind, count);
    this.anchors = anchorsFor(kind, data, count, toy);
    for (let i = 0; i < count; i++) {
      mesh.setColorAt(i, new T.Color(colors[i % colors.length]));
    }
    mesh.count = count;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.group.add(mesh);
  }

  update(time: number) {
    if (!this.mesh || !this.data) return;
    const { position, normal } = this.data.geometry.attributes;
    const tmp = this.tmp, glitter = this.kind === 'holo_glitter', luxury = isLuxury(this.kind);
    for (let i = 0; i < this.anchors.length; i++) {
      const j = this.anchors[i];
      this.normal.fromBufferAttribute(normal, j);
      const submerged = luxury && i % 3 === 0;
      const depth = submerged ? -.026 - .043 * (i * .447 % 1)
        : luxury ? .007 : this.kind === 'boba_pearls' ? -.033 : i % 6 === 0 ? -.014 : .012;
      tmp.position.fromBufferAttribute(position, j).addScaledVector(this.normal, depth);
      tmp.quaternion.setFromUnitVectors(up, this.normal);
      tmp.rotateZ(i * 2.4);
      if (glitter) tmp.rotateY(.31 * Math.sin(i * 31 + time * 2.7));
      tmp.scale.setScalar(.77 + .43 * ((i * .3287) % 1));
      if (luxury) {
        tmp.rotateY((submerged ? .42 : .033) * Math.sin(i * 7.3 + time * 1.4));
        if (this.kind === 'gold_leaf') tmp.scale.x *= .63 + .64 * (i * .764 % 1);
        tmp.position.y = Math.max(.026, tmp.position.y);
        tmp.scale.multiplyScalar(T.MathUtils.smoothstep(tmp.position.y, .025, .17));
      }
      tmp.updateMatrix();
      this.mesh.setMatrixAt(i,tmp.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  // Only the bag needs CPU copies of the transformed tips. Even a shallow
  // flake can overhang a steep fold when the underlying sculpt is stretched.
  get inclusionPositions() {
    if (!this.mesh || !isLuxury(this.kind)) return;
    const { position } = this.mesh.geometry.attributes;
    const points = this.inclusionPoints ??= new Float32Array(position.count * this.mesh.count * 3);
    const matrix = this.tmp.matrix, point = this.tmp.position;
    let offset = 0;
    for (let i = 0; i < this.mesh.count; i++) {
      this.mesh.getMatrixAt(i, matrix);
      for (let j = 0; j < position.count; j++) {
        point.fromBufferAttribute(position, j).applyMatrix4(matrix).toArray(points, offset);
        offset += 3;
      }
    }
    return points;
  }

  dispose() {
    this.configure('none');
    this.group.removeFromParent();
  }
}

type Burst = 'pop' | 'sugar' | 'sprinkle' | 'pour' | 'celebrate' | 'gold_leaf' | 'dried_petals';

function particle() {
  return { pos: new T.Vector3(), vel: new T.Vector3(), color: new T.Color(),
    age: 0, life: 0, size: 0, type: 'pop' as Burst, spin: 0 };
}

export class BurstPool {
  readonly group = new T.Group();
  private readonly slots = Array.from({ length: capacity }, particle);
  private cursor = 0;
  private readonly batches = {
    gold_leaf: luxuryBatch('gold_leaf', capacity),
    dried_petals: luxuryBatch('dried_petals', capacity),
    stars: instances(resinCharm('star'), new T.MeshPhysicalMaterial({
      roughness: .21, clearcoat: 1, iridescence: .35, emissive: 0x412822,
    }), capacity),
    drops: instances(new T.SphereGeometry(1,10,7), new T.MeshPhysicalMaterial({
      transparent: true, opacity: .72, depthWrite: false, roughness: .06,
      iridescence: .51, clearcoat: 1, emissive: 0x283648,
    }), capacity),
    sugar: instances(new T.OctahedronGeometry(), new T.MeshPhysicalMaterial({
      roughness: .08, metalness: .2, clearcoat: 1, flatShading: true, emissive: 0x53404d,
    }), capacity),
  };
  private readonly batchList = Object.values(this.batches);
  private readonly tmp = new T.Object3D();

  constructor() {
    for (const mesh of this.batchList) {
      mesh.renderOrder = 6;
      this.group.add(mesh);
    }
  }

  emit(type: Burst, origin: Vec3, colors: readonly string[]) {
    const count = isLuxury(type) ? ADDIN_BY_ID[type].count
      : { sugar: 4, pop: 14, pour: 28, sprinkle: 42, celebrate: 54 }[type];
    for (let i = 0; i < count; i++) {
      const s = this.slots[this.cursor];
      this.cursor = (this.cursor + 1) % capacity;
      const angle = i * 2 * Math.PI / count;
      const dx = Math.cos(angle), dz = Math.sin(angle);
      const speed = 1.2 + random() * 1.94;
      s.age = 0;
      s.life = .58 + .43 * random();
      s.spin = (random() - .5) * 14;
      s.size = .032 + .039 * random();
      s.color.set(colors[i % colors.length] ?? '#ffffff');
      s.type = type;
      s.pos.copy(origin);
      s.vel.set(dx * speed, speed + .5, dz * speed);
      if (type === 'sugar') {
        s.vel.set(dx * .54, .55 + random() * .58, dz * .54);
        s.size *= .58;
        s.life = .32;
      } else if (type === 'pop') {
        s.vel.set(dx * 1.7, 1.6 + random(), dz * 1.7);
        s.life = .45;
        s.size *= .67;
      } else if (type === 'pour') {
        s.pos.set(dx * 1.21, .12 + random() * .43, dz * 1.21);
        s.vel.set(dx * .26, speed + .63, dz * .26);
      } else if (type === 'sprinkle' || isLuxury(type)) {
        const r = 1.32 * Math.sqrt(random());
        s.pos.set(dx * r, origin.y + 1.3 + random() * 1.41, dz * r);
        s.vel.set(0,-.72,0);
        if (isLuxury(type)) s.size = .72 + .51 * random();
        s.life = Math.sqrt((s.pos.y - origin.y + r * .38) / 4.6);
      } else if (type === 'celebrate') {
        s.size *= 1.78;
        s.vel.y += 2;
        s.life += .69;
      }
    }
  }

  reset() {
    this.cursor = 0;
    for (const s of this.slots) s.life = 0;
    for (const mesh of this.batchList) mesh.count = 0;
  }

  update(dt: number) {
    const tmp = this.tmp, { stars, drops, sugar } = this.batches;
    for (const mesh of this.batchList) mesh.count = 0;
    for (const s of this.slots) {
      if (s.age >= s.life) continue;
      s.age += dt;
      const t = s.age / s.life;
      s.vel.y -= (s.type === 'pour' ? 2.8 : 9.4) * dt;
      s.pos.addScaledVector(s.vel, dt);
      if (s.pos.y < 0 || t >= 1) { s.life = 0; continue; }
      const mesh = isLuxury(s.type) ? this.batches[s.type]
        : s.type === 'celebrate' ? stars : s.type === 'pop' || s.type === 'pour' ? drops : sugar;
      tmp.position.copy(s.pos);
      tmp.rotation.set(s.spin * t, t * 4, s.spin);
      const size = s.size * Math.min(1, (1 - t) * 4) * (.96 + .17 * Math.cos(t * 26 + s.spin));
      tmp.scale.set(1, s.type === 'sprinkle' ? 1.84 : 1, mesh === sugar ? .49 : 1).multiplyScalar(size);
      tmp.updateMatrix();
      mesh.setMatrixAt(mesh.count, tmp.matrix);
      mesh.setColorAt(mesh.count++, s.color);
    }
    for (const mesh of this.batchList) if (mesh.count) upload(mesh);
  }

  dispose() {
    this.group.removeFromParent();
    for (const mesh of this.batchList) release(mesh);
  }
}

export class VfxBurstSystem {
  readonly addins = new AddinInstancedLayer();
  readonly bursts = new BurstPool();
  private readonly off: (() => void)[];

  constructor(scene: T.Scene, engine: GameEngine) {
    scene.add(this.addins.group, this.bursts.group);
    const { bus } = engine;
    const top = () => ({ x: 0, y: engine.getCurrentToy().bounds.y * 2, z: 0 });
    let cinema = false;
    const celebrate = () => { if (!cinema) this.bursts.emit('celebrate', top(), pastel); };
    this.off = [
      bus.on('cinema:changed', ({ enabled }) => {
        cinema = enabled;
        if (enabled) this.bursts.reset();
      }),
      bus.on('toy:changed', () => this.bursts.reset()),
      bus.on('shell:shatter', e => {
        const style = SHELL_BY_ID[e.styleId];
        this.bursts.emit('sugar', e.pos, [style.crackColor, style.color]);
      }),
      bus.on('bubble:pop', e => this.bursts.emit('pop', e.pos, ['#e1fbff','#fff2fa'])),
      bus.on('craft:pour_fx', () => {
        const p = engine.getMaterialPreset();
        this.bursts.emit('pour', top(), [p.baseColor,p.sssColor]);
      }),
      bus.on('craft:sprinkle_fx', ({ addin }) =>
        this.bursts.emit(isLuxury(addin) ? addin : 'sprinkle', top(), ADDIN_BY_ID[addin].colors)),
      bus.on('craft:completed', celebrate),
      bus.on('order:completed', celebrate),
      bus.on('customer:delivered', celebrate),
      bus.on('progress:level_up', celebrate),
    ];
  }

  update(time: number, dt: number) {
    this.addins.update(time);
    this.bursts.update(dt);
  }

  dispose() {
    for (const off of this.off) off();
    this.addins.dispose();
    this.bursts.dispose();
  }
}
