import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLAZE_BY_ID } from '../core/data/toys';
import type { GameEngine } from '../core/GameEngine';
import type { AddinKind, FingerContact, Vec3, VisualProfileId } from '../core/types';
import {
  createDefaultMochiFaceTexture,
  createShellMeshData,
  createSlimePoolData,
  createTabaBagData,
  createToyMeshData,
  type AttachedMeshData,
  type ShellMeshData,
  type SlimePoolData,
  type ToyMeshData,
} from './meshes/SquishyGeometryFactory';
import { VISUAL_PROFILES } from './profiles/VisualProfileRegistry';

interface AddinParticle {
  /** Anchor vertex index in SculptClayEngine, or home (x,z) in SlimeFluidField */
  anchorIdx: number;
  offX: number;
  offY: number;
  offZ: number;
  wx: number;
  wz: number;
  scale: number;
  rx: number;
  ry: number;
  rz: number;
  color: THREE.Color;
}

interface BurstParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  scale: number;
  life: number;
  maxLife: number;
  color: THREE.Color;
}

interface ActivePointerState {
  pointerId: number;
  role: 'toy' | 'orbit';
  mode: 'knead' | 'stretch';
  dragPlane: THREE.Plane;
  lastScreen: THREE.Vector2;
  lastWorld: THREE.Vector3;
  lastTime: number;
  mirrorId: number | null;
}

const ADDIN_COUNT = 84;
const BURST_COUNT = 64;
const MAX_TOUCH_RINGS = 6;

/**
 * Three.js WebGL2 Dual-Engine Studio Renderer:
 * - SculptClayEngine mode: 1:1 direct vertex deformation for Taba Paw, Strawberry, Pudding, Mochi Bun
 * - SlimeFluidField mode: 80x80 glossy viscous fluid heightfield + marbled dye advection pool
 * Full multi-touch (up to 5 simultaneous fingers) + Desktop Symmetric Two-Finger Pinch!
 */
