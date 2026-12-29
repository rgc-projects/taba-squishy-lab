import type { GameEngine } from '../core/GameEngine';
import { TOY_CATALOG } from '../core/data/toys';
import { AD_ORDER_BONUS_COINS } from '../core/systems/AdRewardSystem';
import { BLIND_BOX_COST } from '../core/systems/EconomySystem';
import { adOutcomeToast, type RewardedAdClient } from '../platform/RewardedAdService';
import {
  ambientPresets, button, pressed, segmentedPicker, shellPicker, shopLock, stampPatterns, tools, toyLabel,
} from './controls';
import { deliveryBanner, OrderCard } from './OrderCard';

interface Actions {
  onToggleCraft(): void;
  onQuickSnapshot(): void;
  onOpenShare(): void;
  onOpenShowcase(): void;
  onOpenSettings(): void;
  onOpenShop(): void;
  onLocked(): void;
  onUserGesture(): void;
  ads?: RewardedAdClient;
}

function actionButton(icon: string, text: string, action: () => void, className = 'glass compact-action', shortLabel = text) {
  const control = button(icon, action, className);
  control.title = text;
  control.dataset.short = shortLabel;
  control.setAttribute('aria-label', text);
  const label = document.createElement('span');
  label.textContent = ' ' + text;
  control.append(label);
  return control;
}

export class HudView {
  readonly root = document.createElement('div');
  private readonly toasts = document.createElement('div');
  private readonly updates: (() => void)[] = [];
  private readonly order: OrderCard;
  private readonly shop: HTMLButtonElement;
  private readonly ambient = button('', () => this.cycleAmbient(), 'glass ambient-toggle');
  private readonly cinema = button('👁️', () => this.setZen(true), 'glass cinema');
  private readonly exit = button('👁️ 退出纯享', () => this.setZen(false), 'glass zen-exit');
  private readonly hint = document.createElement('div');
  private readonly hintText = document.createElement('span');
  private readonly trialPill = document.createElement('div');
  private readonly ads?: RewardedAdClient;
  private trialShownSec = -1;
  private started = false;
  private readonly bottom = document.createElement('div');
  private readonly craft: HTMLButtonElement;
  private readonly zen = document.createElement('strong');
  private readonly coins = document.createElement('strong');
  private readonly count = document.createElement('span');
  private readonly recoat: HTMLButtonElement;

