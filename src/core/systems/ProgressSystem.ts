import { CRAFT_ORDERS } from '../data/orders';
import { EventBus } from '../EventBus';
import type { ActiveOrderState, CraftOrderDef, DiyRecipe, SaveDataV2, ToyId } from '../types';

export function emptyStats(): SaveDataV2['stats'] {
  return { totalSquishSec: 0, totalShellShatters: 0, totalBubblePops: 0,
    totalStretches: 0, bagKneadSec: 0, totalCrafted: 0 };
}

export class ProgressSystem {
  coins = 30;
  zenPoints = 0;
  zenLevel = 1;
  stats = emptyStats();
  completedOrderIds: string[] = [];
  activeOrderIndex = 0;
  activeOrder: ActiveOrderState = { defId: CRAFT_ORDERS[0].id, progress: 0, completed: false };

  constructor(private readonly bus = new EventBus()) {}

  hydrate(save: SaveDataV2): void {
    this.coins = save.coins;
    this.zenPoints = save.zenPoints;
    this.zenLevel = save.zenLevel;
    this.stats = { ...save.stats };
    this.completedOrderIds = [...save.completedOrderIds];
    this.activeOrderIndex = save.activeOrderIndex % CRAFT_ORDERS.length;
    // After a full lap the IDs are history, not completion flags for the next lap.
    const completed = this.completedOrderIds.length < CRAFT_ORDERS.length &&
      this.completedOrderIds.includes(this.getCurrentOrderDef().id);
    this.startOrder(!completed && save.schemaVersion === 3 ? save.activeOrderProgress : 0);
    this.bus.emit('progress:coins', { coins: this.coins, delta: 0 });
    this.publishZen();
  }

  getCurrentOrderDef(): CraftOrderDef {
    return CRAFT_ORDERS[this.activeOrderIndex];
  }

  getZenForNextLevel(level = this.zenLevel): number {
    return 80 + (level - 1) * 45;
  }

  private publishZen(): void {
    this.bus.emit('progress:zen', { zenLevel: this.zenLevel, zenPoints: this.zenPoints });
  }

  private addCoins(delta: number): void {
    this.coins += delta;
    this.bus.emit('progress:coins', { coins: this.coins, delta });
  }

  spendCoins(cost: number): boolean {
    if (!Number.isSafeInteger(cost) || cost <= 0 || cost > this.coins) return false;
    this.addCoins(-cost);
    return true;
  }

  grantCoins(amount: number): void {
    if (Number.isSafeInteger(amount) && amount > 0) this.addCoins(amount);
  }

  grantReward(coins: number, zen: number): void {
    this.grantCoins(coins);
    this.addZen(zen);
  }

  addZen(points: number): void {
    if (!Number.isFinite(points) || points <= 0) return;
    const before = Math.floor(this.zenPoints);
    this.zenPoints += points;
    let leveled = false;
    while (this.zenPoints >= this.getZenForNextLevel()) {
      this.zenPoints -= this.getZenForNextLevel();
      this.zenLevel++;
      leveled = true;
      this.addCoins(15);
      this.bus.emit('progress:level_up', { zenLevel: this.zenLevel, bonusCoins: 15 });
    }
    if (leveled || Math.floor(this.zenPoints) !== before) this.publishZen();
  }

  recordSquish(dt: number, recipe: DiyRecipe, intensity: number, kneading = true): void {
    this.stats.totalSquishSec += dt;
    this.addZen(dt * (6 + 12 * Math.min(1, intensity)));
    if (!kneading) return;
    if (recipe.bagEnabled) this.stats.bagKneadSec += dt;
    const type = this.getCurrentOrderDef().targetType;
    if (type === 'squish_time' || (type === 'bag_knead' && recipe.bagEnabled)
      || (type === 'hold_shape' && recipe.holdShape)) this.advance(type, recipe.toyId, dt);
  }

  recordShellShatter(toy: ToyId): void {
    this.stats.totalShellShatters++;
    this.addCoins(2);
    this.addZen(8);
    this.advance('shell_shatter', toy);
  }

  recordPerfectShatter(bonus: number): void {
    this.addCoins(bonus);
    this.addZen(20);
  }

  recordBubblePop(toy: ToyId): void {
    this.stats.totalBubblePops++;
    this.addCoins(1);
    this.addZen(5);
    this.advance('bubble_pop', toy);
  }

  recordStretchPull(toy: ToyId): void {
    this.stats.totalStretches++;
    this.addZen(6);
    this.advance('stretch_pull', toy);
  }

  recordCraft(toy: ToyId): void {
    this.stats.totalCrafted++;
    this.addCoins(10);
    this.addZen(12);
    this.advance('craft_save', toy);
  }

  private startOrder(savedProgress = 0): void {
    const def = this.getCurrentOrderDef();
    const progress = Number.isFinite(savedProgress) ? Math.max(0, Math.min(def.targetCount, savedProgress)) : 0;
    this.activeOrder = { defId: def.id, progress, completed: false };
    this.bus.emit('order:progress', { def, order: { ...this.activeOrder } });
  }

  private advance(type: CraftOrderDef['targetType'], toy: ToyId, amount = 1): void {
    const def = this.getCurrentOrderDef();
    if (def.targetType !== type || (def.requiredToyId && def.requiredToyId !== toy)
      || this.activeOrder.completed) return;
    const order = this.activeOrder;
    order.progress += amount;
    order.completed = order.progress >= def.targetCount - 1e-9;
    if (order.completed) order.progress = def.targetCount;
    this.bus.emit('order:progress', { def, order: { ...order } });
    if (!order.completed) return;
    if (!this.completedOrderIds.includes(def.id)) this.completedOrderIds.push(def.id);
    this.addCoins(def.rewardCoins);
    this.addZen(def.rewardZen);
    this.bus.emit('order:completed', { def, coins: this.coins });
    this.activeOrderIndex = (this.activeOrderIndex + 1) % CRAFT_ORDERS.length;
    this.startOrder();
  }
}
