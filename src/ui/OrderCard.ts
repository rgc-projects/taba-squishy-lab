import { POSTCARD_STAMPS } from '../core/data/collection';
import { CRAFT_ORDERS } from '../core/data/orders';
import type { GameEngine } from '../core/GameEngine';
import type { OrderDeliveryResult, PostcardStampId } from '../core/types';
import { button, pressed } from './controls';

export class OrderCard {
  readonly root = document.createElement('section');
  private readonly wish = button('心愿', () => this.select(false));
  private readonly customer = button('委托', () => this.select(true));
  private readonly title = document.createElement('strong');
  private readonly progress = document.createElement('b');
  private readonly track = document.createElement('div');
  private readonly fill = document.createElement('i');
  private readonly quote = document.createElement('p');
  private readonly actions = document.createElement('div');
  private readonly deliver = button('✨ 交付', () => this.submit(), 'primary');
  private readonly requirements = document.createElement('div');
  private readonly client = document.createElement('strong');
  private readonly reward = document.createElement('span');
  private trialGoal?: number;
  private customerMode = false;
  private allDone = false;
  private trialTick = -1;
  private lastWishBarMs = -1000;

  constructor(private engine: GameEngine) {
    this.root.className = 'order-card glass';
    const header = document.createElement('header');
    const tabs = document.createElement('div');
    tabs.className = 'order-tabs';
    tabs.append(this.wish, this.customer);
    this.actions.className = 'delivery-actions';
    const skip = button('↻', () => engine.skipCustomerOrder());
    skip.title = '免费换一单';
    skip.setAttribute('aria-label', skip.title);
    this.deliver.setAttribute('aria-label', '交付作品');
    this.actions.append(this.deliver, skip);
    this.quote.setAttribute('aria-live', 'polite');
    this.reward.className = 'stamp-reward';
    this.reward.textContent = '🎁 奖励限定邮戳';
    header.append(tabs, this.title, this.progress, this.actions);
    this.requirements.className = 'requirements';
    this.track.className = 'track';
    this.track.append(this.fill);
    this.root.append(header, this.quote, this.track, this.requirements);
    this.root.addEventListener('animationend', () => this.root.classList.remove('completed'));

    const { bus } = engine;
    bus.on('order:progress', this.syncWish);
    bus.on('order:completed', () => {
      if (!this.customerMode) this.root.classList.add('completed');
      if (!this.allDone && this.finishedWishes()) {
        this.allDone = true;
        this.select(true);
      }
    });
    bus.on('customer:updated', () => { if (this.customerMode) this.syncCustomer(); });
    bus.on('diy:updated', this.syncPills);
    bus.on('squish:strain', () => {
      if (!this.customerMode) return;
      const goal = this.trialGoal;
      if (goal && this.tick(goal) !== this.trialTick) this.syncPills();
    });
    this.reset();
  }

  private finishedWishes() {
    return CRAFT_ORDERS.every(def => this.engine.progress.completedOrderIds.includes(def.id));
  }

  reset() {
    this.allDone = this.finishedWishes();
    this.select(this.allDone);
  }

  private select(customer: boolean) {
    this.customerMode = customer;
    this.quote.classList.remove('delivery-hint');
    pressed(this.wish, !customer);
    pressed(this.customer, customer);
    this.title.hidden = this.progress.hidden = this.track.hidden = customer;
    this.actions.hidden = this.requirements.hidden = !customer;
    if (customer) this.syncCustomer();
    else this.syncWish();
  }

  private syncWish = () => {
    if (this.customerMode) return;
    const p = this.engine.progress;
    const def = p.getCurrentOrderDef();
    const value = p.activeOrder.progress;
    let force = false;
    if (this.quote.textContent !== def.hint) {
      this.title.textContent = def.title;
      this.quote.textContent = def.hint;
      force = true;
    }
    const text = `${Math.floor(value)} / ${def.targetCount}`;
    if (this.progress.textContent !== text) {
      this.progress.textContent = text;
      force = true;
    }
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    if (force || value === 0 || value >= def.targetCount || now - this.lastWishBarMs >= 100) {
      this.lastWishBarMs = now;
      this.fill.style.transform = `scaleX(${value / def.targetCount})`;
    }
  };