  constructor(parent: HTMLElement, private engine: GameEngine, actions: Actions) {
    this.ads = actions.ads;
    this.root.className = 'hud-layer';
    this.root.inert = true;
    this.exit.hidden = true;
    this.root.addEventListener('click', actions.onUserGesture, true);
    const top = document.createElement('div');
    top.className = 'hud-top';
    const status = document.createElement('div');
    status.className = 'hud-status';
    const wallet = document.createElement('div');
    wallet.className = 'wallet glass';
    wallet.append(this.zen, this.coins);
    this.order = new OrderCard(engine);
    status.append(wallet, this.order.root);
    const nav = document.createElement('nav');
    nav.className = 'hud-actions';
    this.craft = actionButton('🧪', 'DIY工坊', actions.onToggleCraft, 'primary', '工坊');
    this.shop = actionButton('🎁', '盲盒店', actions.onOpenShop, 'glass shop-link', '盲盒');
    const showcase = actionButton('🏺', '展示架', actions.onOpenShowcase, 'glass compact-action', '展示');
    this.count.className = 'count';
    showcase.append(this.count);
    const reset = actionButton('✨', '复原', () => engine.resetShape());
    reset.title = '复原形状 (R)';
    const settings = button('⚙️', actions.onOpenSettings, 'glass');
    settings.dataset.short = '设置';
    settings.setAttribute('aria-label', '设置');
    this.ambient.dataset.short = '白噪';
    this.cinema.title = '纯享模式';
    this.cinema.dataset.short = '纯享';
    this.cinema.setAttribute('aria-label', this.cinema.title);
    nav.append(this.craft, this.shop, actionButton('📸', '收藏', actions.onQuickSnapshot),
      actionButton('💌', '分享', actions.onOpenShare), showcase, reset, this.ambient, this.cinema, settings);
    top.append(status, nav);

    this.bottom.className = 'hud-bottom';
    this.hint.className = 'gesture-hint glass';
    this.trialPill.className = 'trial-pill glass';
    this.trialPill.hidden = true;
    const dismiss = button('✕', () => this.dismissHint(engine.recipe.shellEnabled));
    dismiss.setAttribute('aria-label', '关闭手势提示');
    this.hint.append(this.hintText, dismiss);
    this.root.append(top, this.bottom);
    this.toasts.className = 'toast-host';
    this.toasts.setAttribute('role', 'status');
    parent.append(this.root, this.toasts, this.exit);

    const row = document.createElement('div');
    row.className = 'tool-row';
    const bar = document.createElement('div');
    bar.className = 'tool-bar glass';
    for (const [id, name] of tools) {
      const [icon, label] = name.split(' ');
      const tool = button(icon, () => engine.setTool(id));
      const caption = document.createElement('span');
      caption.textContent = ' ' + label;
      tool.append(caption);
      bar.append(tool);
      this.updates.push(() => pressed(tool, engine.tool === id));
    }

    const toggles = document.createElement('div');
    toggles.className = 'quick-toggles glass';
    for (const [key, name] of [
      ['holdShape', '🧊 定型'], ['bagEnabled', '🛍️ 密封袋'], ['shellEnabled', '🍬 脆糖壳'],
    ] as const) {
      const toggle = button(name, () => engine.updateRecipe({ [key]: !engine.recipe[key] }));
      toggles.append(toggle);
      this.updates.push(() => {
        const active = engine.recipe[key];
        pressed(toggle, active);
        if (key === 'holdShape') {
          toggle.title = active ? '已开启定型（捏完不回弹），点击恢复慢回弹' : '开启定型：捏完不回弹，像黏土一样塑形';
        }
      });
    }
    this.recoat = button('❄️ 急冻厚壳', () => {
      if (engine.triggerFreezeSpray()) this.showToast('❄️ 急冻凝结 · 全新脆皮已就绪');
    }, 'freeze-spray');
    this.recoat.title = '急冻厚壳：瞬间凝结全新脆皮';
    toggles.append(this.recoat);
    row.append(bar, toggles);
    const shelf = document.createElement('div');
    shelf.className = 'toy-dock glass';
    for (const toy of TOY_CATALOG) {
      const item = button('', () => engine.selectToy(toy.id));
      item.innerHTML = toyLabel(toy);
      this.updates.push(shopLock(item, engine, 'toy', toy.id, actions.onLocked));
      item.title = toy.subtitle;
      shelf.append(item);
      this.updates.push(() => {
        const active = toy.id === engine.selectedToyId;
        if (active && item.getAttribute('aria-pressed') !== 'true') {
          shelf.scrollLeft = item.offsetLeft + (item.offsetWidth - shelf.clientWidth) / 2;
        }
        pressed(item, active);
      });
    }
    const flavors = shellPicker(engine, true);
    const stamp = segmentedPicker('印章图案', 'stamp-picker glass', stampPatterns,
      () => engine.stampPattern, id => engine.setStampPattern(id));
    const options = document.createElement('div');
    options.className = 'tool-options';
    options.append(flavors.row, stamp.row);
    this.updates.push(() => {
      flavors.sync();
      stamp.sync();
      stamp.row.hidden = engine.tool !== 'stamp' || engine.isSlimeFluidMode();
      options.hidden = flavors.row.hidden && stamp.row.hidden;
    });
    this.bottom.append(this.trialPill, this.hint, options, row, shelf);

    const { bus } = engine;
    bus.on('mode:changed', this.syncMode);
    bus.on('toy:changed', this.syncTools);
    bus.on('diy:updated', this.syncTools);
    bus.on('tool:changed', this.syncTools);
    bus.on('stamp:changed', stamp.sync);
    bus.on('settings:changed', this.syncAmbient);
    bus.on('progress:coins', this.syncWallet);
    bus.on('progress:coins', this.syncBadge);
    bus.on('shop:unlocked', this.syncCollection);
    bus.on('gacha:drawn', this.syncCollection);
    bus.on('daily:claimed', this.syncBadge);
    bus.on('tutorial:updated', this.syncHint);
    bus.on('diy:updated', this.syncHint);
    for (const event of ['squish:impulse', 'tool:spoon_hit', 'tool:stamp_press'] as const) {
      bus.on(event, () => this.dismissHint(false));
    }
    bus.on('shell:crack', () => this.dismissHint(true));
    bus.on('shell:shatter', () => this.dismissHint(true));
    bus.on('progress:zen', this.syncWallet);
    bus.on('progress:level_up', ({ zenLevel, bonusCoins }) =>
      this.showToast(`🌸 Zen 等级升至 Lv.${zenLevel} · 🍬 +${bonusCoins}`));
    bus.on('customer:delivered', ({ order, result }) => this.showDelivery(order.id, result, order.rewardStampId));
    bus.on('ad:trial_state', () => {
      this.syncTrial(true);
    });
    bus.on('squish:strain', () => this.syncTrial(false));
    bus.on('order:completed', ({ def }) => {
      this.showToast(`✓ ${def.title} · 🍬 +${def.rewardCoins}`);
    });
    bus.on('showcase:updated', ({ showcase }) => this.syncCount(showcase.length));
    bus.on('shell:shatter', this.syncShell);
    bus.on('shell:reset', this.syncShell);
    bus.on('shell:perfect_shatter', ({ bonusCoins }) =>
      this.showToast(`🍬 完美破壳 · 糖果币 +${bonusCoins}`));
    bus.on('craft:completed', ({ creation }) => this.showToast(`✨ ${creation.name} 已收入展示架`));
    this.ads?.subscribe(() => this.syncCollection());
    this.syncAll();
  }

