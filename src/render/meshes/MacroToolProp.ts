import * as T from 'three';
import type { InteractionTool, StampPatternId } from '../../core/types';
import { resinCharm } from './ResinCharms';

export interface ToolPose {
  pos: T.Vector3;
  normal: T.Vector3;
  active: boolean;
  pressing: boolean;
  pressure: number;
}

const up = new T.Vector3(0, 1, 0);
const tints = { heart: '#ff8fab', paw: '#ffb3c1', star: '#ffd166' };

function turned(profile: number[][], segments = 32) {
  return new T.LatheGeometry(profile.map(([r, y]) => new T.Vector2(r, y)), segments);
}

function part(parent: T.Group, geometry: T.BufferGeometry, material: T.MeshPhysicalMaterial) {
  const mesh = new T.Mesh(geometry, material);
  mesh.renderOrder = 12;
  parent.add(mesh);
  return mesh;
}

function spoon(group: T.Group, gold: T.MeshPhysicalMaterial, pearl: T.MeshPhysicalMaterial) {
  // Follow the underside, roll the lip, then return down the concave inside.
  const bowl = turned([
    [0,0], [.064,.003], [.128,.015], [.19,.037], [.25,.073], [.286,.106],
    [.305,.139], [.304,.147], [.296,.15], [.288,.146], [.272,.119],
    [.238,.09], [.184,.056], [.124,.035], [.062,.024], [0,.021],
  ], 40);
  part(group, bowl.scale(1, 1, 1.44), gold);
  const handle = new T.Group();
  handle.position.set(0, .126, -.409);
  handle.rotation.x = T.MathUtils.degToRad(-58);
  group.add(handle);
  part(handle, turned([
    [0,0], [.064,0], [.072,.032], [.047,.084], [.03,.19], [.033,.47],
    [.05,.86], [.071,1.04], [.067,1.09], [.048,1.12], [0,1.12],
  ], 16).scale(1, 1, .62), gold);
  part(handle, new T.SphereGeometry(.09, 20, 12), pearl).position.y = 1.14;
  group.rotation.y = T.MathUtils.degToRad(-32);
}

// Match the four arched toes of the imprint. Like resinCharm, face +Z.
function pawCharm() {
  const pad = new T.Shape();
  pad.moveTo(0, -.54);
  pad.bezierCurveTo(-.94, -.84, -.5, .14, 0, .14);
  pad.bezierCurveTo(.5, .14, .94, -.84, 0, -.54);
  const shapes = [pad];
  for (const side of [-1, 1]) {
    for (const [x, y, angle] of [[.23,.55,0], [.65,.23,-.31]]) {
      const toe = new T.Shape();
      toe.absellipse(side * x, y, .155, .211, 0, 2 * Math.PI, false, side * angle);
      shapes.push(toe);
    }
  }
  return new T.ExtrudeGeometry(shapes, {
    depth: .24, bevelThickness: .08, bevelSize: .03, bevelSegments: 2, curveSegments: 6,
  }).translate(0, 0, -.12);
}

export class MacroToolProp {
  readonly group = new T.Group();
  private readonly spoonGroup = new T.Group();
  private readonly stampGroup = new T.Group();
  private readonly enamel = new T.MeshPhysicalMaterial({ roughness: .26, clearcoat: .85 });
  private readonly emblems = new Map<StampPatternId, T.Group>();
  private readonly destination = new T.Vector3();
  private readonly orientation = new T.Quaternion();

  constructor() {
    const gold = new T.MeshPhysicalMaterial({
      color: 0xffdc9f, metalness: .78, roughness: .17, clearcoat: .62, envMapIntensity: 1.45,
    });
    const pearl = new T.MeshPhysicalMaterial({
      color: 0xfff8e8, roughness: .22, clearcoat: 1, iridescence: .38,
    });
    this.group.visible = false;
    this.spoonGroup.name = 'spoon';
    this.stampGroup.name = 'stamp';
    this.group.add(this.spoonGroup, this.stampGroup);
    spoon(this.spoonGroup, gold, pearl);

    const stamp = this.stampGroup;
    part(stamp, turned([
      [0,.052], [.397,.052], [.43,.066], [.443,.088], [.443,.19], [.426,.21], [0,.21],
    ]), new T.MeshPhysicalMaterial({
      color: 0xc1edff, roughness: .07, clearcoat: 1, iridescence: .26,
      transparent: true, opacity: .46, depthWrite: false,
    }));
    part(stamp, turned([[0,.2], [.34,.2], [.353,.217], [.346,.24], [.3,.253], [0,.253]]), gold);
    part(stamp, turned([
      [0,.24], [.285,.24], [.29,.265], [.26,.295], [.186,.32], [.143,.376],
      [.132,.432], [.146,.503], [.214,.57], [.255,.646], [.26,.708], [.229,.77], [0,.77],
    ]), new T.MeshPhysicalMaterial({ color: 0xffd5b7, roughness: .38, clearcoat: .65 }));
    part(stamp, turned([[0,.757], [.23,.757], [.241,.774], [.226,.792], [0,.792]]), gold);
    part(stamp, turned([[0,.79], [.218,.79], [.208,.813], [.18,.824], [0,.824]]), this.enamel).name = 'cap';

    // Share one relief between the die under the acrylic and the enamel cap.
    for (const pattern of ['paw', 'heart', 'star'] as const) {
      const pair = new T.Group();
      const geometry = (pattern === 'paw' ? pawCharm() : resinCharm(pattern)).rotateX(-Math.PI / 2);
      const die = part(pair, geometry, this.enamel);
      die.scale.set(.425, .16, .425);
      die.position.y = .033;
      const inlay = part(pair, geometry, pearl);
      inlay.scale.set(.165, .055, .165);
      inlay.position.y = .831;
      stamp.add(pair);
      this.emblems.set(pattern, pair);
    }
    this.setPattern('paw');
  }

  setPattern(pattern: StampPatternId): void {
    this.enamel.color.set(tints[pattern]);
    for (const [id, pair] of this.emblems) pair.visible = id === pattern;
  }

  update(tool: InteractionTool, target: ToolPose | null, dt: number): void {
    const group = this.group;
    if (!target?.active || (tool !== 'spoon' && tool !== 'stamp')) {
      group.visible = false;
      return;
    }
    this.spoonGroup.visible = tool === 'spoon';
    this.stampGroup.visible = tool === 'stamp';
    this.orientation.setFromUnitVectors(up, target.normal);
    if (!group.visible) {
      group.position.copy(target.pos).addScaledVector(target.normal, .34);
      group.quaternion.copy(this.orientation);
      group.visible = true;
    }
    const lift = target.pressing ? -.035 * target.pressure : .34;
    this.destination.copy(target.pos).addScaledVector(target.normal, lift);
    const blend = 1 - Math.exp(-(target.pressing ? 42 : 23) * dt);
    group.position.lerp(this.destination, blend);
    group.quaternion.slerp(this.orientation, blend);
  }

  dispose(): void {
    this.group.removeFromParent();
    const resources = new Set<T.BufferGeometry | T.Material>();
    this.group.traverse(obj => {
      if (obj instanceof T.Mesh) resources.add(obj.geometry).add(obj.material);
    });
    for (const resource of resources) resource.dispose();
    this.group.clear();
    this.emblems.clear();
  }
}
