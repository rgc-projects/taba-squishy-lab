import { GLAZE_BY_ID, TOY_BY_ID } from '../core/data/toys';
import type { GameEngine } from '../core/GameEngine';
import { AD_DAILY_LIMITS, getRequiredUnlockViews } from '../core/systems/AdRewardSystem';
import { BLIND_BOX_COST, DAILY_REWARDS } from '../core/systems/EconomySystem';
import type { AddinKind, DishSkinId, GachaResult, ShopItemDef, ToyId, VisualProfileId } from '../core/types';
import { adOutcomeToast, type RewardedAdClient } from '../platform/RewardedAdService';
import { dishSwatch, paintDishSwatches } from './DishSwatch';
import { VISUAL_PROFILES } from '../render/profiles/VisualProfileRegistry';
import { button, sheet, toyArt } from './controls';

const tabs = [
  ['gacha', '🎲 盲盒机'], ['shop', '🛍️ 工坊商店'], ['daily', '📅 7日签到'],
] as const;
type Tab = typeof tabs[number][0];
const categories = { toy: '限定模具', palette: '限定色釉', addin: '稀有配料', theme: '摄影棚主题', dish: '瓷盘藏品' };

function rarity({ rarity }: ShopItemDef) {
  return `<span class="shop-rarity ${rarity}">${rarity === 'limited' ? '限定' : '稀有'}</span>`;
}

function preview({ category, id }: ShopItemDef) {
  switch (category) {
    case 'toy': return toyArt(TOY_BY_ID[id as ToyId]);
    case 'dish': return dishSwatch(id as DishSkinId);
    case 'palette': {
      const p = GLAZE_BY_ID[id];
      return `<i class="shop-bead" style="--light:${p.sssColor};--base:${p.baseColor};--rim:${p.accentColor}"></i>`;
    }
    case 'theme': {
      const p = VISUAL_PROFILES[id as VisualProfileId];
      return `<i class="shop-studio" style="--dish:${p.dish};--rim:${p.rim};--back:${p.backdrop};--table:${p.table}"></i>`;
    }
    case 'addin': return id === 'gold_leaf' ? '✨' : '🌸';
  }
}

export class ShopGachaModal {
  private readonly dialog: HTMLDialogElement;
  private readonly content: HTMLElement;
  private readonly tabs = new Map<Tab, HTMLButtonElement>();
  private readonly panels = {
    gacha: document.createElement('section'),
    shop: document.createElement('section'),
    daily: document.createElement('section'),
  };
  private readonly balance = document.createElement('strong');
  private readonly collection = document.createElement('span');
  private readonly notice = document.createElement('div');
  private readonly actions = new Map<string, HTMLButtonElement>();
  private readonly trials = new Map<string, HTMLButtonElement>();
  private readonly prize = document.createElement('div');
  private readonly draw = button('', () => this.engine.drawBlindBox(), 'primary');
  private readonly hint = document.createElement('p');
  private readonly freeDraw = button('', () => void this.watchFreeDraw(), 'ad-reward-btn');
  private readonly days = DAILY_REWARDS.map((reward, index) => {
    const day = document.createElement('div');
    day.innerHTML = `<span>第${index + 1}天</span><strong>${reward}🍬</strong>`;
    const status = document.createElement('small');
    day.append(status);
    return { day, status };
  });
  private readonly claim = button('', () => this.engine.claimDailyCheckIn(), 'primary');
  private readonly claimDouble = button('', () => void this.watchDailyDouble(), 'ad-reward-btn');
  private loadingAction: string | null = null;
  private result?: GachaResult;

