import { CRAFT_ORDERS } from '../data/toys';
import type { EventBus } from '../events/EventBus';
import type { ActiveOrderState, CraftOrderDef, SaveDataV1, ToyId } from '../types';

/**
 * Manages Zen bliss points, squishy coins, and cozy craft orders (zero DOM).
 */
export class CraftProgressSystem {
  coins = 30;
  zenPoints = 0;
  zenLevel = 1;
  completedOrderIds: string[] = [];
  activeOrderIndex = 0;
  activeOrder: ActiveOrderState;
  stats = {
    totalSquishSec: 0,
    totalShellShatters: 0,
    totalBubblePops: 0,
    totalStretches: 0,
    bagKneadSec: 0,
  };

  private zenEmitCooldown = 0;

  constructor() {
    this.activeOrder = {
      defId: CRAFT_ORDERS[0].id,
      progress: 0,
      completed: false,
    };
  }

  hydrate(save: SaveDataV1): void {
    this.coins = save.coins;
    this.zenPoints = save.zenPoints;
    this.zenLevel = save.zenLevel;
    this.completedOrderIds = [...save.completedOrderIds];
    this.activeOrderIndex = save.activeOrderIndex % CRAFT_ORDERS.length;
    this.stats = { ...save.stats };
    const def = this.getCurrentOrderDef();
    this.activeOrder = {
      defId: def.id,
      progress: 0,
      completed: false,
    };
  }

  getCurrentOrderDef(): CraftOrderDef {
    return CRAFT_ORDERS[this.activeOrderIndex % CRAFT_ORDERS.length];
  }

  addZen(points: number, bus: EventBus, forceEmit = false): void {
    if (points <= 0) return;
    this.zenPoints += points;
    const needed = this.getZenForNextLevel(this.zenLevel);
    while (this.zenPoints >= needed) {
      this.zenPoints -= needed;
      this.zenLevel += 1;
      this.coins += 15;
      bus.emit('toast:show', {
        message: `治愈等级 Lv.${this.zenLevel}！获赠 +15 软糖币`,
        tone: 'warm',
      });
      forceEmit = true;
    }
    if (forceEmit || this.zenEmitCooldown <= 0) {
      this.zenEmitCooldown = 0.25;
      bus.emit('zen:updated', {
        zenPoints: Math.floor(this.zenPoints),
        zenLevel: this.zenLevel,
        coins: this.coins,
      });
    }
  }

  getZenForNextLevel(level: number): number {
    return 80 + (level - 1) * 45;
  }

  tick(dt: number): void {
    if (this.zenEmitCooldown > 0) this.zenEmitCooldown -= dt;
  }

  recordSquish(dt: number, toyId: ToyId, bagEnabled: boolean, intensity: number, bus: EventBus): void {
    if (intensity < 0.08) return;
    this.stats.totalSquishSec += dt;
    if (bagEnabled) this.stats.bagKneadSec += dt;
    this.addZen(dt * (6 + intensity * 12), bus);

    const def = this.getCurrentOrderDef();
    if (def.requiredToyId && def.requiredToyId !== toyId) return;
    if (def.targetType === 'squish_time') {
      this.advanceOrder(dt, bus);
    } else if (def.targetType === 'bag_knead' && bagEnabled) {
      this.advanceOrder(dt, bus);
    }
  }

  recordShellShatter(bus: EventBus): void {
    this.stats.totalShellShatters += 1;
    this.coins += 2;
    this.addZen(8, bus, true);
    const def = this.getCurrentOrderDef();
    if (def.targetType === 'shell_shatter') {
      this.advanceOrder(1, bus);
    }
  }

  recordPerfectShatter(bonusCoins: number, bus: EventBus): void {
    this.coins += bonusCoins;
    this.addZen(20, bus, true);
    bus.emit('toast:show', {
      message: `完美破壳！清脆解压 +${bonusCoins} 软糖币`,
      tone: 'success',
    });
  }

  recordBubblePop(bus: EventBus): void {
    this.stats.totalBubblePops += 1;
    this.coins += 1;
    this.addZen(5, bus, true);
    const def = this.getCurrentOrderDef();
    if (def.targetType === 'bubble_pop') {
      this.advanceOrder(1, bus);
    }
  }

  recordStretchPull(bus: EventBus): void {
    this.stats.totalStretches += 1;
    this.addZen(6, bus, true);
    const def = this.getCurrentOrderDef();
    if (def.targetType === 'stretch_pull') {
      this.advanceOrder(1, bus);
    }
  }

  private advanceOrder(delta: number, bus: EventBus): void {
    const def = this.getCurrentOrderDef();
    this.activeOrder.progress = Math.min(def.targetCount, this.activeOrder.progress + delta);
    if (this.activeOrder.progress >= def.targetCount && !this.activeOrder.completed) {
      this.activeOrder.completed = true;
      this.coins += def.rewardCoins;
      if (!this.completedOrderIds.includes(def.id)) {
        this.completedOrderIds.push(def.id);
      }
      bus.emit('order:completed', { def, coins: this.coins });
      bus.emit('toast:show', {
        message: `完成心愿「${def.title}」+${def.rewardCoins} 软糖币`,
        tone: 'success',
      });
      // Rotate smoothly to next order
      this.activeOrderIndex = (this.activeOrderIndex + 1) % CRAFT_ORDERS.length;
      const nextDef = this.getCurrentOrderDef();
      this.activeOrder = {
        defId: nextDef.id,
        progress: 0,
        completed: false,
      };
      bus.emit('order:updated', { order: { ...this.activeOrder }, def: nextDef });
      bus.emit('zen:updated', {
        zenPoints: Math.floor(this.zenPoints),
        zenLevel: this.zenLevel,
        coins: this.coins,
      });
      return;
    }
    bus.emit('order:updated', { order: { ...this.activeOrder }, def });
  }
}
