export type ToyId = 'taba_paw' | 'custard_pudding' | 'crystal_berry' | 'galaxy_slime' | 'cloud_bear' | 'waffle_biscuit';
export type ToyShapeKind = 'cat_paw' | 'pudding' | 'berry' | 'slime_pool' | 'cloud_bear' | 'waffle';
export type MaterialFinishId = 'translucent_jelly' | 'milky_cream' | 'velvet_flocking' | 'memory_foam';
export type AddinKind = 'none' | 'holo_glitter' | 'boba_pearls' | 'sugar_sprinkles' | 'star_charms';
export type InteractionTool = 'knead' | 'pinch' | 'stretch' | 'orbit';
export type VisualProfileId = 'cream_atelier' | 'sakura_patisserie' | 'midnight_lofi';
export type StudioMode = 'play' | 'craft';
export type CraftStep = 'mold' | 'color' | 'addins' | 'package';
export type ShellStyleId = 'dark_chocolate' | 'strawberry_choco' | 'matcha_choco'
  | 'amber_tanghulu' | 'frosted_icing' | 'galaxy_crystal';
export type ShellAudioKind = 'choco' | 'sugar' | 'icing';

export interface ShellStyleDef {
  id: ShellStyleId;
  name: string;
  shortName: string;
  color: string;
  rimColor: string;
  crackColor: string;
  creviceColor: string;
  opacity: number;
  roughness: number;
  clearcoat: number;
  iridescence: number;
  thickness: number;
  translucent: boolean;
  fleckColor: string | null;
  audioKind: ShellAudioKind;
}

export interface Vec3 { x: number; y: number; z: number }

export interface FingerContact {
  id: number;
  mode: 'knead' | 'stretch';
  pos: Vec3;
  pushDir: Vec3;
  vel: Vec3;
  radius: number;
  pressure: number;
}

export interface SoftBodyMaterialParams {
  recoverySec: number;
  wobbleFreq: number; // Hz
  wobbleDamp: number; // exponential decay rate per second
  wobbleAmp: number;
  bulgeFactor: number;
  brushScale: number;
  plasticity: number;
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
  sheen: number;
  defaultFinish: MaterialFinishId;
}

export interface ToyDefinition {
  id: ToyId;
  name: string;
  subtitle: string;
  shape: ToyShapeKind;
  bounds: Vec3; // half extents
  physics: SoftBodyMaterialParams;
  material: ToyMaterialPreset;
  defaultPaletteId: string;
  defaultBag: boolean;
  defaultShell: boolean;
  defaultShellStyle: ShellStyleId;
  defaultAddin: AddinKind;
  hasBubbles: boolean;
  audioProfile: 'silicone' | 'custard' | 'crispy' | 'slime' | 'foam' | 'biscuit';
}

export interface GlazePalette {
  id: string;
  name: string;
  baseColor: string;
  accentColor: string;
  sssColor: string;
  shellColor: string;
}

export interface MaterialFinishDef {
  id: MaterialFinishId;
  name: string;
  transmissionDelta: number;
  roughness: number;
  clearcoat: number;
  sheen: number;
  recoveryMult: number;
  wobbleMult: number;
}

export interface AddinDef {
  id: AddinKind;
  name: string;
  colors: readonly string[];
  count: number;
}

export interface CraftOrderDef {
  id: string;
  title: string;
  hint: string;
  targetType: 'bag_knead' | 'shell_shatter' | 'bubble_pop' | 'stretch_pull' | 'squish_time' | 'craft_save' | 'hold_shape';
  requiredToyId?: ToyId;
  targetCount: number;
  rewardCoins: number;
  rewardZen: number;
}

export interface ActiveOrderState {
  defId: string;
  progress: number;
  completed: boolean;
}

export interface DiyRecipe {
  toyId: ToyId;
  paletteId: string;
  finish: MaterialFinishId;
  addin: AddinKind;
  bagEnabled: boolean;
  shellEnabled: boolean;
  shellStyle: ShellStyleId;
  holdShape: boolean;
  softnessBias: number; // -0.5..0.5
  customImageDataUrl: string | null;
}

export type SavedRecipe = Omit<DiyRecipe, 'customImageDataUrl'>;

export interface ShowcaseCreation {
  id: string;
  name: string;
  createdAt: number;
  squishCount: number;
  thumbnailDataUrl: string | null;
  recipe: SavedRecipe;
}

export type ShellPlateStage = 'intact' | 'cracked' | 'buckled' | 'shattered';

export interface ShellPlateState {
  id: number;
  dir: Vec3;
  stress: number;
  stage: ShellPlateStage;
  readonly cracked: boolean;
  readonly buckled: boolean;
  readonly shattered: boolean;
  sink: number;
  tiltX: number;
  tiltZ: number;
}

export interface ShellShardState {
  active: boolean;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  rx: number; ry: number; rz: number;
  vrx: number; vry: number; vrz: number;
  scale: number;
  life: number;
  maxLife: number;
  color: string;
}

export interface InternalBubbleState {
  id: number;
  u: number; v: number; w: number;
  radius: number;
  popped: boolean;
  regrowTimer: number;
  worldPos: Vec3;
  stress: number;
}

export interface FloatingCharmState {
  x: number; z: number; y: number;
  angle: number;
  angularVel: number;
  kind: 'star' | 'moon' | 'heart';
  colorIndex: number;
  scale: number;
}

export interface GameSettings {
  masterVolume: number;
  asmrVolume: number;
  hapticsEnabled: boolean;
  visualProfile: VisualProfileId;
  highQuality: boolean;
  defaultTool: InteractionTool;
}

export interface SaveDataV2 {
  schemaVersion: 2;
  coins: number;
  zenPoints: number;
  zenLevel: number;
  stats: {
    totalSquishSec: number;
    totalShellShatters: number;
    totalBubblePops: number;
    totalStretches: number;
    bagKneadSec: number;
    totalCrafted: number;
  };
  completedOrderIds: string[];
  activeOrderIndex: number;
  activeRecipe: SavedRecipe;
  showcase: ShowcaseCreation[];
  settings: GameSettings;
}

export interface EngineTelemetry {
  fingerSpeed: number;
  strainEnergy: number;
  strainRate: number;
  peakCompression: number;
  isInteracting: boolean;
  activeFingerCount: number;
  contactPos: Vec3;
  shatteredRatio: number;
  remainingBubbles: number;
  activeShards: number;
  wobbleEnergy: number;
}

export type StepMetrics = Pick<EngineTelemetry,
  'strainEnergy' | 'strainRate' | 'peakCompression' | 'contactPos' | 'wobbleEnergy'>;