  start() {
    this.started = true;
    this.root.inert = false;
    this.syncHint();
  }

  get isZen() { return !this.exit.hidden; }

  setZen(enabled: boolean) {
    if (!this.started || this.isZen === enabled) return;
    this.exit.hidden = !enabled;
    this.root.inert = enabled;
    if (enabled) document.documentElement.dataset.zen = 'on';
    else delete document.documentElement.dataset.zen;
    this.toasts.replaceChildren();
    this.syncHint();
    this.engine.bus.emit('cinema:changed', { enabled });
    (enabled ? this.exit : this.cinema).focus({ preventScroll: true });
  }

  private dismissHint(shell: boolean) {
    if (this.hint.hidden || shell !== this.engine.recipe.shellEnabled) return;
    this.engine.markTutorialSeen(shell ? 'shellHintSeen' : 'gestureHintSeen');
  }

  private syncHint = () => {
    const { recipe, tutorial, mode } = this.engine;
    const seen = recipe.shellEnabled ? tutorial.shellHintSeen : tutorial.gestureHintSeen;
    this.hint.hidden = !this.started || seen || this.isZen || mode === 'craft';
    if (!this.hint.hidden) this.hintText.textContent = recipe.shellEnabled
      ? '🍫 连敲或按住 0.5s 咔嚓破壳 · 勺子也能敲碎'
      : '✨ 单指或多指直接揉捏对捏，或切换拉扯，感受慢回弹与密封袋脆响';
  };

  private syncMode = () => {
    const craft = this.engine.mode === 'craft';
    this.bottom.inert = craft;
    this.bottom.classList.toggle('is-hidden', craft);
    pressed(this.craft, craft);
    this.syncHint();
    this.syncTools();
  };

  private syncShell = () => {
    this.recoat.hidden = this.engine.isSlimeFluidMode();
    this.recoat.classList.toggle('is-ready', this.engine.recipe.shellEnabled && this.engine.shell.getShatteredRatio() > 0);
  };

  private cycleAmbient() {
    const current = ambientPresets.findIndex(([id]) => id === this.engine.settings.ambientPreset);
    const [next] = ambientPresets[(current + 1) % ambientPresets.length];
    this.engine.updateSettings({ ambientPreset: next });
    this.showToast({
      rain: '🌧️ 环境白噪音：窗外细雨', cafe_hearth: '🔥 环境白噪音：温暖壁炉', off: '🔇 已关闭环境白噪音',
    }[next]);
  }

