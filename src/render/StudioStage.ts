import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { SoftBodySculptEngine } from '../core/physics/SoftBodySculptEngine';
import type { DishSkinId } from '../core/types';
import { isMobileDevice } from '../platform/BrowserCompat';
import { drawDishSurface } from './ProceduralDishTextures';
import type { StudioVisualProfile } from './profiles/VisualProfileRegistry';

export type SculptBounds = ReturnType<SoftBodySculptEngine['computeBounds']>;

function paint(size: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d')!);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function tabletop(profile: StudioVisualProfile) {
  const map = paint(768, c => {
    c.fillStyle = profile.table;
    c.fillRect(0, 0, 768, 768);
    if (profile.grain === 'terrazzo') {
      for (let i = 0; i < 1100; i++) {
        c.save();
        c.translate(Math.random() * 768, Math.random() * 768);
        c.rotate(Math.random() * Math.PI);
        const r = Math.random() * 6 + 1;
        c.fillStyle = ['#fff7ef99', '#c486aa55', '#dc987c55', '#9075c33b'][i % 4];
        c.beginPath();
        c.moveTo(-r, 0);
        c.lineTo(-.24 * r, -.62 * r);
        c.lineTo(r, -.3 * r);
        c.lineTo(.52 * r, .81 * r);
        c.fill();
        c.restore();
      }
    } else {
      for (let i = 0; i < 768; i += 3) {
        c.fillStyle = '#fff7db0a';
        c.fillRect(i, 0, 1, 768);
        c.fillStyle = '#45343d0c';
        c.fillRect(0, i, 768, 1);
      }
    }
    const pixels = c.getImageData(0, 0, 768, 768);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const noise = (Math.random() - .5) * 13;
      for (let j = 0; j < 3; j++) pixels.data[i + j] += noise;
    }
    c.putImageData(pixels, 0, 0);
  });
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.repeat.set(18, 18);
  return map;
}

function falloff(glow: boolean) {
  return paint(128, c => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    const color = glow ? '#ffffff' : '#3a1931';
    g.addColorStop(0, color);
    g.addColorStop(glow ? .22 : .5, color + 'a8');
    g.addColorStop(1, color + '00');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
}

function porcelain(segs = isMobileDevice() ? 72 : 160) {
  const path = [[0,-.135],[1.72,-.135],[1.76,-.16],[1.94,-.16],[1.98,-.13],
    [2.35,-.065],[2.59,.039],[2.63,.078],[2.62,.107],[2.59,.122],[2.54,.122],
    [2.48,.11],[2.32,.044],[2.23,.015],[2.12,0],[0,0]];
  const geo = new T.LatheGeometry(path.map(([x,y]) => new T.Vector2(x,y)), segs);
  const { position, uv } = geo.attributes;
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, .5 + position.getX(i) / 5.26, .5 + position.getZ(i) / 5.26);
  }
  return geo;
}

export class StudioStage {
  private readonly env: T.WebGLRenderTarget;
  private readonly key = new T.DirectionalLight();
  private readonly fill = new T.DirectionalLight();
  private readonly back = new T.DirectionalLight();
  private readonly sky = new T.HemisphereLight();
  private readonly table = new T.Mesh(new T.PlaneGeometry(80, 80), new T.MeshStandardMaterial({ roughness: .9 }));
  private readonly dish = new T.Mesh(porcelain(), new T.MeshPhysicalMaterial({ clearcoatRoughness: .26 }));
  private readonly shadow = new T.Mesh(new T.PlaneGeometry(), new T.MeshBasicMaterial({
    map: falloff(false), transparent: true, depthWrite: false, opacity: .48, toneMapped: false,
  }));
  private readonly motes = new T.Points(new T.BufferGeometry(), new T.PointsMaterial({
    map: falloff(true), transparent: true, depthWrite: false, blending: T.AdditiveBlending,
  }));
  private readonly group = new T.Group();
  private readonly moteTime = { value: 0 };
  private time = 0;
  private smoothing = 1;