export class SquishyRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(36, 1, 0.1, 45);

  private orbitYaw = 0.0;
  private orbitPitch = 0.74;
  private orbitDist = 7.3;
  private shakeTrauma = 0;

  private ambientLight = new THREE.AmbientLight(0xfff1e6, 0.56);
  private keyLight = new THREE.DirectionalLight(0xfff6ec, 1.78);
  private fillLight = new THREE.DirectionalLight(0xffd6e8, 0.75);
  private rimLight = new THREE.DirectionalLight(0xffc999, 1.25);
  private tableMesh!: THREE.Mesh;
  private dishMesh!: THREE.Mesh;
  private dishRimMesh!: THREE.Mesh;
  private contactShadow!: THREE.Mesh;
  private touchRings: THREE.Mesh[] = [];

  // Active toy meshes (either Sculpt mesh OR Slime Pool mesh)
  private toyMesh: THREE.Mesh | null = null;
  private toyData: ToyMeshData | null = null;
  private slimePoolData: SlimePoolData | null = null;
  private toyMaterial: THREE.MeshPhysicalMaterial | null = null;

  private shellMesh: THREE.Mesh | null = null;
  private shellData: ShellMeshData | null = null;
  private shellMaterial: THREE.MeshPhysicalMaterial | null = null;

  private bagMesh: THREE.Mesh | null = null;
  private bagData: AttachedMeshData | null = null;
  private bagMaterial: THREE.MeshPhysicalMaterial | null = null;

  private defaultFaceTex: THREE.CanvasTexture;
  private customPhotoTex: THREE.Texture | null = null;

  private shardInstanced!: THREE.InstancedMesh;
  private bubbleInstanced!: THREE.InstancedMesh;
  private addinInstanced!: THREE.InstancedMesh;
  private burstInstanced!: THREE.InstancedMesh;
  private addinItems: AddinParticle[] = [];
  private burstItems: BurstParticle[] = [];

  // Optional DEV wireframe / stress heatmap
  debugWireframeEnabled = false;
  debugStressHeatmap = false;

  private raycaster = new THREE.Raycaster();
  private activePointers = new Map<number, ActivePointerState>();
  private tmpMat = new THREE.Matrix4();
  private tmpPos = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();
  private tmpEuler = new THREE.Euler();
  private tmpScale = new THREE.Vector3();
  private tmpColor = new THREE.Color();

  private currentProfileId: VisualProfileId = 'cream_studio';
  private unsubscribers: Array<() => void> = [];
  private fpsAccum = 0;
  private fpsFrames = 0;
  currentFps = 60;

  constructor(
    private container: HTMLElement,
    private engine: GameEngine,
    private onFirstInteract?: () => void,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'squishy-canvas';
    this.container.appendChild(this.renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.scene.environment = pmrem.fromScene(roomEnv, 0.04).texture;
    roomEnv.dispose();
    pmrem.dispose();

    this.defaultFaceTex = createDefaultMochiFaceTexture();

    this.setupLightingAndStage();
    this.setupInstancedPools();
    this.applyVisualProfile(this.engine.settings.visualProfile);
    this.rebuildToyMeshes();
    this.resize();
    this.bindEvents();
    this.bindMultiTouchListeners();
  }

  private setupLightingAndStage(): void {
    this.scene.add(this.ambientLight);

    this.keyLight.position.set(3.2, 6.2, 4.0);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 16;
    const s = 3.6;
    this.keyLight.shadow.camera.left = -s;
    this.keyLight.shadow.camera.right = s;
    this.keyLight.shadow.camera.top = s;
    this.keyLight.shadow.camera.bottom = -s;
    this.keyLight.shadow.bias = -0.0006;
    this.scene.add(this.keyLight);

    this.fillLight.position.set(-4.2, 3.2, 2.5);
    this.scene.add(this.fillLight);

    this.rimLight.position.set(0.5, 2.8, -4.6);
    this.scene.add(this.rimLight);

    const tableGeom = new THREE.CircleGeometry(14, 48);
    tableGeom.rotateX(-Math.PI / 2);
    const tableMat = new THREE.MeshStandardMaterial({
      color: 0xebd4c2,
      roughness: 0.86,
      metalness: 0.0,
    });
    this.tableMesh = new THREE.Mesh(tableGeom, tableMat);
    this.tableMesh.position.y = -0.14;
    this.tableMesh.receiveShadow = true;
    this.scene.add(this.tableMesh);

    const dishGeom = new THREE.CylinderGeometry(2.42, 2.08, 0.14, 56);
    const dishMat = new THREE.MeshPhysicalMaterial({
      color: 0xfffbf6,
      roughness: 0.24,
      clearcoat: 0.72,
      clearcoatRoughness: 0.18,
    });
    this.dishMesh = new THREE.Mesh(dishGeom, dishMat);
    this.dishMesh.position.y = -0.07;
    this.dishMesh.receiveShadow = true;
    this.scene.add(this.dishMesh);

    const rimGeom = new THREE.TorusGeometry(2.4, 0.095, 18, 64);
    rimGeom.rotateX(Math.PI / 2);
    const rimMat = new THREE.MeshPhysicalMaterial({
      color: 0xe4b08e,
      roughness: 0.22,
      clearcoat: 0.85,
    });
    this.dishRimMesh = new THREE.Mesh(rimGeom, rimMat);
    this.dishRimMesh.position.y = 0.03;
    this.scene.add(this.dishRimMesh);

    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 128;
    shadowCanvas.height = 128;
    const sctx = shadowCanvas.getContext('2d')!;
    const grad = sctx.createRadialGradient(64, 64, 8, 64, 64, 60);
    grad.addColorStop(0, 'rgba(72, 38, 46, 0.28)');
    grad.addColorStop(0.55, 'rgba(72, 38, 46, 0.12)');
    grad.addColorStop(1, 'rgba(72, 38, 46, 0)');
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 128, 128);
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);

    const shadowGeom = new THREE.PlaneGeometry(3.4, 3.4);
    shadowGeom.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
    });
    this.contactShadow = new THREE.Mesh(shadowGeom, shadowMat);
    this.contactShadow.position.y = 0.008;
    this.scene.add(this.contactShadow);

    const ringGeom = new THREE.RingGeometry(0.14, 0.22, 28);
    for (let i = 0; i < MAX_TOUCH_RINGS; i++) {
      const ringMat = new THREE.MeshBasicMaterial({
        color: i === 0 ? 0xffffff : 0xffd1e8,
        transparent: true,
        opacity: 0.76,
        side: THREE.DoubleSide,
        depthTest: false,
      });
      const ring = new THREE.Mesh(ringGeom, ringMat);
      ring.visible = false;
      ring.renderOrder = 20;
      this.scene.add(ring);
      this.touchRings.push(ring);
    }
  }

  private setupInstancedPools(): void {
    const shardGeom = new THREE.OctahedronGeometry(1, 0);
    shardGeom.scale(1.25, 0.35, 0.92);
    const shardMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.1,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    });
    this.shardInstanced = new THREE.InstancedMesh(shardGeom, shardMat, 72);
    this.shardInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shardInstanced.castShadow = true;
    this.scene.add(this.shardInstanced);

    const bubbleGeom = new THREE.SphereGeometry(1, 16, 12);
    const bubbleMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.05,
      metalness: 0.05,
      clearcoat: 1.0,
      iridescence: 0.85,
      transparent: true,
      opacity: 0.78,
    });
    this.bubbleInstanced = new THREE.InstancedMesh(bubbleGeom, bubbleMat, 18);
    this.bubbleInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bubbleInstanced.renderOrder = 7;
    this.scene.add(this.bubbleInstanced);

    const addinGeom = new THREE.IcosahedronGeometry(0.055, 0);
    const addinMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.14,
      metalness: 0.32,
      clearcoat: 0.9,
    });
    this.addinInstanced = new THREE.InstancedMesh(addinGeom, addinMat, ADDIN_COUNT);
    this.addinInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.addinInstanced.renderOrder = 6;
    this.scene.add(this.addinInstanced);

    const burstGeom = new THREE.SphereGeometry(0.06, 8, 8);
    const burstMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
    });
    this.burstInstanced = new THREE.InstancedMesh(burstGeom, burstMat, BURST_COUNT);
    this.burstInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.burstInstanced.renderOrder = 12;
    this.scene.add(this.burstInstanced);

    for (let i = 0; i < BURST_COUNT; i++) {
      this.burstItems.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        scale: 0,
        life: 0,
        maxLife: 0.6,
        color: new THREE.Color('#ffffff'),
      });
    }
  }

  private reseedAddins(kind: AddinKind): void {
    this.addinItems = [];
    const palette =
      kind === 'glitter'
        ? ['#fff6c4', '#ffd1eb', '#c8f0ff', '#ffffff']
        : kind === 'pearls'
          ? ['#fff9f2', '#ffe0ee', '#e4dcff', '#d6f5ff']
          : ['#ff6b9d', '#ffd166', '#5ce1e6', '#a0e77d', '#c38fff'];

    const vCount = Math.max(1, this.engine.sculpt.vertexCount);
    const isSlime = this.engine.isSlimeFluidMode();

    for (let i = 0; i < ADDIN_COUNT; i++) {
      const frac = (i + 0.5) / ADDIN_COUNT;
      const angle = i * 2.3999632;
      const r = 0.22 + Math.sqrt(frac) * 1.48;
      // Pick well-distributed interior anchor vertices on sculpt toys
      const anchorIdx = Math.floor(((i * 97 + 13) % vCount));
      const rx = isSlime ? Math.cos(angle) * r : 0;
      const rz = isSlime ? Math.sin(angle) * r : 0;

      // Shrink slightly inward toward toy center so add-ins stay nestled cleanly inside the silicone
      const ax = this.engine.sculpt.restPos[anchorIdx * 3] || 0;
      const ay = this.engine.sculpt.restPos[anchorIdx * 3 + 1] || 0.5;
      const az = this.engine.sculpt.restPos[anchorIdx * 3 + 2] || 0;

      this.addinItems.push({
        anchorIdx,
        offX: -ax * 0.28,
        offY: (0.55 - ay) * 0.25,
        offZ: -az * 0.28,
        wx: rx,
        wz: rz,
        scale: kind === 'pearls' ? 1.55 : kind === 'sprinkles' ? 1.15 : 0.82 + (i % 4) * 0.15,
        rx: (i * 1.3) % (Math.PI * 2),
        ry: (i * 2.1) % (Math.PI * 2),
        rz: (i * 0.7) % (Math.PI * 2),
        color: new THREE.Color(palette[i % palette.length]),
      });
      this.addinInstanced.setColorAt(i, this.addinItems[i].color);
    }
    if (this.addinInstanced.instanceColor) {
      this.addinInstanced.instanceColor.needsUpdate = true;
    }
    this.addinInstanced.visible = kind !== 'none';
  }

  applyVisualProfile(profileId: VisualProfileId): void {
    this.currentProfileId = profileId;
    const p = VISUAL_PROFILES[profileId];
    this.renderer.toneMappingExposure = p.exposure;
    this.scene.fog = new THREE.Fog(p.fogColor, 11, 24);

    this.ambientLight.color.set(p.ambientColor);
    this.ambientLight.intensity = p.ambientIntensity;
    this.keyLight.color.set(p.keyLightColor);
    this.keyLight.intensity = p.keyLightIntensity;
    this.fillLight.color.set(p.fillLightColor);
    this.fillLight.intensity = p.fillLightIntensity;
    this.rimLight.color.set(p.rimLightColor);
    this.rimLight.intensity = p.rimLightIntensity;

    (this.tableMesh.material as THREE.MeshStandardMaterial).color.set(p.tableColor);
    (this.dishMesh.material as THREE.MeshPhysicalMaterial).color.set(p.dishColor);
    (this.dishRimMesh.material as THREE.MeshPhysicalMaterial).color.set(p.dishRimColor);

    document.documentElement.style.setProperty('--bg-top', p.bgTop);
    document.documentElement.style.setProperty('--bg-bottom', p.bgBottom);
    document.documentElement.classList.toggle('theme-dark', p.darkUi);
  }

  setCustomPhoto(dataUrl: string | null): void {
    if (this.customPhotoTex) {
      this.customPhotoTex.dispose();
      this.customPhotoTex = null;
    }
    if (dataUrl) {
      const img = new Image();
      img.onload = () => {
        const tex = new THREE.Texture(img);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        this.customPhotoTex = tex;
        this.updateToyMaterialTexture();
      };
      img.src = dataUrl;
    } else {
      this.updateToyMaterialTexture();
    }
  }

  private updateToyMaterialTexture(): void {
    if (!this.toyMaterial) return;
    const toy = this.engine.getCurrentToy();
    if (toy.shape === 'mochi_bun') {
      this.toyMaterial.map = this.customPhotoTex ?? this.defaultFaceTex;
      this.toyMaterial.vertexColors = !this.customPhotoTex;
      this.toyMaterial.color.set('#ffffff');
    } else {
      this.toyMaterial.map = null;
      this.toyMaterial.vertexColors = true;
    }
    this.toyMaterial.needsUpdate = true;
  }

  rebuildToyMeshes(): void {
    if (this.toyMesh) {
      this.scene.remove(this.toyMesh);
      this.toyData?.geometry.dispose();
      this.slimePoolData?.geometry.dispose();
      this.toyMaterial?.dispose();
    }
    if (this.shellMesh) {
      this.scene.remove(this.shellMesh);
      this.shellData?.geometry.dispose();
      this.shellMaterial?.dispose();
    }
    if (this.bagMesh) {
      this.scene.remove(this.bagMesh);
      this.bagData?.geometry.dispose();
      this.bagMaterial?.dispose();
    }
    this.toyData = null;
    this.slimePoolData = null;
    this.shellData = null;
    this.bagData = null;
    this.shellMesh = null;
    this.bagMesh = null;

    const toy = this.engine.getCurrentToy();
    const glaze = GLAZE_BY_ID[this.engine.diy.colorId];
    const baseHex = glaze ? glaze.baseColor : toy.material.baseColor;
    const accentHex = glaze ? glaze.accentColor : toy.material.accentColor;
    const sssHex = glaze ? glaze.sssColor : toy.material.sssColor;
    const shellHex = glaze ? glaze.shellColor : toy.shellColor;

    if (this.engine.isSlimeFluidMode()) {
      // ENGINE 2: Lush 80x80 Mirror-Glossy Viscous Slime Fluid Pool!
      this.slimePoolData = createSlimePoolData(
        this.engine.slimeField.size,
        this.engine.slimeField.radius,
      );
      this.toyMaterial = new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.05,
        metalness: 0.02,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        sheen: 0.5,
        sheenColor: new THREE.Color(sssHex),
        iridescence: 0.72,
        iridescenceIOR: 1.38,
        transparent: true,
        opacity: 0.9,
      });
      this.toyMesh = new THREE.Mesh(this.slimePoolData.geometry, this.toyMaterial);
      this.toyMesh.castShadow = true;
      this.toyMesh.receiveShadow = true;
      this.toyMesh.renderOrder = 5;
      this.scene.add(this.toyMesh);
    } else {
      // ENGINE 1: 1:1 Direct Viscoplastic Sculpting Mesh!
      this.toyData = createToyMeshData(toy, baseHex, accentHex);
      const posArr = this.toyData.geometry.attributes.position.array as Float32Array;
      const idxAttr = this.toyData.geometry.getIndex();
      this.engine.bindSculptMesh(
        posArr,
        idxAttr ? (idxAttr.array as Uint16Array | Uint32Array) : null,
      );

      const isTranslucent = toy.material.opacity < 0.96 || toy.hasBubbles;
      this.toyMaterial = new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: toy.material.roughness,
        metalness: 0.0,
        clearcoat: toy.material.clearcoat,
        clearcoatRoughness: 0.08,
        sheen: 0.55,
        sheenRoughness: 0.45,
        sheenColor: new THREE.Color(sssHex),
        emissive: new THREE.Color(sssHex),
        emissiveIntensity: 0.025,
        iridescence: 0.14,
        transparent: isTranslucent,
        opacity: isTranslucent ? toy.material.opacity : 1.0,
      });
      this.toyMesh = new THREE.Mesh(this.toyData.geometry, this.toyMaterial);
      this.toyMesh.castShadow = true;
      this.toyMesh.receiveShadow = true;
      this.toyMesh.renderOrder = 5;
      this.updateToyMaterialTexture();
      this.scene.add(this.toyMesh);

      // Glossy Crispy Sugar Shell anchored 1:1 to sculpted vertices
      this.shellData = createShellMeshData(this.toyData, toy, shellHex);
      this.shellMaterial = new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.09,
        metalness: 0.02,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        side: THREE.DoubleSide,
      });
      this.shellMesh = new THREE.Mesh(this.shellData.geometry, this.shellMaterial);
      this.shellMesh.castShadow = true;
      this.shellMesh.visible = this.engine.diy.shellEnabled;
      this.shellMesh.renderOrder = 6;
      this.scene.add(this.shellMesh);

      // Clear Crinkly Taba Plastic Bag anchored 1:1 to sculpted vertices
      this.bagData = createTabaBagData(this.toyData, toy);
      this.bagMaterial = new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        roughness: 0.05,
        metalness: 0.04,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        iridescence: 0.62,
        iridescenceIOR: 1.32,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.bagMesh = new THREE.Mesh(this.bagData.geometry, this.bagMaterial);
      this.bagMesh.visible = this.engine.diy.bagEnabled;
      this.bagMesh.renderOrder = 8;
      this.scene.add(this.bagMesh);
    }

    this.reseedAddins(this.engine.diy.addin);
    this.bubbleInstanced.visible = toy.hasBubbles;
  }

  private bindEvents(): void {
    this.unsubscribers.push(
      this.engine.bus.on('toy:changed', () => {
        this.activePointers.clear();
        this.rebuildToyMeshes();
      }),
      this.engine.bus.on('diy:changed', ({ diy }) => {
        // Avoid wiping sculpted deformation if only holdShape/softness/bag/shell toggled!
        if (this.bagMesh) this.bagMesh.visible = diy.bagEnabled;
        if (this.shellMesh) this.shellMesh.visible = diy.shellEnabled;
        this.addinInstanced.visible = diy.addin !== 'none';
        if (diy.customImageDataUrl !== undefined) {
          this.setCustomPhoto(diy.customImageDataUrl);
        }
      }),
      this.engine.bus.on('shell:recoated', () => {
        if (this.shellMesh) this.shellMesh.visible = true;
      }),
      this.engine.bus.on('settings:changed', ({ settings }) => {
        if (settings.visualProfile !== this.currentProfileId) {
          this.applyVisualProfile(settings.visualProfile);
        }
        this.resize();
      }),
      this.engine.bus.on('shell:shatter', ({ pos, color }) => {
        this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.42);
        this.spawnBurst(pos.x, pos.y, pos.z, color, 8);
      }),
      this.engine.bus.on('bubble:pop', ({ pos }) => {
        this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.16);
        this.spawnBurst(pos.x, pos.y, pos.z, '#e8f8ff', 6);
      }),
    );

    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.resize();
      this.rebuildToyMeshes();
    });
  }

  /** Rebuild colors/addins explicitly when user picks a new glaze swatch or add-in */
  refreshAppearance(): void {
    const prevPos = this.engine.sculpt.pos.length > 0 ? new Float32Array(this.engine.sculpt.pos) : null;
    this.rebuildToyMeshes();
    // Preserve current sculpted deformation across swatch/addin changes!
    if (prevPos && !this.engine.isSlimeFluidMode() && prevPos.length === this.engine.sculpt.pos.length) {
      this.engine.sculpt.pos.set(prevPos);
    }
  }

  private spawnBurst(x: number, y: number, z: number, hex: string, count: number): void {
    let spawned = 0;
    for (const p of this.burstItems) {
      if (p.active) continue;
      p.active = true;
      p.pos.set(x, y, z);
      const a = Math.random() * Math.PI * 2;
      const spd = 1.4 + Math.random() * 2.2;
      p.vel.set(Math.cos(a) * spd, 1.2 + Math.random() * 2.1, Math.sin(a) * spd);
      p.scale = 0.65 + Math.random() * 0.7;
      p.life = 0;
      p.maxLife = 0.45 + Math.random() * 0.3;
      p.color.set(hex);
      spawned++;
      if (spawned >= count) break;
    }
  }

  private bindMultiTouchListeners(): void {
    const dom = this.renderer.domElement;

    // Lock iOS Safari & Android Chrome against multi-touch pinch-zoom / elastic scrolling
    dom.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    const blockGesture = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', blockGesture, { passive: false });
    document.addEventListener('gesturechange', blockGesture, { passive: false });
    document.addEventListener('gestureend', blockGesture, { passive: false });

    const screenToNdc = (clientX: number, clientY: number): THREE.Vector2 => {
      const rect = dom.getBoundingClientRect();
      return new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      );
    };

    const getRaycastHit = (
      ndc: THREE.Vector2,
      fallbackPlane: THREE.Plane,
    ): { point: THREE.Vector3; pushDir: THREE.Vector3; hitMesh: boolean } => {
      this.raycaster.setFromCamera(ndc, this.camera);
      const targets: THREE.Object3D[] = [];
      if (this.shellMesh && this.shellMesh.visible) targets.push(this.shellMesh);
      if (this.toyMesh) targets.push(this.toyMesh);
      const hits = this.raycaster.intersectObjects(targets, false);
      const pushDir = this.raycaster.ray.direction.clone().normalize();
      if (hits.length > 0) {
        return { point: hits[0].point.clone(), pushDir, hitMesh: true };
      }
      const fallback = new THREE.Vector3();
      this.raycaster.ray.intersectPlane(fallbackPlane, fallback);
      return { point: fallback, pushDir, hitMesh: false };
    };

    const computePinchPushDir = (
      worldPos: THREE.Vector3,
      rayDir: THREE.Vector3,
      center: THREE.Vector3,
    ): Vec3 => {
      const toCenter = center.clone().sub(worldPos);
      toCenter.y *= 0.25;
      if (toCenter.lengthSq() > 1e-4) {
        toCenter.normalize();
        const blended = toCenter.multiplyScalar(0.84).addScaledVector(rayDir, 0.22).normalize();
        return { x: blended.x, y: blended.y, z: blended.z };
      }
      return { x: rayDir.x, y: rayDir.y, z: rayDir.z };
    };

    dom.addEventListener('pointerdown', (e) => {
      this.onFirstInteract?.();
      try {
        dom.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failure on synthetic pointers
      }

      const now = performance.now();
      const toy = this.engine.getCurrentToy();
      const defaultPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -toy.physics.bounds.y * 0.72);

      if (this.engine.tool === 'orbit') {
        this.activePointers.set(e.pointerId, {
          pointerId: e.pointerId,
          role: 'orbit',
          mode: 'knead',
          dragPlane: defaultPlane,
          lastScreen: new THREE.Vector2(e.clientX, e.clientY),
          lastWorld: new THREE.Vector3(),
          lastTime: now,
          mirrorId: null,
        });
        return;
      }

      const ndc = screenToNdc(e.clientX, e.clientY);
      const hit = getRaycastHit(ndc, defaultPlane);

      // Horizontal-ish tabletop drag plane for deep sweeping & smearing across the dish!
      const dragPlane =
        this.engine.tool === 'stretch'
          ? new THREE.Plane().setFromNormalAndCoplanarPoint(
              this.camera.getWorldDirection(new THREE.Vector3()).negate(),
              hit.point,
            )
          : new THREE.Plane(new THREE.Vector3(0, 1, 0), -Math.max(0.32, hit.point.y * 0.78));

      const toyCenter = new THREE.Vector3(0, toy.physics.bounds.y * 0.85, 0);
      const nearDish = Math.hypot(hit.point.x, hit.point.z) < 2.28;
      const shouldEngageToy = hit.hitMesh || (this.engine.tool === 'pinch' && nearDish);

      if (!shouldEngageToy) {
        this.activePointers.set(e.pointerId, {
          pointerId: e.pointerId,
          role: 'orbit',
          mode: 'knead',
          dragPlane,
          lastScreen: new THREE.Vector2(e.clientX, e.clientY),
          lastWorld: hit.point.clone(),
          lastTime: now,
          mirrorId: null,
        });
        return;
      }

      const pressure = e.pressure > 0 ? Math.max(0.75, e.pressure) : 0.95;
      const mode: 'knead' | 'stretch' = this.engine.tool === 'stretch' ? 'stretch' : 'knead';
      const useMirrorPinch = this.engine.tool === 'pinch' && this.activePointers.size === 0;
      const mirrorId = useMirrorPinch ? -(e.pointerId + 100) : null;

      this.activePointers.set(e.pointerId, {
        pointerId: e.pointerId,
        role: 'toy',
        mode,
        dragPlane,
        lastScreen: new THREE.Vector2(e.clientX, e.clientY),
        lastWorld: hit.point.clone(),
        lastTime: now,
        mirrorId,
      });

      if (useMirrorPinch && mirrorId !== null) {
        const p1 = hit.point.clone();
        if (Math.hypot(p1.x, p1.z) < 0.45) p1.x = 0.92;
        const p2 = new THREE.Vector3(-p1.x, p1.y, -p1.z);
        const dir1 = computePinchPushDir(p1, hit.pushDir, toyCenter);
        const dir2 = computePinchPushDir(p2, hit.pushDir, toyCenter);
        this.engine.beginFingerContact(
          e.pointerId,
          { x: p1.x, y: p1.y, z: p1.z },
          dir1,
          'knead',
          pressure,
          0.66,
        );
        this.engine.beginFingerContact(
          mirrorId,
          { x: p2.x, y: p2.y, z: p2.z },
          dir2,
          'knead',
          pressure,
          0.66,
        );
      } else {
        this.engine.beginFingerContact(
          e.pointerId,
          { x: hit.point.x, y: hit.point.y, z: hit.point.z },
          { x: hit.pushDir.x, y: hit.pushDir.y, z: hit.pushDir.z },
          mode,
          pressure,
          0.62,
        );
      }
    });

    dom.addEventListener(
      'pointermove',
      (e) => {
        const ptr = this.activePointers.get(e.pointerId);
        if (!ptr) return;
        e.preventDefault();

        const dx = e.clientX - ptr.lastScreen.x;
        const dy = e.clientY - ptr.lastScreen.y;
        ptr.lastScreen.set(e.clientX, e.clientY);

        if (ptr.role === 'orbit') {
          this.orbitYaw -= dx * 0.0085;
          this.orbitPitch = Math.max(0.22, Math.min(1.28, this.orbitPitch + dy * 0.0075));
          return;
        }

        const now = performance.now();
        const dt = Math.max(0.008, (now - ptr.lastTime) / 1000);
        ptr.lastTime = now;

        const ndc = screenToNdc(e.clientX, e.clientY);
        this.raycaster.setFromCamera(ndc, this.camera);
        const rayDir = this.raycaster.ray.direction.clone().normalize();
        const point = new THREE.Vector3();
        // Always intersect smooth drag plane so fingers sink deeply & smear dramatically without stalling on outer surface!
        this.raycaster.ray.intersectPlane(ptr.dragPlane, point);

        const vel = point.clone().sub(ptr.lastWorld).divideScalar(dt);
        if (vel.length() > 7.5) vel.setLength(7.5);
        ptr.lastWorld.copy(point);
        const pressure = e.pressure > 0 ? Math.max(0.75, e.pressure) : 0.95;
        const toy = this.engine.getCurrentToy();
        const toyCenter = new THREE.Vector3(0, toy.physics.bounds.y * 0.85, 0);

        if (ptr.mirrorId !== null) {
          const p1 = point.clone();
          const p2 = new THREE.Vector3(-p1.x, p1.y, -p1.z);
          const dir1 = computePinchPushDir(p1, rayDir, toyCenter);
          const dir2 = computePinchPushDir(p2, rayDir, toyCenter);
          this.engine.moveFingerContact(
            ptr.pointerId,
            { x: p1.x, y: p1.y, z: p1.z },
            dir1,
            { x: vel.x, y: vel.y, z: vel.z },
            pressure,
          );
          this.engine.moveFingerContact(
            ptr.mirrorId,
            { x: p2.x, y: p2.y, z: p2.z },
            dir2,
            { x: -vel.x, y: vel.y, z: -vel.z },
            pressure,
          );
          return;
        }

        let pushDir: Vec3 = { x: rayDir.x, y: rayDir.y, z: rayDir.z };
        const activeToyPointers = Array.from(this.activePointers.values()).filter(
          (p) => p.role === 'toy',
        );
        if (ptr.mode === 'knead' && activeToyPointers.length >= 2) {
          const centroid = new THREE.Vector3();
          for (const tp of activeToyPointers) centroid.add(tp.lastWorld);
          centroid.divideScalar(activeToyPointers.length);
          pushDir = computePinchPushDir(point, rayDir, centroid);
        }

        this.engine.moveFingerContact(
          ptr.pointerId,
          { x: point.x, y: point.y, z: point.z },
          pushDir,
          { x: vel.x, y: vel.y, z: vel.z },
          pressure,
        );
      },
      { passive: false },
    );

    const endPointer = (e: PointerEvent) => {
      const ptr = this.activePointers.get(e.pointerId);
      if (!ptr) return;
      this.activePointers.delete(e.pointerId);
      try {
        dom.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore already-released capture
      }
      if (ptr.role === 'toy') {
        this.engine.endFingerContact(ptr.pointerId);
        if (ptr.mirrorId !== null) {
          this.engine.endFingerContact(ptr.mirrorId);
        }
      }
    };

    dom.addEventListener('pointerup', endPointer);
    dom.addEventListener('pointercancel', endPointer);

    dom.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.orbitDist = Math.max(3.8, Math.min(8.2, this.orbitDist + e.deltaY * 0.003));
      },
      { passive: false },
    );
  }

  resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const budgetDpr = Math.sqrt(2_100_000 / (w * h));
    const maxCap = this.engine.settings.highQuality ? 2 : 1.35;
    const dpr = Math.max(1, Math.min(maxCap, window.devicePixelRatio || 1, budgetDpr));

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;

    const isPortrait = w < h;
    this.camera.fov = isPortrait ? 44 : 36;
    if (isPortrait) {
      this.orbitDist = Math.max(8.0, this.orbitDist);
    }
    this.camera.updateProjectionMatrix();
  }

  render(frameDtSec: number): void {
    this.fpsAccum += frameDtSec;
    this.fpsFrames += 1;
    if (this.fpsAccum >= 0.4) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    this.updateCamera(frameDtSec);

    if (this.engine.isSlimeFluidMode()) {
      this.updateSlimePoolMesh();
    } else {
      this.updateSculptToyMesh();
      if (this.shellMesh?.visible && this.shellData) {
        this.updateCrispyShell();
      }
      if (this.bagMesh?.visible && this.bagData) {
        this.updateAttachedMesh(this.bagData);
      }
    }

    if (this.toyMaterial) {
      this.toyMaterial.wireframe = this.debugWireframeEnabled;
    }

    this.updateContactShadow();
    this.updateTouchRings(this.engine.getActiveFingers());
    this.updateShards();
    this.updateBubbles();
    this.updateAddins(frameDtSec);
    this.updateBursts(frameDtSec);

    this.renderer.render(this.scene, this.camera);
  }

  private updateCamera(dt: number): void {
    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 2.4);
    const shake = this.shakeTrauma * this.shakeTrauma;
    const t = performance.now() * 0.032;
    const sx = shake * Math.sin(t * 1.7) * 0.08;
    const sy = shake * Math.cos(t * 2.3) * 0.08;

    const targetY = 0.34;
    const r = this.orbitDist;
    const cx = Math.sin(this.orbitYaw) * Math.cos(this.orbitPitch) * r + sx;
    const cy = targetY + Math.sin(this.orbitPitch) * r + sy;
    const cz = Math.cos(this.orbitYaw) * Math.cos(this.orbitPitch) * r;
    this.camera.position.set(cx, cy, cz);
    this.camera.lookAt(0, targetY, 0);
  }

  /** Copy 1:1 SculptClayEngine vertex positions straight into the high-res 3D mesh! */
  private updateSculptToyMesh(): void {
    if (!this.toyData) return;
    const posAttr = this.toyData.geometry.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    if (arr.length === this.engine.sculpt.pos.length) {
      arr.set(this.engine.sculpt.pos);
    }
    posAttr.needsUpdate = true;

    if (this.debugStressHeatmap) {
      const colAttr = this.toyData.geometry.attributes.color as THREE.BufferAttribute;
      const stress = this.engine.sculpt.stress;
      for (let i = 0; i < this.toyData.vertexCount; i++) {
        const s = stress[i] || 0;
        colAttr.setXYZ(i, 0.25 + s * 0.75, 0.72 - s * 0.55, 0.9 - s * 0.75);
      }
      colAttr.needsUpdate = true;
    }

    this.toyData.geometry.computeVertexNormals();
  }

  /** Sync 80x80 SlimeFluidField height (with 5-tap glass-smooth filter) & marbled galaxy RGB dye! */
  private updateSlimePoolMesh(): void {
    if (!this.slimePoolData) return;
    const posAttr = this.slimePoolData.geometry.attributes.position as THREE.BufferAttribute;
    const colAttr = this.slimePoolData.geometry.attributes.color as THREE.BufferAttribute;
    const cells = this.slimePoolData.cellIndices;
    const field = this.engine.slimeField;
    const N = field.size;
    const hArr = field.height;

    for (let i = 0; i < this.slimePoolData.vertexCount; i++) {
      const c = cells[i];
      const gx = c % N;
      const gz = (c - gx) / N;
      // 5-tap smooth kernel eliminates steep-groove stair-stepping for mirror-smooth liquid curves!
      let h = hArr[c];
      if (gx > 0 && gx < N - 1 && gz > 0 && gz < N - 1) {
        h = (h * 4 + hArr[c - 1] + hArr[c + 1] + hArr[c - N] + hArr[c + N]) * 0.125;
      }
      posAttr.setY(i, Math.max(0.025, h * 1.15));
      colAttr.setXYZ(i, field.dyeR[c], field.dyeG[c], field.dyeB[c]);
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    this.slimePoolData.geometry.computeVertexNormals();
  }

  private updateAttachedMesh(data: AttachedMeshData): void {
    const posAttr = data.geometry.attributes.position as THREE.BufferAttribute;
    const anchors = data.anchorIds;
    const off = data.restOffsets;
    const src = this.engine.sculpt.pos;

    for (let i = 0; i < data.vertexCount; i++) {
      const a = anchors[i] * 3;
      const o = i * 3;
      posAttr.setXYZ(
        i,
        src[a] + off[o],
        Math.max(0.03, src[a + 1] + off[o + 1]),
        src[a + 2] + off[o + 2],
      );
    }
    posAttr.needsUpdate = true;
    data.geometry.computeVertexNormals();
  }

  private updateCrispyShell(): void {
    if (!this.shellData) return;
    const posAttr = this.shellData.geometry.attributes.position as THREE.BufferAttribute;
    const colAttr = this.shellData.geometry.attributes.color as THREE.BufferAttribute;
    const anchors = this.shellData.anchorIds;
    const off = this.shellData.restOffsets;
    const baseCols = this.shellData.baseColors;
    const plates = this.engine.shell.plates;
    const triPlates = this.shellData.triPlateIds;
    const triSeams = this.shellData.triSeamFactor;
    const src = this.engine.sculpt.pos;

    const triCount = triPlates.length;
    for (let t = 0; t < triCount; t++) {
      const plate = plates[triPlates[t]];
      const i0 = t * 3;
      if (plate.shattered) {
        for (let k = 0; k < 3; k++) posAttr.setXYZ(i0 + k, 0, -5, 0);
        continue;
      }

      // Dramatic frosty-white sugar crack veins along Voronoi boundaries when stressed/cracked!
      const seam = triSeams[t];
      const crackVein = plate.cracked ? seam * 0.85 : plate.stress > 0.12 ? seam * plate.stress * 0.65 : 0;
      const crackBoost = (plate.cracked ? 0.12 : plate.stress * 0.08) + crackVein;
      const crackLift = plate.cracked ? 0.028 : 0;

      for (let k = 0; k < 3; k++) {
        const idx = i0 + k;
        const a = anchors[idx] * 3;
        const o = idx * 3;
        posAttr.setXYZ(
          idx,
          src[a] + off[o] + plate.dir.x * crackLift,
          Math.max(0.04, src[a + 1] + off[o + 1] + plate.dir.y * crackLift),
          src[a + 2] + off[o + 2] + plate.dir.z * crackLift,
        );
        colAttr.setXYZ(
          idx,
          Math.min(1, baseCols[o] + crackBoost),
          Math.min(1, baseCols[o + 1] + crackBoost),
          Math.min(1, baseCols[o + 2] + crackBoost),
        );
      }
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
  }

  private updateTouchRings(fingers: readonly FingerContact[]): void {
    const pulse = 0.92 + Math.sin(performance.now() * 0.016) * 0.12;
    for (let i = 0; i < this.touchRings.length; i++) {
      const ring = this.touchRings[i];
      if (i < fingers.length) {
        const f = fingers[i];
        ring.visible = true;
        ring.position.set(f.pos.x, Math.max(0.18, f.pos.y), f.pos.z);
        ring.lookAt(this.camera.position);
        ring.scale.setScalar(pulse * (f.mode === 'stretch' ? 1.18 : 0.92));
      } else {
        ring.visible = false;
      }
    }
  }

  private updateContactShadow(): void {
    const strain = this.engine.telemetry.strainEnergy;
    const scale = 1.0 + Math.min(0.38, strain * 0.28);
    this.contactShadow.scale.set(scale, scale, 1);
  }

  private updateShards(): void {
    const shards = this.engine.shell.shards;
    for (let i = 0; i < shards.length; i++) {
      const s = shards[i];
      if (!s.active) {
        this.tmpScale.set(0, 0, 0);
        this.tmpMat.compose(this.tmpPos.set(0, -10, 0), this.tmpQuat, this.tmpScale);
        this.shardInstanced.setMatrixAt(i, this.tmpMat);
        continue;
      }
      const fade = 1 - Math.max(0, (s.life - s.maxLife * 0.65) / (s.maxLife * 0.35));
      this.tmpPos.set(s.x, s.y, s.z);
      this.tmpEuler.set(s.rx, s.ry, s.rz);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpScale.setScalar(s.scale * fade);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.shardInstanced.setMatrixAt(i, this.tmpMat);
      this.tmpColor.set(s.color);
      this.shardInstanced.setColorAt(i, this.tmpColor);
    }
    this.shardInstanced.instanceMatrix.needsUpdate = true;
    if (this.shardInstanced.instanceColor) this.shardInstanced.instanceColor.needsUpdate = true;
  }

  private updateBubbles(): void {
    if (!this.bubbleInstanced.visible) return;
    const bubbles = this.engine.bubbles.bubbles;
    for (let i = 0; i < bubbles.length; i++) {
      const b = bubbles[i];
      if (b.popped) {
        this.tmpScale.set(0, 0, 0);
        this.tmpMat.compose(this.tmpPos.set(0, -10, 0), this.tmpQuat, this.tmpScale);
      } else {
        const r = b.radius * (1 + b.stress * 0.38);
        this.tmpPos.set(b.worldPos.x, b.worldPos.y, b.worldPos.z);
        this.tmpQuat.identity();
        this.tmpScale.setScalar(r);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      }
      this.bubbleInstanced.setMatrixAt(i, this.tmpMat);
    }
    this.bubbleInstanced.instanceMatrix.needsUpdate = true;
  }

  private updateAddins(dt: number): void {
    if (!this.addinInstanced.visible) return;
    const isSlime = this.engine.isSlimeFluidMode();
    const kind = this.engine.diy.addin;
    const src = this.engine.sculpt.pos;

    for (let i = 0; i < this.addinItems.length; i++) {
      const a = this.addinItems[i];
      if (isSlime) {
        const vel = this.engine.slimeField.sampleVelocityWorld(a.wx, a.wz);
        a.wx += vel.vx * dt * 0.72;
        a.wz += vel.vz * dt * 0.72;
        const r = Math.hypot(a.wx, a.wz);
        if (r > this.engine.slimeField.radius * 0.88) {
          const s = (this.engine.slimeField.radius * 0.88) / r;
          a.wx *= s;
          a.wz *= s;
        }
        const h = this.engine.slimeField.sampleHeightWorld(a.wx, a.wz);
        this.tmpPos.set(a.wx, Math.max(0.08, h * 0.96), a.wz);
      } else {
        const idx = a.anchorIdx * 3;
        this.tmpPos.set(
          (src[idx] || 0) + a.offX,
          Math.max(0.08, (src[idx + 1] || 0.4) + a.offY),
          (src[idx + 2] || 0) + a.offZ,
        );
      }

      this.tmpEuler.set(a.rx, a.ry, a.rz);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      if (kind === 'sprinkles') {
        this.tmpScale.set(a.scale * 0.55, a.scale * 1.9, a.scale * 0.55);
      } else if (kind === 'glitter') {
        this.tmpScale.set(a.scale * 1.1, a.scale * 0.25, a.scale * 1.1);
      } else {
        this.tmpScale.setScalar(a.scale);
      }
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.addinInstanced.setMatrixAt(i, this.tmpMat);
    }
    this.addinInstanced.instanceMatrix.needsUpdate = true;
  }

  private updateBursts(dt: number): void {
    for (let i = 0; i < this.burstItems.length; i++) {
      const p = this.burstItems[i];
      if (!p.active) {
        this.tmpScale.set(0, 0, 0);
        this.tmpMat.compose(this.tmpPos.set(0, -10, 0), this.tmpQuat, this.tmpScale);
        this.burstInstanced.setMatrixAt(i, this.tmpMat);
        continue;
      }
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.tmpScale.set(0, 0, 0);
        this.tmpMat.compose(this.tmpPos.set(0, -10, 0), this.tmpQuat, this.tmpScale);
        this.burstInstanced.setMatrixAt(i, this.tmpMat);
        continue;
      }
      p.vel.y -= 6.5 * dt;
      p.pos.addScaledVector(p.vel, dt);
      const shrink = 1 - p.life / p.maxLife;
      this.tmpQuat.identity();
      this.tmpScale.setScalar(p.scale * shrink);
      this.tmpMat.compose(p.pos, this.tmpQuat, this.tmpScale);
      this.burstInstanced.setMatrixAt(i, this.tmpMat);
      this.burstInstanced.setColorAt(i, p.color);
    }
    this.burstInstanced.instanceMatrix.needsUpdate = true;
    if (this.burstInstanced.instanceColor) this.burstInstanced.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
    this.defaultFaceTex.dispose();
    this.customPhotoTex?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
