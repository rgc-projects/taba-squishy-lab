import type { SeededRng } from '@rgc/game-kit/core';
import {
  ADDIN_BY_ID, ADDIN_CATALOG, FINISH_BY_ID, GLAZE_BY_ID, GLAZE_PALETTES, MATERIAL_FINISHES,
  SHELL_BY_ID, SHELL_STYLES, TOY_BY_ID, TOY_CATALOG,
} from '../data/toys';
import type { EventBus } from '../EventBus';
import type { CustomerOrder, OrderDeliveryResult, SavedRecipe } from '../types';
import type { EconomySystem } from './EconomySystem';

const CUSTOMERS = [
  { customerName: '元气甜品控·小桃', avatarEmoji: '🍑', favorite: 'palette',
    quote: '今天的甜品我来选颜色，摆在书桌上也要甜滋滋的！' },
  { customerName: '深夜助眠党·阿泽', avatarEmoji: '🌙', favorite: 'finish',
    quote: '睡前我习惯捏一小会儿，最挑的就是指尖的触感。' },
  { customerName: '脆皮狂热粉·糯糯', avatarEmoji: '🍫', favorite: 'shell',
    quote: '给我裹一层脆壳吧，咔嚓一下，烦恼就碎掉啦！' },
  { customerName: '极光收藏家·星野', avatarEmoji: '🌌', favorite: 'addin',
    quote: '配料就像夜空里的小星星，每一颗都值得收藏。' },
  { customerName: '软萌解压官·奶昔', avatarEmoji: '🐾', favorite: 'squish',
    quote: '拜托先帮我试捏几秒，我要找一只陪我加班的小搭档。' },
  { customerName: '手作打卡人·柚子', avatarEmoji: '📸', favorite: 'bag',
    quote: '想拍一段开箱视频，记得帮我装进透明袋呀！' },
] as const;

export class CustomerOrderSystem {
  currentOrder: CustomerOrder;
  completedCount = 0;
  private serial = 0;

  constructor(private readonly bus: EventBus, private readonly economy: EconomySystem,
    private readonly rng: SeededRng) {
    this.currentOrder = this.generate();
  }

  hydrate(completedCount: number): void {
    this.completedCount = completedCount;
    this.serial = Math.max(this.serial, completedCount + 1);
    this.skipOrder();
  }

  private generate(): CustomerOrder {
    // The serial includes restored completions, so a returning player gets a different brief.
    const id = `customer-${++this.serial}`, rng = this.rng.fork(id);
    const { favorite, ...customer } = rng.pick(CUSTOMERS.filter(c => c.customerName !== this.currentOrder?.customerName));
    const toys = TOY_CATALOG.filter(t => this.economy.isUnlocked('toy', t.id));
    const palettes = GLAZE_PALETTES.filter(p => this.economy.isUnlocked('palette', p.id));
    const addins = ADDIN_CATALOG.filter(a => a.id !== 'none' && this.economy.isUnlocked('addin', a.id));
    const choices = {
      palette: { requiredPaletteId: rng.pick(palettes).id },
      finish: { requiredFinish: rng.pick(MATERIAL_FINISHES).id },
      addin: { requiredAddin: rng.pick(addins).id },
      bag: { requireBag: true },
      shell: { requireShellStyle: rng.pick(SHELL_STYLES).id },
      squish: { requireSquishSec: rng.pick([1.5, 2, 2.5, 3, 4]) },
    };
    // Every brief has a mold, the customer's favorite detail and 1–5 other requests.
    const remaining = Object.values(choices).filter(option => option !== choices[favorite]);
    const extra = rng.int(1, remaining.length);
    const order: CustomerOrder = {
      id, ...customer, requiredToyId: rng.pick(toys).id, ...choices[favorite],
      baseRewardCoins: 65 + (extra - 1) * 15,
      baseRewardZen: Math.round(18 + (extra - 1) * 17 / 4),
    };
    for (let i = 0; i < extra; i++) {
      const index = rng.int(0, remaining.length - 1);
      Object.assign(order, remaining.splice(index, 1)[0]);
    }
    return order;
  }

  skipOrder(): CustomerOrder {
    this.currentOrder = this.generate();
    this.bus.emit('customer:updated', { order: { ...this.currentOrder } });
    return this.currentOrder;
  }

  // Preview and grading must agree even at a fractional trial-time threshold.
  getCriteria(recipe: SavedRecipe, squishSecOnCurrentToy: number) {
    const { requiredToyId, requiredPaletteId, requiredFinish, requiredAddin,
      requireBag, requireShellStyle, requireSquishSec } = this.currentOrder;
    const criteria: { label: string; name: string; matched: boolean; trialSeconds?: number }[] = [];
    const check = (category: string, name: string, matched: boolean, trialSeconds?: number) => {
      criteria.push({ label: category ? category + ' · ' + name : name, name, matched, trialSeconds });
    };
    check('模具', TOY_BY_ID[requiredToyId].name, recipe.toyId === requiredToyId);
    if (requiredPaletteId) check('配色', GLAZE_BY_ID[requiredPaletteId].name, recipe.paletteId === requiredPaletteId);
    if (requiredFinish) check('触感', FINISH_BY_ID[requiredFinish].name, recipe.finish === requiredFinish);
    if (requiredAddin) check('配料', ADDIN_BY_ID[requiredAddin].name, recipe.addin === requiredAddin);
    if (requireBag !== undefined) check('', requireBag ? '透明袋包装' : '无需包装', recipe.bagEnabled === requireBag);
    if (requireShellStyle) check('脆壳', SHELL_BY_ID[requireShellStyle].name,
      recipe.shellEnabled && recipe.shellStyle === requireShellStyle);
    if (requireSquishSec !== undefined) check('试捏手感', `${requireSquishSec} 秒`,
      squishSecOnCurrentToy >= requireSquishSec - 1e-9, requireSquishSec);
    return criteria;
  }

  evaluateDelivery(recipe: SavedRecipe, squishSecOnCurrentToy: number,
    shellShatteredCount: number): OrderDeliveryResult {
    const order = this.currentOrder;
    const matchedCriteria: string[] = [], missedCriteria: string[] = [];
    for (const { label, matched } of this.getCriteria(recipe, squishSecOnCurrentToy)) {
      (matched ? matchedCriteria : missedCriteria).push(label);
    }
    const score = Math.round(100 * matchedCriteria.length / (matchedCriteria.length + missedCriteria.length));
    const grade = score >= 90 ? 'S' : score >= 65 ? 'A' : 'B';
    // Testing the crunch can earn an extra tip, but an intact shell also qualifies for S.
    const tipCoins = grade === 'S' ? (order.requireShellStyle && shellShatteredCount > 0 ? 15 : 10) : 0;
    const base = order.baseRewardCoins;
    const rewardCoins = grade === 'S' ? Math.round(base * 1.4) + tipCoins : grade === 'A' ? base : Math.round(base * .55);
    const result: OrderDeliveryResult = {
      score, grade, rewardCoins, tipCoins, rewardZen: order.baseRewardZen, matchedCriteria, missedCriteria,
    };
    this.completedCount++;
    this.currentOrder = this.generate();
    this.bus.emit('customer:delivered', { order, result });
    this.bus.emit('customer:updated', { order: { ...this.currentOrder } });
    return result;
  }
}