  private submit() {
    if (this.engine.deliverCustomerOrder().accepted) return;
    this.quote.classList.add('delivery-hint');
    this.syncPills();
  }

  private showQuote() {
    const order = this.engine.customerOrders.currentOrder;
    this.quote.classList.remove('delivery-hint');
    this.client.classList.toggle('signature-badge', !!order.isDailySignature);
    this.client.textContent = order.isDailySignature ? '👑 今日招牌 ×1.5' : `${order.avatarEmoji} ${order.customerName}`;
    this.quote.replaceChildren(this.client, ' ');
    if (order.rewardStampId) this.quote.append(this.reward);
    if (order.isDailySignature) this.quote.append(document.createElement('br'), order.customerName + '：');
    this.quote.append(`“${order.quote}”`);
  }

  private syncCustomer() {
    this.showQuote();
    this.requirements.replaceChildren();
    this.syncPills();
  }

  private tick(goal: number) {
    return Math.floor((Math.min(goal, this.engine.currentToySquishSec) + 1e-9) * 10);
  }

  private syncPills = () => {
    if (!this.customerMode) return;
    const { customerOrders, recipe, currentToySquishSec } = this.engine;
    const { criteria, canDeliver } = customerOrders.previewDelivery(recipe, currentToySquishSec);
    this.deliver.classList.toggle('is-muted', !canDeliver);
    if (this.quote.classList.contains('delivery-hint')) {
      if (canDeliver) this.showQuote();
      else {
        const mold = criteria[0];
        const hint = mold.matched ? '再满足 1 项要求就能交付啦~'
          : `先换上「${mold.name}」${criteria.length > 1 ? '，再满足 1 项要求' : '再交付哦'}~`;
        if (this.quote.textContent !== hint) this.quote.textContent = hint;
      }
    }
    const goal = this.trialGoal = customerOrders.currentOrder.requireSquishSec;
    this.trialTick = this.tick(goal ?? 0);
    criteria.forEach(({ label, name, trialSeconds, matched }, i) => {
      let pill = this.requirements.children[i] as HTMLElement | undefined;
      if (!pill) {
        pill = document.createElement('span');
        pill.title = label;
        this.requirements.append(pill);
      }
      const detail = trialSeconds ? `试捏 ${this.trialTick / 10}/${trialSeconds}s` : name;
      const text = (matched ? '✓ ' : '') + detail;
      if (pill.textContent !== text) {
        pill.classList.toggle('matched', matched);
        pill.textContent = text;
      }
    });
  };
}

export function deliveryBanner(result: OrderDeliveryResult, stampId?: PostcardStampId,
  bonus?: { label: string; onClick: (btn: HTMLButtonElement) => void }) {
  const { grade, score, rewardCoins, tipCoins, rewardZen } = result;
  const banner = document.createElement('div');
  banner.className = 'toast glass rating-banner';
  banner.dataset.grade = grade;
  const badge = document.createElement('strong');
  badge.textContent = grade;
  const details = document.createElement('div');
  const payout = document.createElement('p');
  payout.textContent = `🍬 +${rewardCoins}${tipCoins ? '（含小费 ' + tipCoins + '）' : ''} · 🌸 +${rewardZen}`;
  details.append(`✨ 委托完成 · ${score} 分`, payout);
  const stamp = POSTCARD_STAMPS.find(s => s.id === stampId);
  if (stamp) {
    const reward = document.createElement('p');
    reward.textContent = `🎁 获得限定邮戳 · ${stamp.name}`;
    details.append(reward);
  }
  if (bonus) {
    const btn = button(bonus.label, () => bonus.onClick(btn), 'ad-bonus-btn');
    details.append(btn);
  }
  banner.append(badge, details);
  return banner;
}
