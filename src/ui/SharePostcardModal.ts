import { POSTCARD_STAMPS } from '../core/data/collection';
import { savedRecipe } from '../core/data/toys';
import type { GameEngine } from '../core/GameEngine';
import { decodeRecipeCode, encodeRecipeCode, formatShareMessage } from '../core/RecipeCode';
import type { ShowcaseCreation } from '../core/types';
import { button, pressed, sheet } from './controls';
import { downloadPoster, renderPostcardPoster, type PosterOptions } from './PosterCardGenerator';

interface Actions {
  capturePhoto(): string | null;
  shareNative(payload: { title: string; desc: string; query: string }): Promise<boolean>;
  showToast(msg: string): void;
}

export class SharePostcardModal {
  private readonly dialog: HTMLDialogElement;
  private readonly content: HTMLElement;
  private readonly input = document.createElement('input');
  private readonly error = document.createElement('p');
  private readonly status = document.createElement('p');
  private readonly manual = document.createElement('textarea');
  private readonly code = document.createElement('code');
  private readonly preview = document.createElement('div');
  private readonly stamps = document.createElement('div');
  private readonly placeholder = document.createElement('span');
  private readonly image = document.createElement('img');
  private readonly save = button('📥 保存明信片 PNG', () => this.download(), 'primary');
  private current?: PosterOptions;

  constructor(parent: HTMLElement, private engine: GameEngine, private actions: Actions) {
    const { dialog, header, content } = sheet(parent, '手作明信片与口令分享', 'share-sheet');
    this.dialog = dialog;
    this.content = content;
    const title = document.createElement('h2');
    title.textContent = '💌 手作明信片与口令分享';
    header.prepend(title);
    this.preview.className = 'postcard-preview';
    this.preview.append(this.placeholder, this.image);

    const controls = document.createElement('section');
    controls.className = 'share-controls';
    const copyCode = button('同款配方口令', () => this.copy(this.code.textContent!, '已复制同款口令'), 'share-code');
    copyCode.title = '仅复制口令';
    copyCode.append(this.code);
    const row = document.createElement('div');
    row.className = 'share-actions';
    row.append(button('📋 复制分享文案', () => this.copy(this.message(), '已复制分享文案和口令')),
      button('🎁 分享给好友', () => this.share()));
    this.status.setAttribute('role', 'status');
    this.manual.readOnly = true;
    this.manual.rows = 3;
    this.manual.setAttribute('aria-label', '手动复制分享内容');
    this.stamps.className = 'postcard-stamps';
    this.stamps.setAttribute('role', 'group');
    this.stamps.setAttribute('aria-label', '限定邮戳');
    controls.append(this.stamps, copyCode, this.save, row, this.manual, this.status, this.redeemForm());
    content.append(this.preview, controls);
  }

  openCurrent(focusRedeem = false) {
    this.open(this.engine.getCurrentToy().name, savedRecipe(this.engine.recipe), this.actions.capturePhoto());
    if (focusRedeem) this.input.focus();
  }

  openCreation(item: ShowcaseCreation) {
    this.open(item.name, item.recipe, item.thumbnailDataUrl, item.squishCount);
  }

  isOpen() { return this.dialog.open; }
  close() { this.dialog.close(); }

  private open(name: string, recipe: PosterOptions['recipe'], photoDataUrl: string | null, squishCount?: number) {
    const opts = this.current = { name, recipe, photoDataUrl, squishCount, stampId: this.engine.customerOrders.selectedStamp,
      zenLevel: this.engine.progress.zenLevel, profile: this.engine.settings.visualProfile };
    this.buildStamps();
    this.code.textContent = encodeRecipeCode(recipe);
    this.input.value = this.error.textContent = this.status.textContent = '';
    this.manual.hidden = true;
    this.input.setAttribute('aria-invalid', 'false');
    this.image.alt = name + ' · 手作明信片';
    if (!this.isOpen()) this.dialog.showModal();
    this.content.scrollTop = 0;
    void this.render(opts);
  }

