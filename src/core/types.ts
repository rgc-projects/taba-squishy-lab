export type ToyId = 'taba_paw' | 'custard_pudding' | 'crystal_berry' | 'galaxy_slime' | 'cloud_bear' | 'waffle_biscuit'
  | 'butter_toast' | 'macaron_stack' | 'jelly_bunny';
export type ToyShapeKind = 'cat_paw' | 'pudding' | 'berry' | 'slime_pool' | 'cloud_bear' | 'waffle'
  | 'toast' | 'macaron' | 'bunny';
export type MaterialFinishId = 'translucent_jelly' | 'milky_cream' | 'velvet_flocking' | 'memory_foam';
export type AddinKind = 'none' | 'holo_glitter' | 'boba_pearls' | 'sugar_sprinkles' | 'star_charms'
  | 'gold_leaf' | 'dried_petals';
export type InteractionTool = 'knead' | 'pinch' | 'stretch' | 'spoon' | 'stamp' | 'orbit';
export type StampPatternId = 'heart' | 'paw' | 'star';
export type AmbientPresetId = 'off' | 'rain' | 'cafe_hearth';
export type VisualProfileId = 'cream_atelier' | 'sakura_patisserie' | 'midnight_lofi';
export type DishSkinId = 'ivory_gold' | 'sakura_lace' | 'celadon_crackle' | 'starry_cobalt'
  | 'gingham_picnic' | 'obsidian_gilt';
export type PostcardStampId = 'none' | 'sakura_wax' | 'golden_paw' | 'celadon_seal'
  | 'starlight_ribbon' | 'master_atelier';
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
  tool?: 'knead' | 'stretch' | 'spoon' | 'stamp';
  stampPattern?: StampPatternId;
  pos: Vec3;
  pushDir: Vec3;
  vel: Vec3;
  radius: number;
  pressure: number;
  holdSec?: number;
  shear?: { x: number; z: number };
  anchor?: Vec3;
  peakPull?: number;
  grip?: number;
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
  unlockCost?: number;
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
  unlockCost?: number;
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
  unlockCost?: number;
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

export type UnlockCategory = 'toy' | 'palette' | 'addin' | 'theme' | 'dish';
export type UnlockKey = string;
export type AdPlacement = 'recipe_trial' | 'order_bonus' | 'gacha_topup' | 'gacha_free' | 'daily_double';

export interface AdDailyState {
  dayKey: string;
  recipeTrialCount: number;
  orderBonusCount: number;
  gachaTopupCount: number;
  gachaFreeCount?: number;
  dailyDoubleCount?: number;
  triedKeys: UnlockKey[];
  trialUnlockProgress?: Record<UnlockKey, number>;
  lastShownAt: Partial<Record<AdPlacement, number>>;
  claimedRequestIds: string[];
}

export interface ShopItemDef {
  key: UnlockKey;
  category: UnlockCategory;
  id: string;
  name: string;
  cost: number;
  unlocked: boolean;
  rarity: 'classic' | 'rare' | 'limited';
}

export interface DishSkinDef extends Pick<ShopItemDef, 'name' | 'cost' | 'rarity'> {
  id: DishSkinId;
}

export interface GachaResult {
  item: ShopItemDef | null;
  isDuplicateJackpot: boolean;
  bonusCoins: number;
  bonusZen: number;
}

export interface DailyCheckInState {
  streak: number;
  lastClaimDay: string | null;
  canClaimToday: boolean;
}

export interface TutorialFlags {
  shellHintSeen: boolean;
  gestureHintSeen: boolean;
}

export interface CustomerOrder {
  id: string;
  isDailySignature?: boolean;
  rewardStampId?: PostcardStampId;
  customerName: string;
  avatarEmoji: string;
  quote: string;
  requiredToyId: ToyId;
  requiredPaletteId?: string;
  requiredFinish?: MaterialFinishId;
  requiredAddin?: AddinKind;
  requireBag?: boolean;
  requireShellStyle?: ShellStyleId;
  requireSquishSec?: number;
  baseRewardCoins: number;
  baseRewardZen: number;
}

export interface OrderDeliveryResult {
  accepted: boolean;
  grade: 'S' | 'A' | 'B';
  score: number;
  rewardCoins: number;
  tipCoins: number;
  rewardZen: number;
  matchedCriteria: string[];
  missedCriteria: string[];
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

export interface ShellTuning {
  crackThreshold: number;
  buckleThreshold: number;
  shatterThreshold: number;
  shatterCooldown: number;
  sinkDepth: number;
  shardBounce: number;
  crackWidth: number;
}

export interface ShellPlateState {
  id: number;
  dir: Vec3;
  stress: number;
  stage: ShellPlateStage;
  readonly cracked: boolean;
  readonly buckled: boolean;
  readonly shattered: boolean;
  peel: number;
  sink: number;
  tiltX: number;
  tiltZ: number;
}

export interface ShellShardState {
  active: boolean;
  bounced: boolean;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  rx: number; ry: number; rz: number;
  vrx: number; vry: number; vrz: number;
  scale: number;
  sx: number; sz: number;
  tint: number;
  crumb: boolean;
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
  ambientPreset: AmbientPresetId;
  ambientVolume: number; // 0..1
  hapticsEnabled: boolean;
  visualProfile: VisualProfileId;
  dishSkin: DishSkinId;
  highQuality: boolean;
  defaultTool: InteractionTool;
}

export interface SaveDataV1 {
  schemaVersion: 1;
  selectedToyId?: string;
  coins?: number;
  zenPoints?: number;
  zenLevel?: number;
  stats?: Partial<LegacySaveDataV2['stats']>;
  settings?: Partial<Omit<GameSettings, 'visualProfile'>> & { visualProfile?: string };
  diy?: Partial<Omit<SavedRecipe, 'toyId' | 'addin'>> & { toyId?: string; colorId?: string; addin?: string };
}

export interface LegacySaveDataV2 {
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
  settings: Omit<GameSettings, 'ambientPreset' | 'ambientVolume' | 'dishSkin'> & Partial<GameSettings>;
}

export interface SaveDataV3 extends Omit<LegacySaveDataV2, 'schemaVersion'> {
  schemaVersion: 3;
  activeOrderProgress?: number;
  settings: GameSettings;
  unlockedKeys: UnlockKey[];
  daily: Omit<DailyCheckInState, 'canClaimToday'>;
  customerCompletedCount: number;
  dailySignatureClaimedDay: string | null;
  unlockedStamps: PostcardStampId[];
  selectedStamp: PostcardStampId;
  tutorial: TutorialFlags;
  ads?: AdDailyState;
}

// Existing V2 restore callbacks also receive upgraded snapshots.
export type SaveDataV2 = LegacySaveDataV2 | SaveDataV3;
export type SaveData = SaveDataV1 | LegacySaveDataV2 | SaveDataV3;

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
