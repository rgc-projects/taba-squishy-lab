import type { SeededRng } from '@rgc/game-kit/core';
import { POSTCARD_STAMPS } from '../data/collection';
import {
  ADDIN_BY_ID, ADDIN_CATALOG, FINISH_BY_ID, GLAZE_BY_ID, GLAZE_PALETTES, MATERIAL_FINISHES,
  SHELL_BY_ID, SHELL_STYLES, TOY_BY_ID, TOY_CATALOG,
} from '../data/toys';
import type { EventBus } from '../EventBus';
import type { CustomerOrder, OrderDeliveryResult, PostcardStampId, SaveDataV3, SavedRecipe } from '../types';
import { type EconomySystem, localDayKey } from './EconomySystem';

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

// Every menu can be completed with starter ingredients.
const SIGNATURES = [
  { requiredToyId: 'custard_pudding', requiredPaletteId: 'matcha_cream', requiredFinish: 'milky_cream',
    requireShellStyle: 'matcha_choco', quote: '抹茶脆壳下，藏一勺会轻轻晃动的奶香。' },
  { requiredToyId: 'waffle_biscuit', requiredPaletteId: 'caramel_custard', requiredAddin: 'sugar_sprinkles',
    requireShellStyle: 'dark_chocolate', quote: '给黄昏的华夫饼淋上黑巧，再撒一把彩糖。' },
  { requiredToyId: 'crystal_berry', requiredPaletteId: 'peach_sakura', requiredFinish: 'translucent_jelly',
    requireShellStyle: 'amber_tanghulu', quote: '把春日樱花的粉，封进一颗透亮的糖草莓。' },
] as const;

export class CustomerOrderSystem {
  private active: CustomerOrder;
  private day: string;
  dailySignatureClaimedDay: string | null = null;
  unlockedStamps: PostcardStampId[] = [];
  selectedStamp: PostcardStampId = 'none';
  completedCount = 0;
  private serial = 0;

  constructor(private readonly bus: EventBus, private readonly economy: EconomySystem,
    private readonly rng: SeededRng, private readonly now: () => number = Date.now) {
    this.day = localDayKey(now());
    this.active = this.nextOrder();
  }

  hydrate(save: SaveDataV3): void {
    this.completedCount = save.customerCompletedCount;
    this.serial = Math.max(this.serial, this.completedCount + 1);
    this.dailySignatureClaimedDay = save.dailySignatureClaimedDay;
    this.unlockedStamps = [...save.unlockedStamps];
    this.selectedStamp = save.selectedStamp;
    this.day = localDayKey(this.now());
    this.active = this.nextOrder();
    this.publish();
  }

  exportState() {
    return { customerCompletedCount: this.completedCount, dailySignatureClaimedDay: this.dailySignatureClaimedDay,
      unlockedStamps: [...this.unlockedStamps], selectedStamp: this.selectedStamp };
  }

  selectStamp(stampId: PostcardStampId): boolean {
    if (stampId !== 'none' && !this.unlockedStamps.includes(stampId)) return false;
    if (stampId !== this.selectedStamp) {
      this.selectedStamp = stampId;
      this.bus.emit('postcard:stamp', { stampId });
    }
    return true;
  }

  get currentOrder() {
    this.refreshDay();
    return this.active;
  }
  set currentOrder(order: CustomerOrder) { this.active = order; }

  refreshDay() {
    const today = localDayKey(this.now());
    if (this.day === today) return false;
    this.day = today;
    this.active = this.nextOrder();
    this.publish();
    return true;
  }

  private publish() {
    this.bus.emit('customer:updated', { order: { ...this.active } });
  }

  private nextOrder(): CustomerOrder {
    if (this.dailySignatureClaimedDay === this.day) return this.generate();
    const menu = SIGNATURES[Number(this.day.slice(-2)) % SIGNATURES.length];
    const reward = POSTCARD_STAMPS.find(s => !this.unlockedStamps.includes(s.id));
    return { ...menu, id: `signature-${this.day}-${++this.serial}`, isDailySignature: true,
      customerName: '甜品主厨', avatarEmoji: '👑', rewardStampId: reward?.id,
      baseRewardCoins: 80, baseRewardZen: 22 };
  }

  private generate(): CustomerOrder {
    // The serial includes restored completions, so a returning player gets a different brief.
    const id = `customer-${++this.serial}`, rng = this.rng.fork(id);
    const { favorite, ...customer } = rng.pick(CUSTOMERS.filter(c => c.customerName !== this.active?.customerName));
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
    // Defer the VIP until the next fulfillment without spending the day's claim.
    if (!this.refreshDay()) {
      this.active = this.generate();
      this.publish();
    }
    return this.active;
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
    if (requireBag !== undefined) check('', requireBag ? '套上密封袋' : '不套密封袋', recipe.bagEnabled === requireBag);
    if (requireShellStyle) check('脆糖壳', SHELL_BY_ID[requireShellStyle].name,
      recipe.shellEnabled && recipe.shellStyle === requireShellStyle);
    if (requireSquishSec !== undefined) check('试捏手感', `${requireSquishSec} 秒`,
      squishSecOnCurrentToy >= requireSquishSec - 1e-9, requireSquishSec);
    return criteria;
  }

  previewDelivery(recipe: SavedRecipe, squishSec: number) {
    const criteria = this.getCriteria(recipe, squishSec);
    const [mold, ...details] = criteria;
    const canDeliver = mold.matched && (!details.length || details.some(detail => detail.matched));
    return { criteria, canDeliver };
  }

  evaluateDelivery(recipe: SavedRecipe, squishSec: number, shellShatteredCount = 0): OrderDeliveryResult {
    const { criteria, canDeliver } = this.previewDelivery(recipe, squishSec);
    const order = this.active;
    const matchedCriteria: string[] = [], missedCriteria: string[] = [];
    for (const { label, matched } of criteria) {
      (matched ? matchedCriteria : missedCriteria).push(label);
    }
    const score = Math.round(100 * matchedCriteria.length / criteria.length);
    if (!canDeliver) {
      return { accepted: false, grade: 'B', score, rewardCoins: 0, tipCoins: 0, rewardZen: 0,
        matchedCriteria, missedCriteria };
    }
    const grade = score >= 90 ? 'S' : score >= 65 ? 'A' : 'B';
    // Testing the crunch can earn an extra tip, but an intact shell also qualifies for S.
    const tipCoins = grade === 'S' ? (order.requireShellStyle && shellShatteredCount > 0 ? 15 : 10) : 0;
    const scale = (grade === 'S' ? 1 : grade === 'A' ? .85 : .6) * (order.isDailySignature ? 1.5 : 1);
    const result: OrderDeliveryResult = {
      accepted: true, score, grade, tipCoins, matchedCriteria, missedCriteria,
      rewardCoins: Math.round(order.baseRewardCoins * scale) + tipCoins,
      rewardZen: Math.round(order.baseRewardZen * scale),
    };
    if (order.isDailySignature) {
      this.dailySignatureClaimedDay = this.day;
      const stamp = order.rewardStampId;
      if (stamp && stamp !== 'none' && !this.unlockedStamps.includes(stamp)) {
        this.unlockedStamps.push(stamp);
        if (this.selectedStamp === 'none') this.selectedStamp = stamp;
      }
    }
    this.completedCount++;
    this.active = this.nextOrder();
    this.bus.emit('customer:delivered', { order, result });
    this.publish();
    return result;
  }
}
