import type { GameEngine } from '../core/GameEngine';
import { CRAFT_ORDERS } from '../core/data/orders';
import { TOY_CATALOG, TOY_BY_ID, GLAZE_BY_ID, FINISH_BY_ID, SHELL_BY_ID } from '../core/data/toys';
import { SHOWCASE_LIMIT } from '../core/systems/CraftWorkshopSystem';
import type { ShowcaseCreation } from '../core/types';
import { button, pressed, sheet, shopLock, toyArt } from './controls';

type Tab = 'showcase' | 'codex';

export class ShowcaseModal {
  private readonly dialog: HTMLDialogElement;
  private readonly content: HTMLElement;
  private readonly gallery = button('作品展示架', () => this.select('showcase'));
  private readonly codex = button('工坊图鉴', () => this.select('codex'));
  private tab: Tab = 'showcase';

  constructor(parent: HTMLElement, private engine: GameEngine, private onLocked: () => void,
    private onShare?: (item: ShowcaseCreation) => void, private onOpenRedeem?: () => void) {
    const { dialog, header, content } = sheet(parent, '作品展示架与工坊图鉴', 'showcase-sheet');
    this.dialog = dialog;
    this.content = content;
    header.prepend(this.gallery, this.codex);
    engine.bus.on('showcase:updated', () => {
      if (dialog.open && this.tab === 'showcase') this.renderGallery();
    });
  }

  open(tab: Tab = 'showcase') {
    this.select(tab);
    this.dialog.showModal();
  }

  close() { this.dialog.close(); }
  isOpen() { return this.dialog.open; }

  private select(tab: Tab) {
    this.tab = tab;
    pressed(this.gallery, tab === 'showcase');
    pressed(this.codex, tab === 'codex');
    if (tab === 'showcase') this.renderGallery();
    else this.renderCodex();
    this.content.scrollTop = 0;
  }

  private renderGallery() {
    const creations = this.engine.showcase;
    const redeem = button('🎁 兑换好友口令', () => {
      this.close();
      this.onOpenRedeem?.();
    }, 'gallery-redeem');
    redeem.hidden = !this.onOpenRedeem;
    if (!creations.length) {
      const shelf = document.createElement('section');
      shelf.className = 'empty-shelf';
      shelf.innerHTML = `${toyArt(this.engine.getCurrentToy())}
        <h2>展示架还空着</h2>
        <p>试试「收藏」手中的捏捏，或去工坊做一件新作品。</p>`;
      shelf.append(button('🧪 进入 DIY工坊', () => {
        this.close();
        if (this.engine.mode !== 'craft') this.engine.enterCraftMode();
      }, 'primary'), redeem);
      this.content.replaceChildren(shelf);
      return;
    }
    const grid = document.createElement('div');
    grid.className = 'creation-grid';
    for (const creation of creations) grid.append(this.card(creation));
    const count = document.createElement('p');
    count.textContent = `已收藏 ${creations.length} / ${SHOWCASE_LIMIT} 件 · 满架后将替换最早的作品`;
    const bar = document.createElement('div');
    bar.className = 'gallery-bar';
    bar.append(count, redeem);
    this.content.replaceChildren(bar, grid);
  }