  private syncAmbient = () => {
    const preset = this.engine.settings.ambientPreset;
    const [, label] = ambientPresets.find(([id]) => id === preset)!;
    const [icon, name] = label.split(' ');
    this.ambient.textContent = preset === 'off' ? '☁️' : icon;
    this.ambient.title = '切换环境白噪音 · 当前' + name;
    this.ambient.setAttribute('aria-label', this.ambient.title);
    pressed(this.ambient, preset !== 'off');
  };

  private syncTools = () => {
    this.updates.forEach(update => update());
    this.syncShell();
  };

  private syncWallet = () => {
    const p = this.engine.progress;
    this.zen.textContent = `🌸 Zen Lv.${p.zenLevel}`;
    this.zen.title = `${Math.floor(p.zenPoints)} / ${p.getZenForNextLevel()}`;
    this.coins.textContent = `🍬 ${p.coins}`;
  };

  syncBadge = () => {
    const { progress, economy } = this.engine;
    const daily = this.engine.getDailyState().canClaimToday;
    const draw = progress.coins >= BLIND_BOX_COST && economy.hasBlindBoxPrizes;
    this.shop.classList.toggle('has-badge', daily || draw);
    this.shop.title = daily ? '今日签到好礼待领取' : draw ? '可以抽盲盒啦' : '盲盒店';
  };

  private syncCollection = () => {
    this.syncBadge();
    this.syncTools();
  };

  private syncCount(count: number) {
    this.count.textContent = String(count);
  }

  syncAll(): void {
    this.syncMode();
    this.syncAmbient();
    this.syncWallet();
    this.syncBadge();
    this.order.reset();
    this.syncCount(this.engine.showcase.length);
  }

  private syncTrial(force: boolean) {
    const trial = this.engine.adRewards.activeTrial;
    if (!trial) {
      this.trialPill.hidden = true;
      this.trialShownSec = -1;
      return;
    }
    if (trial.remainingSec <= 0) {
      if (!force && this.trialShownSec === 0) return;
      this.trialShownSec = 0;
      this.trialPill.hidden = false;
      this.trialPill.textContent = '✨ 本局免费畅玩中（切款后复原）';
      return;
    }
    const sec = Math.ceil(trial.remainingSec);
    if (!force && sec === this.trialShownSec) return;
    this.trialShownSec = sec;
    this.trialPill.hidden = false;
    this.trialPill.textContent = `⏳ 免费试捏中 · ${sec}s`;
  }

  private showDelivery(orderId: string, result: Parameters<typeof deliveryBanner>[0], stampId?: Parameters<typeof deliveryBanner>[1]) {
    const ads = this.ads;
    const canBonus = !!ads && ads.canShow('order_bonus', { orderId });
    if (canBonus) ads.trackIntent('order_bonus', { orderId });
    const label = `🎬 额外 +${AD_ORDER_BONUS_COINS}🍬`;
    let timer = 0;
    const banner = deliveryBanner(result, stampId, canBonus ? {
      label,
      onClick: btn => {
        window.clearTimeout(timer);
        btn.disabled = true;
        btn.textContent = '🎬 加载中…';
        void ads.watch('order_bonus', { orderId }).then(outcome => {
          if (outcome === 'rewarded') {
            banner.remove();
            this.showToast(`🎬 额外小费到账 · 糖果币 +${AD_ORDER_BONUS_COINS}`);
          } else {
            btn.disabled = false;
            btn.textContent = label;
            timer = window.setTimeout(() => banner.remove(), 10000);
            const msg = adOutcomeToast(outcome);
            if (msg) this.showToast(msg);
          }
        });
      },
    } : undefined);
    // A regular toast fades to zero opacity after 2.6s, even while a video is playing.
    if (canBonus) banner.classList.add('has-bonus');
    timer = this.notify(banner, canBonus ? 10000 : 2600);
  }

  showToast(msg: string): void {
    const toast = document.createElement('div');
    toast.className = 'toast glass';
    toast.textContent = msg;
    this.notify(toast);
  }

  private notify(toast: HTMLElement, durationMs = 2600): number {
    if (this.isZen) return 0;
    if (this.toasts.childElementCount >= 3) {
      const oldest = Array.from(this.toasts.children).find(node => !node.classList.contains('has-bonus'));
      (oldest ?? this.toasts.firstElementChild)?.remove();
    }
    this.toasts.append(toast);
    return window.setTimeout(() => toast.remove(), durationMs);
  }
}
