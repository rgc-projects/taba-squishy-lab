export type ToyId =
  | 'taba_paw'
  | 'crispy_berry'
  | 'slow_pudding'
  | 'boba_slime'
  | 'custom_bun';

export type ToyShapeKind = 'cat_paw' | 'berry' | 'pudding' | 'slime_blob' | 'mochi_bun';

export type AddinKind = 'none' | 'glitter' | 'pearls' | 'sprinkles';

export type InteractionTool = 'knead' | 'pinch' | 'stretch' | 'orbit';

export interface FingerContact {
  id: number;
  mode: 'knead' | 'stretch';
  pos: Vec3;
  pushDir: Vec3;
  vel: Vec3;
  radius: number;
  pressure: number;
}

export type VisualProfileId = 'cream_studio' | 'sakura_candy' | 'midnight_cozy';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface SoftBodyPreset {
  /** Lower = stiffer, higher = softer/squishier (XPBD compliance) */
  edgeCompliance: number;
  /** Volume conservation compliance (smaller = stronger opposite-side bulge) */
  volumeCompliance: number;
  /** Velocity damping per second (higher = less jiggle, more viscous) */
  damping: number;
  /** Gravity acceleration (negative Y) */
  gravity: number;
  /** 0 = instant rubbery bounce, 0.85 = slow-rise memory foam */
  slowRiseStrength: number;
  /** Time constant in seconds for slow-rise recovery */
  slowRiseRecoverySec: number;
  /** Gentle restoring stiffness toward resting pose */
  shapeStiffness: number;
  /** Bottom tray stickiness (0..1) */
  baseStickiness: number;
  /** Default half-extents of the physics lattice (width, height, depth) */
  bounds: Vec3;
}

export interface ToyMaterialPreset {
  baseColor: string;
  accentColor: string;
  sssColor: string;
  transmission: number;
  roughness: number;
  clearcoat: number;
  ior: number;
  opacity: number;
}

export interface ToyDefinition {
  id: ToyId;
  name: string;
  subtitle: string;
  tag: string;
  shape: ToyShapeKind;
  description: string;
  defaultBag: boolean;
  defaultShell: boolean;
  defaultAddin: AddinKind;
  hasBubbles: boolean;
  unlockCost: number;
  physics: SoftBodyPreset;
  material: ToyMaterialPreset;
  shellColor: string;
  audioProfile: 'silicone' | 'crispy' | 'foam' | 'slime' | 'mochi';
}

export interface GlazeColorPreset {
  id: string;
  name: string;
  baseColor: string;
  accentColor: string;
  sssColor: string;
  shellColor: string;
}

export interface DiyConfig {
  colorId: string;
  bagEnabled: boolean;
  shellEnabled: boolean;
  holdShape: boolean;
  addin: AddinKind;
  softnessBias: number; // -0.5 (firmer) .. +0.5 (softer)
  customImageDataUrl: string | null;
}

export interface CraftOrderDef {
  id: string;
  title: string;
  hint: string;
  targetType: 'squish_time' | 'shell_shatter' | 'bubble_pop' | 'bag_knead' | 'stretch_pull';
  requiredToyId?: ToyId;
  targetCount: number;
  rewardCoins: number;
}

export interface ActiveOrderState {
  defId: string;
  progress: number;
  completed: boolean;
}

export interface ShellPlateState {
  id: number;
  dir: Vec3;
  stress: number; // 0..1
  cracked: boolean;
  shattered: boolean;
}

export interface ShellShardState {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
  scale: number;
  life: number;
  maxLife: number;
  color: string;
}

export interface InternalBubbleState {
  id: number;
  /** Parametric cage coordinates in [0.15, 0.85] */
  u: number;
  v: number;
  w: number;
  radius: number;
  popped: boolean;
  regrowTimer: number;
  worldPos: Vec3;
  stress: number;
}

export interface GameSettings {
  masterVolume: number;
  asmrVolume: number;
  hapticsEnabled: boolean;
  visualProfile: VisualProfileId;
  highQuality: boolean;
  defaultTool: InteractionTool;
}

export interface SaveDataV1 {
  schemaVersion: 1;
  coins: number;
  zenPoints: number;
  zenLevel: number;
  unlockedToyIds: ToyId[];
  stats: {
    totalSquishSec: number;
    totalShellShatters: number;
    totalBubblePops: number;
    totalStretches: number;
    bagKneadSec: number;
  };
  completedOrderIds: string[];
  activeOrderIndex: number;
  selectedToyId: ToyId;
  diy: Omit<DiyConfig, 'customImageDataUrl'>;
  settings: GameSettings;
}

export interface EngineTelemetry {
  strainEnergy: number;
  strainRate: number;
  peakCompression: number;
  isInteracting: boolean;
  activeFingerCount: number;
  contactPos: Vec3;
  shatteredRatio: number;
  remainingBubbles: number;
  activeShards: number;
}