  private card(item: ShowcaseCreation) {
    const { recipe, id, thumbnailDataUrl } = item;
    const toy = TOY_BY_ID[recipe.toyId];
    const card = document.createElement('article');
    card.className = 'creation-card';
    const preview = document.createElement('div');
    preview.className = 'thumbnail';
    preview.innerHTML = toyArt(toy);
    if (thumbnailDataUrl) {
      const img = new Image();
      img.alt = item.name;
      img.loading = 'lazy';
      img.onerror = () => img.remove();
      img.src = thumbnailDataUrl;
      preview.append(img);
    }
    const title = document.createElement('h3');
    title.textContent = item.name;
    title.title = item.name;
    const tags = document.createElement('div');
    tags.className = 'recipe-tags';
    function addTag(label: string) {
      const tag = document.createElement('span');
      tag.textContent = label;
      tags.append(tag);
      return tag;
    }
    addTag(toy.name);
    addTag(GLAZE_BY_ID[recipe.paletteId].name);
    addTag(FINISH_BY_ID[recipe.finish].name);
    addTag(`揉捏 ${item.squishCount} 次`);
    if (recipe.shellEnabled) addTag(SHELL_BY_ID[recipe.shellStyle].name).className = 'shell-tag';
    const load = button('取出揉捏', () => {
      if (this.engine.loadShowcaseCreation(id)) this.close();
      else if (!this.engine.economy.canUseRecipe(recipe, this.engine.sandboxMode)) this.visitShop();
    }, 'primary');
    const actions = document.createElement('div');
    actions.className = 'card-actions';
    const rename = button('重命名', () => {
      const form = document.createElement('form');
      const input = document.createElement('input');
      input.setAttribute('aria-label', '作品名称');
      input.maxLength = 24;
      input.required = true;
      input.value = item.name;
      const save = button('保存', () => form.requestSubmit());
      const cancel = button('取消', () => {
        form.replaceWith(title);
        actions.hidden = false;
        rename.focus();
      });
      form.onsubmit = event => {
        event.preventDefault();
        if (!input.value.trim()) return input.focus();
        this.engine.renameShowcaseCreation(id, input.value);
      };
      form.append(input, save, cancel);
      actions.hidden = true;
      title.replaceWith(form);
      input.select();
    });
    const postcard = button('💌 明信片', () => {
      this.close();
      this.onShare?.(item);
    }, 'gallery-postcard');
    const remove = button('删除', () => {
      actions.replaceChildren(
        button('确认删除', () => this.engine.deleteShowcaseCreation(id), 'danger'),
        button('取消', restoreActions),
      );
    }, 'danger');
    const restoreActions = () => {
      actions.replaceChildren(rename, remove);
      if (this.onShare) actions.prepend(postcard);
    };
    restoreActions();
    card.append(preview, title, tags, load, actions);
    return card;
  }

  private visitShop = () => {
    this.close();
    this.onLocked();
  };

  private renderCodex() {
    const { stats, completedOrderIds } = this.engine.progress;
    const metrics = [
      ['总揉捏', Math.floor(stats.totalSquishSec) + ' 秒'], ['碎糖壳', stats.totalShellShatters],
      ['爆珠', stats.totalBubblePops], ['拉扯', stats.totalStretches],
      ['隔袋揉捏', Math.floor(stats.bagKneadSec) + ' 秒'], ['手作', stats.totalCrafted],
    ];
    this.content.innerHTML = `
      <h3>捏捏图鉴</h3><div class="catalog-grid"></div>
      <h3>工坊记录</h3><div class="metrics">
        ${metrics.map(([label, value]) => `<div><strong>${value}</strong>${label}</div>`).join('')}
      </div>
      <h3>心愿簿 · ${completedOrderIds.length} / ${CRAFT_ORDERS.length}</h3>
      <ul class="orders">${CRAFT_ORDERS.map(order => {
        const done = completedOrderIds.includes(order.id);
        return `<li><b aria-label="${done ? '已完成' : '未完成'}">${done ? '✓' : '○'}</b>
          <div><strong>${order.title}</strong><p>${order.hint}</p></div>
          <span>🍬 +${order.rewardCoins}</span></li>`;
      }).join('')}</ul>`;
    const grid = this.content.querySelector('.catalog-grid')!;
    for (const toy of TOY_CATALOG) {
      const item = document.createElement('article');
      item.innerHTML = `${toyArt(toy)}<strong>${toy.name}</strong><p>${toy.subtitle}</p>`;
        const play = button('去揉捏', () => {
        this.engine.exitCraftMode();
        this.engine.selectToy(toy.id);
        this.close();
        });
        shopLock(play, this.engine, 'toy', toy.id, this.visitShop);
        item.append(play);
      grid.append(item);
    }
  }
}
