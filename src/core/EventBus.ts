import type {
  ActiveOrderState, AddinKind, AdPlacement, CraftOrderDef, CraftStep, DishSkinId, DiyRecipe, EngineTelemetry, PostcardStampId,
  GameSettings, InteractionTool, ShowcaseCreation, StudioMode, ToyDefinition, ToyId, Vec3, VisualProfileId,
  CustomerOrder, GachaResult, OrderDeliveryResult, ShellAudioKind, ShellStyleId, ShopItemDef, StampPatternId, TutorialFlags,
} from './types';

interface ShellEvent {
  styleId: ShellStyleId;
  audioKind: ShellAudioKind;
}

interface ShellContact extends ShellEvent {
  plateId: number;
  pos: Vec3;
  intensity: number;
}

interface TouchSound {
  pos: Vec3;
  audioProfile: ToyDefinition['audioProfile'];
  bagEnabled: boolean;
  shellIntact: number;
}

export interface GameEventMap {
  'toy:changed': { toyId: ToyId; bagEnabled?: boolean };
  'mode:changed': { mode: StudioMode };
  'cinema:changed': { enabled: boolean };
  'craft:step_changed': { step: CraftStep };
  'craft:pour_fx': { paletteId: string };
  'craft:pour_state': { active: boolean; progress: number; completed: boolean; paletteId: string };
  'craft:glaze_coat': { styleId: ShellStyleId; freezeSpray: boolean };
  'craft:bag_seal': { progress: number; sealed: boolean };
  'craft:sprinkle_fx': { addin: AddinKind };
  'craft:completed': { creation: ShowcaseCreation };
  'diy:updated': { recipe: DiyRecipe };
  'showcase:updated': { showcase: ShowcaseCreation[] };
  'squish:impulse': TouchSound & { intensity: number; shellContact?: boolean };
  'squish:strain': TouchSound & EngineTelemetry & { addin: AddinKind; tension?: number };
  'squish:release_wobble': TouchSound & {
    stretchAmount: number; wobbleEnergy: number; slowRise?: boolean; partial?: boolean;
    compression?: number; holdSec?: number;
  };
  'bag:crinkle': { pos: Vec3; intensity: number; gesture?: 'contact' | 'drag' | 'turn' };
  'shell:tap': ShellContact;
  'shell:crack': ShellContact;
  'shell:buckle': ShellContact;
  'shell:land': ShellEvent & { pos: Vec3; intensity: number };
  'shell:shatter': ShellEvent & {
    plateId: number;
    pos: Vec3;
    normal: Vec3;
    color: string;
    shatteredCount: number;
    totalPlates: number;
  };
  'shell:perfect_shatter': { bonusCoins: number };
  'shell:reset': ShellEvent & { color: string };
  'bubble:pop': { bubbleId: number; pos: Vec3; intensity: number; remaining: number };
  'bubble:regrow': { bubbleId: number; pos: Vec3 };
  'progress:coins': { coins: number; delta: number };
  'progress:zen': { zenPoints: number; zenLevel: number };
  'progress:level_up': { zenLevel: number; bonusCoins: number };
  'order:progress': { order: ActiveOrderState; def: CraftOrderDef };
  'order:completed': { def: CraftOrderDef; coins: number };
  'shop:unlocked': { item: ShopItemDef };
  'gacha:drawn': GachaResult;
  'daily:claimed': { streak: number; lastClaimDay: string; rewardCoins: number; rewardZen: number };
  'customer:updated': { order: CustomerOrder };
  'customer:delivered': { order: CustomerOrder; result: OrderDeliveryResult };
  'tutorial:updated': { tutorial: TutorialFlags };
  'settings:changed': { settings: GameSettings };
  'profile:changed': { profile: VisualProfileId };
  'dish:changed': { dishSkin: DishSkinId };
  'postcard:stamp': { stampId: PostcardStampId };
  'tool:changed': { tool: InteractionTool };
  'stamp:changed': { pattern: StampPatternId };
  'tool:spoon_hit': {
    pos: Vec3; intensity: number; onShell: boolean; onSlime: boolean; audioProfile: ToyDefinition['audioProfile'];
  };
  'tool:stamp_press': {
    pos: Vec3; pattern: StampPatternId; intensity: number; audioProfile: ToyDefinition['audioProfile'];
  };
  'tool:freeze_spray': { styleId: ShellStyleId; color: string };
  'ad:reward_claimed': { placement: AdPlacement; requestId: string; coins: number; itemKey?: string };
  'ad:trial_state': { active: boolean; itemKey: string; remainingSec: number };
}

type Listener<T> = (payload: T) => void;

export class EventBus {
  private readonly listeners = new Map<keyof GameEventMap, Set<Listener<never>>>();

  on<K extends keyof GameEventMap>(event: K, listener: Listener<GameEventMap[K]>): () => void {
    const set = this.listeners.get(event) ?? new Set<Listener<never>>();
    this.listeners.set(event, set);
    set.add(listener);
    return () => { set.delete(listener); };
  }

  emit<K extends keyof GameEventMap>(event: K, payload: GameEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    // Snapshot so subscriptions made during dispatch start with the next event.
    for (const listener of Array.from(set)) (listener as Listener<GameEventMap[K]>)(payload);
  }

  clear(): void {
    this.listeners.clear();
  }
}