  constructor(parent: HTMLElement, private engine: GameEngine,
    private ads?: RewardedAdClient, private showToast?: (msg: string) => void) {
    const { dialog, header, content } = sheet(parent, '盲盒店', 'shop-sheet');
    this.dialog = dialog;
    this.content = content;
    const title = document.createElement('h2');
    title.textContent = '盲盒店';
    this.balance.className = 'shop-balance';
    this.collection.className = 'shop-collection';
    header.prepend(title, this.balance, this.collection);
    this.notice.className = 'shop-notice';
    this.notice.setAttribute('role', 'status');
    header.after(this.buildTabs(), this.notice);
    this.prize.className = 'gacha-stage';
    this.prize.setAttribute('aria-live', 'polite');
    this.freeDraw.hidden = true;
    this.panels.gacha.append(this.prize, this.draw, this.freeDraw, this.hint);
    const grid = document.createElement('div');
    grid.className = 'daily-grid';
    grid.append(...this.days.map(({ day }) => day));
    this.panels.daily.innerHTML = `<h2>每日一份甜蜜</h2>
      <p>连续签到 ${DAILY_REWARDS.length} 天，领取 ${DAILY_REWARDS.at(-1)} 糖果币大礼</p>`;
    this.claimDouble.hidden = true;
    this.panels.daily.append(grid, this.claim, this.claimDouble);
    this.buildShop();

    engine.bus.on('progress:coins', () => { if (dialog.open) this.sync(); });
    engine.bus.on('dish:changed', () => { if (dialog.open) this.sync(); });
    engine.bus.on('shop:unlocked', ({ item }) => {
      if (!dialog.open) return;
      this.notice.textContent = `✨ 已解锁「${item.name}」`;
      this.sync();
    });
    engine.bus.on('daily:claimed', ({ rewardCoins, rewardZen }) => {
      if (!dialog.open) return;
      this.notice.textContent = `签到成功 · 🍬 +${rewardCoins}　🌸 Zen +${rewardZen}`;
      this.sync();
    });
    engine.bus.on('gacha:drawn', result => {
      if (!dialog.open) return;
      this.reveal(result);
      this.sync();
      this.prize.querySelector('button')?.focus({ preventScroll: true });
      this.content.scrollTop = 0;
    });
    engine.bus.on('ad:reward_claimed', () => { if (dialog.open) this.sync(); });
    ads?.subscribe(() => { if (dialog.open) this.sync(); });
  }

  open(initialTab: Tab = 'gacha', message = '', dish?: string) {
    this.result = undefined;
    this.select(initialTab);
    this.notice.textContent = message;
    if (!this.dialog.open) this.dialog.showModal();
    this.tabs.get(initialTab)!.focus();
    this.ads?.schedulePreload();
    if (initialTab === 'gacha') this.ads?.trackIntent('gacha_free');
    if (initialTab === 'daily') this.ads?.trackIntent('daily_double');
    if (dish) this.actions.get(`dish:${dish}`)?.parentElement?.scrollIntoView?.({ block: 'center' });
  }

  close() { this.dialog.close(); }
  isOpen() { return this.dialog.open; }

  private buildTabs() {
    const nav = document.createElement('nav');
    nav.className = 'shop-tabs';
    nav.setAttribute('role', 'tablist');
    nav.setAttribute('aria-label', '盲盒店');
    for (const [index, [id, label]] of tabs.entries()) {
      const tab = button(label, () => this.select(id));
      tab.id = 'shop-tab-' + id;
      tab.setAttribute('role', 'tab');
      const panel = this.panels[id];
      panel.id = 'shop-panel-' + id;
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      tab.setAttribute('aria-controls', panel.id);
      tab.onkeydown = event => {
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 :
          event.key === 'ArrowRight' ? index + 1 : event.key === 'ArrowLeft' ? index - 1 : null;
        if (next === null) return;
        event.preventDefault();
        const [target] = tabs[(next + tabs.length) % tabs.length];
        this.select(target);
        this.tabs.get(target)!.focus();
      };
      this.tabs.set(id, tab);
      nav.append(tab);
      this.content.append(panel);
    }
    return nav;
  }

  private select(target: Tab) {
    for (const [id, tab] of this.tabs) {
      tab.setAttribute('aria-selected', String(target === id));
      tab.tabIndex = target === id ? 0 : -1;
      this.panels[id].hidden = target !== id;
    }
    this.notice.textContent = '';
    this.content.scrollTop = 0;
    if (target === 'shop') paintDishSwatches(this.panels.shop, this.engine.settings.visualProfile);
    if (target === 'gacha') this.ads?.trackIntent('gacha_free');
    if (target === 'daily') this.ads?.trackIntent('daily_double');
    this.sync();
  }

  private async watchFreeDraw() {
    if (!this.ads || this.loadingAction) return;
    this.loadingAction = 'gacha_free';
    this.sync();
    try {
      const outcome = await this.ads.watch('gacha_free');
      if (outcome === 'rewarded') {
        const msg = '🎬 免费盲盒已开启！';
        this.notice.textContent = msg;
        this.showToast?.(msg);
      } else {
        const msg = adOutcomeToast(outcome);
        if (msg) this.notice.textContent = msg;
      }
    } finally {
      this.loadingAction = null;
      this.sync();
    }
  }

