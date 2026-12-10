import type {
  ActiveOrderState,
  CraftOrderDef,
  DiyConfig,
  GameSettings,
  InteractionTool,
  ToyId,
  Vec3,
} from '../types';

export interface GameEventMap {
  'squish:poke': {
    intensity: number;
    pos: Vec3;
    audioProfile: string;
    bagEnabled: boolean;
    shellIntact: number;
  };
  'squish:strain': {
    strainEnergy: number;
    strainRate: number;
    pos: Vec3;
    bagEnabled: boolean;
    audioProfile: string;
    addin: string;
    shellIntact: number;
    isInteracting: boolean;
  };
  'squish:release': {
    stretchAmount: number;
    pos: Vec3;
    audioProfile: string;
    bagEnabled: boolean;
  };
  'shell:crack': { plateId: number; pos: Vec3; intensity: number };
  'shell:shatter': {
    plateId: number;
    pos: Vec3;
    normal: Vec3;
    color: string;
    shatteredCount: number;
    totalPlates: number;
  };
  'shell:perfect_shatter': { bonusCoins: number };
  'shell:recoated': { color: string };
  'bubble:pop': { bubbleId: number; pos: Vec3; intensity: number; remaining: number };
  'toy:changed': { toyId: ToyId };
  'diy:changed': { diy: DiyConfig };
  'tool:changed': { tool: InteractionTool };
  'order:updated': { order: ActiveOrderState; def: CraftOrderDef };
  'order:completed': { def: CraftOrderDef; coins: number };
  'zen:updated': { zenPoints: number; zenLevel: number; coins: number };
  'settings:changed': { settings: GameSettings };
  'toast:show': { message: string; tone?: 'info' | 'success' | 'warm' };
}

type Listener<T> = (payload: T) => void;

export class EventBus {
  private listeners = new Map<keyof GameEventMap, Set<Listener<unknown>>>();

  on<K extends keyof GameEventMap>(event: K, listener: Listener<GameEventMap[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as Listener<unknown>);
    return () => {
      set?.delete(listener as Listener<unknown>);
    };
  }

  emit<K extends keyof GameEventMap>(event: K, payload: GameEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return;
    for (const listener of set) {
      (listener as Listener<GameEventMap[K]>)(payload);
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