  private buildStamps() {
    const orders = this.engine.customerOrders;
    this.stamps.replaceChildren();
    this.stamps.hidden = !orders.unlockedStamps.length;
    if (this.stamps.hidden) return;
    const choices = [{ id: 'none', name: '无', icon: '无', wax: '' } as const,
      ...POSTCARD_STAMPS.filter(s => orders.unlockedStamps.includes(s.id))];
    for (const { id, name, icon, wax } of choices) {
      const chip = button(icon, () => {
        if (!this.current || id === this.current.stampId || !orders.selectStamp(id)) return;
        for (const other of this.stamps.children) pressed(other as HTMLElement, other === chip);
        this.status.textContent = '';
        void this.render(this.current = { ...this.current, stampId: id });
      });
      chip.title = name;
      chip.setAttribute('aria-label', name);
      if (wax) chip.style.setProperty('--wax', wax);
      pressed(chip, id === orders.selectedStamp);
      this.stamps.append(chip);
    }
  }

  private async render(opts: PosterOptions) {
    this.save.disabled = this.image.hidden = true;
    this.placeholder.hidden = false;
    this.placeholder.textContent = '✦ 正在制作明信片…';
    this.preview.classList.add('is-loading');
    try {
      const png = await renderPostcardPoster(opts);
      if (opts !== this.current || !this.isOpen()) return;
      this.image.src = png;
      this.image.hidden = this.save.disabled = false;
      this.placeholder.hidden = true;
    } catch {
      if (opts === this.current) this.placeholder.textContent = '暂时无法生成图片，仍可分享口令';
    } finally {
      if (opts === this.current) this.preview.classList.remove('is-loading');
    }
  }

  private download() {
    if (!this.current || this.save.disabled) return;
    downloadPoster(this.image.src, this.current.name);
    this.status.textContent = '已保存高清明信片 PNG';
  }

  private message() {
    const { name, recipe } = this.current!;
    const message = formatShareMessage(name, recipe);
    if (typeof location === 'undefined' || !location.protocol.startsWith('http')) return message;
    return message + `\n${location.origin}${location.pathname}?recipe=${this.code.textContent}`;
  }

  private async copy(value: string, success: string) {
    const item = this.current;
    this.manual.hidden = true;
    try {
      await navigator.clipboard.writeText(value);
      if (item === this.current) this.status.textContent = success;
    } catch {
      if (item !== this.current || !this.isOpen()) return;
      this.manual.hidden = false;
      this.manual.value = value;
      this.manual.focus();
      this.manual.select();
      this.status.textContent = '请手动复制选中的内容，再发给好友';
    }
  }

  private async share() {
    const item = this.current!;
    const code = this.code.textContent!;
    const message = this.message();
    let shared = false;
    try {
      shared = await this.actions.shareNative({
        title: `【软软捏捏屋】${item.name} · ${code}`, desc: message, query: 'recipe=' + code,
      });
    } catch { /* A platform may reject instead of reporting false. */ }
    if (item !== this.current || !this.isOpen()) return;
    if (shared) this.status.textContent = '🎁 分享内容已准备好';
    else await this.copy(message, '已复制分享文案，粘贴给好友吧！');
  }

  private redeemForm() {
    const form = document.createElement('form');
    const heading = document.createElement('h3');
    heading.textContent = '兑换好友同款口令';
    this.input.setAttribute('aria-label', '好友同款口令');
    this.input.placeholder = '粘贴 TABA-XXXX-XXXX 或整段分享文案';
    this.input.spellcheck = false;
    this.input.oninput = () => {
      this.error.textContent = '';
      this.input.setAttribute('aria-invalid', 'false');
    };
    this.error.className = 'danger';
    this.error.setAttribute('role', 'alert');
    const redeem = () => {
      const recipe = decodeRecipeCode(this.input.value);
      if (!recipe) {
        this.error.textContent = '口令无效或校验失败，请检查 TABA-XXXX-XXXX';
        this.input.setAttribute('aria-invalid', 'true');
        this.input.focus();
        return;
      }
      const res = this.engine.applySharedRecipe(recipe);
      this.close();
      this.input.value = '';
      this.actions.showToast(res.isTrial ? `🎁 已载入好友同款限时试捏（含 ${res.lockedNames.join('、')}）`
        : '✨ 已载入好友同款捏捏！');
    };
    form.onsubmit = event => { event.preventDefault(); redeem(); };
    form.append(heading, this.input, this.error, button('✨ 立即试捏同款', redeem, 'primary'));
    return form;
  }
}