  private async watchDailyDouble() {
    if (!this.ads || this.loadingAction) return;
    this.loadingAction = 'daily_double';
    this.sync();
    try {
      const outcome = await this.ads.watch('daily_double');
      if (outcome === 'rewarded') {
        const msg = '🎬 双倍签到奖励已到账！';
        this.notice.textContent = msg;
        this.showToast?.(msg);
      } else {
        const msg = adOutcomeToast(outcome);
        if (msg) this.notice.textContent = msg;
      }
    } finally {
      this.loadingAction = null;
      this.sync();
    }
  }

  private async watchTrial(item: ShopItemDef) {
    if (!this.ads || this.loadingAction) return;
    const actionKey = `trial:${item.key}`;
    this.loadingAction = actionKey;
    this.sync();
    try {
      this.ads.trackIntent('recipe_trial', { itemKey: item.key });
      const outcome = await this.ads.watch('recipe_trial', { itemKey: item.key });
      if (outcome === 'rewarded') {
        const unlocked = this.engine.economy.isUnlocked(item.category, item.id);
        if (unlocked) {
          this.close();
          this.showToast?.(`🎉 已永久解锁「${item.name}」并切至手作台！`);
          return;
        }
        const views = this.ads.getTrialProgress(item.key);
        const needed = getRequiredUnlockViews(item.key);
        const left = Math.max(1, needed - views);
        const msg = `🎬 解锁进度 ${views}/${needed} · 再看 ${left} 次即可永久解锁「${item.name}」`;
        this.notice.textContent = msg;
        this.showToast?.(msg);
        return;
      }
      const msg = adOutcomeToast(outcome);
      if (msg) this.notice.textContent = msg;
    } finally {
      this.loadingAction = null;
      this.sync();
    }
  }

  private use({ category, id }: ShopItemDef) {
    const engine = this.engine;
    switch (category) {
      case 'toy':
        if (engine.mode === 'craft') engine.updateRecipe({ toyId: id as ToyId });
        else engine.selectToy(id as ToyId);
        break;
      case 'palette': engine.updateRecipe({ paletteId: id }); break;
      case 'addin': engine.updateRecipe({ addin: id as AddinKind }); break;
      case 'theme': engine.updateSettings({ visualProfile: id as VisualProfileId }); break;
      case 'dish': engine.updateSettings({ dishSkin: id as DishSkinId }); break;
    }
    this.close();
  }

  private buildShop() {
    const items = this.engine.economy.getCatalog().filter(item => item.cost);
    for (const [category, label] of Object.entries(categories)) {
      const heading = document.createElement('h3');
      heading.textContent = label;
      const group = document.createElement('div');
      group.className = 'shop-grid';
      for (const item of items.filter(i => i.category === category)) {
        const card = document.createElement('article');
        card.innerHTML = `<div class="shop-icon" aria-hidden="true">${preview(item)}</div>
          ${rarity(item)}<strong>${item.name}</strong>`;
        const action = button('', () => {
          if (this.engine.economy.isUnlocked(item.category, item.id)) this.use(item);
          else this.engine.buyShopItem(item.category, item.id);
        });
        this.actions.set(item.key, action);
        card.append(action);
        if (item.category === 'toy' || item.category === 'palette' || item.category === 'addin') {
          const trial = button('🎬 看视频解锁', () => void this.watchTrial(item), 'ad-trial-btn');
          trial.hidden = true;
          this.trials.set(item.key, trial);
          card.append(trial);
        }
        group.append(card);
      }
      this.panels.shop.append(heading, group);
    }
  }

  private reveal(result: GachaResult) {
    this.result = result;
    const { item, bonusCoins, bonusZen } = result;
    const card = document.createElement('article');
    card.className = 'gacha-reveal';
    if (item) {
      card.innerHTML = `<div class="shop-icon" aria-hidden="true">${preview(item)}</div>
        <p>${rarity(item)} ${categories[item.category]}</p><h2>${item.name}</h2>`;
      card.append(button(item.category === 'dish' ? '立即换盘' : '立即使用', () => this.use(item)));
    } else {
      card.innerHTML = `<div class="shop-icon" aria-hidden="true">🎊</div>
        <h2>神秘大奖</h2><strong>🍬 +${bonusCoins}　🌸 Zen +${bonusZen}</strong>`;
    }
    this.prize.replaceChildren(card);
    if (item?.category === 'dish') paintDishSwatches(card, this.engine.settings.visualProfile);
  }