  constructor(private scene: T.Scene, private renderer: T.WebGLRenderer, profile: StudioVisualProfile,
    private skin: DishSkinId = 'ivory_gold') {
    const generator = new T.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    this.env = generator.fromScene(room, .035);
    room.dispose();
    generator.dispose();
    scene.environment = this.env.texture;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = isMobileDevice() ? T.PCFShadowMap : T.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    this.key.position.set(-3.8, 6, 3.2);
    this.fill.position.set(4, 2, 2);
    this.back.position.set(1.6, 3, -4);
    this.key.castShadow = true;
    const shadow = this.key.shadow;
    this.setQuality(true);
    Object.assign(shadow.camera, { left: -4, right: 4, bottom: -4, top: 4, near: .2, far: 18 });
    shadow.camera.updateProjectionMatrix();
    shadow.normalBias = .018;
    shadow.bias = -.00035;
    shadow.intensity = .61;
    this.table.position.y = -.161;
    this.table.rotation.x = this.shadow.rotation.x = -Math.PI / 2;
    this.table.receiveShadow = this.dish.receiveShadow = this.dish.castShadow = true;
    this.shadow.position.y = .008;
    this.shadow.renderOrder = -2;
    const dots = new Float32Array(92 * 3);
    const phases = new Float32Array(92);
    for (let i = 0; i < 92; i++) {
      const a = i * 3 * 2.39996, r = 1.9 + Math.random() * 3.2;
      dots.set([r * Math.cos(a), Math.random() * 3, r * Math.sin(a)], i * 3);
      phases[i] = i;
    }
    this.motes.geometry.setAttribute('position', new T.BufferAttribute(dots, 3));
    this.motes.geometry.setAttribute('aMotePhase', new T.BufferAttribute(phases, 1));
    this.motes.material.customProgramCacheKey = () => 'studio-motes-1';
    this.motes.material.onBeforeCompile = shader => {
      shader.uniforms.uMoteTime = this.moteTime;
      shader.vertexShader = 'attribute float aMotePhase;\nuniform float uMoteTime;\n'
        + shader.vertexShader.replace('#include <begin_vertex>', `
          #include <begin_vertex>
          transformed.y = mod(position.y + uMoteTime * .069 + .048 * (cos(aMotePhase) - cos(uMoteTime + aMotePhase)), 3.0);
        `);
    };
    this.group.add(this.key, this.fill, this.back, this.sky, this.table, this.dish, this.shadow, this.motes);
    scene.add(this.group);
    this.applyProfile(profile);
  }

  markShadowDirty() {
    this.renderer.shadowMap.needsUpdate = true;
  }

  setQuality(highQuality: boolean) {
    const mobile = isMobileDevice();
    const shadow = this.key.shadow, size = mobile ? (highQuality ? 512 : 256) : (highQuality ? 1024 : 512);
    if (shadow.mapSize.x === size) return;
    shadow.mapSize.set(size, size);
    // Three keeps the existing render target when only mapSize changes.
    shadow.map?.setSize(size, size);
    shadow.needsUpdate = true;
    this.markShadowDirty();
  }

  applyDish(profile: StudioVisualProfile, skin: DishSkinId) {
    const material = this.dish.material;
    const satin = skin === 'obsidian_gilt' || profile.darkUi;
    material.clearcoat = satin ? .08 : .62;
    material.roughness = satin ? .64 : .34;
    material.iridescence = profile.grain === 'terrazzo' && !satin ? .19 : 0;
    const key = skin === 'ivory_gold' ? `${skin}:${profile.id}` : skin;
    if (material.map?.name === key) return;
    this.skin = skin;
    material.map?.dispose();
    material.map = paint(768, ctx => drawDishSurface(ctx, 768, profile, skin));
    material.map.name = key;
    material.needsUpdate = true;
  }

  applyProfile(p: StudioVisualProfile, skin = this.skin) {
    this.scene.background = new T.Color(p.backdrop);
    this.scene.fog = new T.Fog(p.backdrop, 9, 22);
    this.scene.environmentIntensity = p.darkUi ? .32 : .52;
    this.renderer.toneMappingExposure = p.exposure;
    for (const name of ['key', 'fill', 'back', 'sky'] as const) {
      this[name].color.set(p[name][0]);
      this[name].intensity = p[name][1];
    }
    this.sky.groundColor.set(p.table);
    this.table.material.map?.dispose();
    this.table.material.map = tabletop(p);
    this.table.material.needsUpdate = true;
    this.applyDish(p, skin);
    this.motes.material.color.set(p.motes);
    this.motes.material.size = p.darkUi ? .108 : .073;
    this.motes.material.opacity = p.darkUi ? .85 : p.grain === 'terrazzo' ? .68 : .4;
    this.markShadowDirty();
  }

  updateContactShadow(b: SculptBounds) {
    const k = this.smoothing;
    const at = this.shadow.position, scale = this.shadow.scale;
    at.x += ((b.maxX + b.minX) * .5 - at.x) * k;
    at.z += ((b.maxZ + b.minZ) * .5 - at.z) * k;
    const width = 1.22 + .15 / (.4 + b.maxY - b.minY);
    scale.x += ((b.maxX - b.minX) * width - scale.x) * k;
    scale.y += ((b.maxZ - b.minZ) * width - scale.y) * k;
  }

  update(dtSec: number) {
    this.smoothing = 1 - Math.exp(-15 * dtSec);
    this.time += dtSec;
    this.motes.rotation.y = this.time * .041;
    this.moteTime.value = this.time;
  }

  dispose() {
    this.group.removeFromParent();
    this.scene.environment = this.scene.background = this.scene.fog = null;
    this.env.dispose();
    this.key.shadow.dispose();
    for (const obj of [this.table, this.dish, this.shadow, this.motes]) {
      obj.geometry.dispose();
      obj.material.map?.dispose();
      obj.material.dispose();
    }
  }
}
