import { CRAFT_ORDERS } from '../core/data/orders';
import type { GameEngine } from '../core/GameEngine';
import type { OrderDeliveryResult } from '../core/types';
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
  private readonly requirements = document.createElement('div');
  private readonly client = document.createElement('strong');
  private customerMode = false;
  private allDone = false;
  private trialTick = -1;

  constructor(private engine: GameEngine) {
    this.root.className = 'order-card glass';
    const header = document.createElement('header');
    const tabs = document.createElement('div');
    tabs.className = 'order-tabs';
    tabs.append(this.wish, this.customer);
    this.actions.className = 'delivery-actions';
    const skip = button('↻', () => engine.skipCustomerOrder());
    skip.title = '换一份委托';
    skip.setAttribute('aria-label', skip.title);
    this.actions.append(button('✨ 交付', () => engine.deliverCustomerOrder(), 'primary'), skip);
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
      const goal = engine.customerOrders.currentOrder.requireSquishSec;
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
    if (this.quote.textContent !== def.hint) {
      this.title.textContent = def.title;
      this.quote.textContent = def.hint;
    }
    const text = `${Math.floor(value)} / ${def.targetCount}`;
    if (this.progress.textContent !== text) this.progress.textContent = text;
    this.fill.style.transform = `scaleX(${value / def.targetCount})`;
  };

  private syncCustomer() {
    const order = this.engine.customerOrders.currentOrder;
    this.client.textContent = `${order.avatarEmoji} ${order.customerName}`;
    this.quote.replaceChildren(this.client, ' “' + order.quote + '”');
    this.requirements.replaceChildren();
    this.syncPills();
  }

  private tick(goal: number) {
    return Math.floor((Math.min(goal, this.engine.currentToySquishSec) + 1e-9) * 10);
  }

  private syncPills = () => {
    if (!this.customerMode) return;
    const { customerOrders, recipe, currentToySquishSec } = this.engine;
    const criteria = customerOrders.getCriteria(recipe, currentToySquishSec);
    const goal = customerOrders.currentOrder.requireSquishSec;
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

export function deliveryBanner(result: OrderDeliveryResult) {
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
  banner.append(badge, details);
  return banner;
}