  sync() {
    const { economy, progress } = this.engine;
    const items = economy.getCatalog().filter(item => item.cost);
    const owned = items.filter(item => item.unlocked).length;
    const complete = owned === items.length;
    this.balance.textContent = `🍬 ${progress.coins}`;
    this.collection.textContent = `已解锁 ${owned} / ${items.length}`;
    for (const item of items) {
      const action = this.actions.get(item.key)!;
      const active = item.category === 'dish' && item.id === this.engine.settings.dishSkin;
      action.textContent = !item.unlocked ? `🍬 ${item.cost} · 解锁` : item.category !== 'dish'
        ? '已拥有 · 使用' : active ? '使用中' : '立即换盘';
      action.setAttribute('aria-label', `${item.name} ${action.textContent}`);
      action.classList.toggle('owned', item.unlocked);
      action.disabled = item.unlocked ? active : progress.coins < item.cost;
      const trial = this.trials.get(item.key);
      if (trial) {
        const showTrial = !item.unlocked && !!this.ads?.canShow('recipe_trial', { itemKey: item.key });
        trial.hidden = !showTrial;
        if (showTrial) {
          const isThisLoading = this.loadingAction === `trial:${item.key}`;
          const views = this.ads?.getTrialProgress(item.key) ?? 0;
          const needed = getRequiredUnlockViews(item.key);
          trial.disabled = !!this.ads?.busy || this.loadingAction !== null;
          trial.textContent = isThisLoading
            ? '🎬 加载中…'
            : needed <= 1
              ? '🎬 看视频解锁'
              : views >= needed - 1
                ? `🎬 再看1次解锁 (${views}/${needed})`
                : `🎬 看视频解锁 (${views}/${needed})`;
        }
      }
    }

    const prize = this.result?.item;
    if (this.result && !(prize ? economy.isUnlocked(prize.category, prize.id) : complete)) this.result = undefined;
    if (!this.result) {
      this.prize.innerHTML = `<div class="gacha-capsule" aria-hidden="true">★</div>
        <h2>${complete ? '全套集齐！' : '今天会抽到什么？'}</h2>
        <p>${complete ? '继续抽取神秘大奖，获得糖果币与 Zen' : '每次抽到一件未拥有的工坊藏品'}</p>`;
    }
    this.draw.textContent = `✨ ${BLIND_BOX_COST} 糖果币 · ${complete ? '抽神秘大奖' : '抽盲盒（绝不重复）'}`;
    this.draw.disabled = progress.coins < BLIND_BOX_COST;
    const { streak, canClaimToday } = this.engine.getDailyState();
    this.hint.textContent = this.draw.disabled ?
      `还差 ${BLIND_BOX_COST - progress.coins} 糖果币 · ${canClaimToday ? '试试今日签到' : '完成委托赚糖果币'}` : '';
    const canFreeDraw = !!this.ads?.canShow('gacha_free');
    this.freeDraw.hidden = !canFreeDraw;
    if (canFreeDraw) {
      const rem = this.ads?.getRemaining('gacha_free') ?? 0;
      const isLoading = this.loadingAction === 'gacha_free';
      this.freeDraw.disabled = !!this.ads?.busy || this.loadingAction !== null;
      this.freeDraw.textContent = isLoading
        ? '🎬 正在加载视频…'
        : `🎬 看视频免费抽盲盒（今日 ${rem}/${AD_DAILY_LIMITS.gacha_free}）`;
    }
    this.tabs.get('daily')!.classList.toggle('claimable', canClaimToday);
    const claimed = canClaimToday ? streak % DAILY_REWARDS.length : streak;
    const current = canClaimToday ? claimed : claimed - 1;
    this.days.forEach(({ day, status }, index) => {
      day.classList.toggle('collected', index < claimed);
      day.setAttribute('aria-current', index === current ? 'date' : 'false');
      status.textContent = index < claimed ? '✓ 已领' : index === current ? '今天' : '待领取';
    });
    this.claim.textContent = canClaimToday ? '🎁 领取今日签到好礼' : '✓ 今日已领';
    this.claim.disabled = !canClaimToday;
    const canDoubleDaily = canClaimToday && !!this.ads?.canShow('daily_double');
    this.claimDouble.hidden = !canDoubleDaily;
    if (canDoubleDaily) {
      const todayReward = DAILY_REWARDS[claimed] ?? DAILY_REWARDS[0];
      const isLoading = this.loadingAction === 'daily_double';
      this.claimDouble.disabled = !!this.ads?.busy || this.loadingAction !== null;
      this.claimDouble.textContent = isLoading
        ? '🎬 正在加载视频…'
        : `🎬 看视频双倍领取（🍬 +${todayReward * 2}）`;
    }
  }
}
