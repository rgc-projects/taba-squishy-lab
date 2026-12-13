import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultRecipe, savedRecipe } from '../src/core/data/toys';
import { encodeRecipeCode, formatShareMessage } from '../src/core/RecipeCode';
import type { SavedRecipe } from '../src/core/types';
import { HudView } from '../src/ui/HudView';
import { renderPostcardPoster } from '../src/ui/PosterCardGenerator';
import { SharePostcardModal } from '../src/ui/SharePostcardModal';
import { ShowcaseModal } from '../src/ui/ShowcaseModal';
import { play } from './engine-fixture';
import { mockDom } from './mock-dom';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const premium: SavedRecipe = {
  ...savedRecipe(defaultRecipe('jelly_bunny')), paletteId: 'sunset_peach', addin: 'gold_leaf',
  bagEnabled: true, shellEnabled: true,
};
const photo = 'data:image/jpeg;base64,AA==';
const png = 'data:image/png;base64,AA==';

function setup() {
  const host = mockDom(), game = play();
  const ctx = {
    fillText: vi.fn(), drawImage: vi.fn(), roundRect: vi.fn(), fillRect: vi.fn(), moveTo: vi.fn(),
    quadraticCurveTo: vi.fn(), fill: vi.fn(), beginPath: vi.fn(), stroke: vi.fn(),
    clip: vi.fn(), save: vi.fn(), restore: vi.fn(), createLinearGradient: () => ({ addColorStop: vi.fn() }),
    measureText: (label: string) => ({ width: label.length * 20 }),
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx, toDataURL: vi.fn(() => png) };
  const link = document.createElement('a'), download = vi.spyOn(link, 'click');
  const select = vi.fn();
  const create = document.createElement.bind(document);
  vi.stubGlobal('document', { ...document, createElement(tag: string) {
    if (tag === 'canvas') return canvas;
    if (tag === 'a') return link;
    if (tag === 'textarea') return Object.assign(create(tag), { select });
    return create(tag);
  } });
  const capturePhoto = vi.fn((): string | null => null), showToast = vi.fn();
  const shareNative = vi.fn(async () => false);
  const modal = new SharePostcardModal(host, game, { capturePhoto, showToast, shareNative });
  const input = host.querySelector('input')!;
  const named = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent === label)!;
  return { host, game, ctx, canvas, link, download, select, capturePhoto, showToast, shareNative, modal, input, named };
}

describe('Atelier postcards', () => {
  it.each(['cream_atelier', 'sakura_patisserie', 'midnight_lofi'] as const)('prints a complete %s poster', async profile => {
    const { canvas, ctx } = setup();
    const name = '小兔的星期天';
    const result = await renderPostcardPoster({ name, recipe: premium, photoDataUrl: null, zenLevel: 7, profile });
    expect(result).toMatch(/^data:image\/png/);
    expect(canvas).toMatchObject({ width: 720, height: 960 });
    expect(canvas.toDataURL).toHaveBeenCalledWith('image/png');
    const labels = ['冰透软糖小兔', '日落白桃', '透亮果冻', '流光金箔', '星空冰晶壳', 'Taba 密封袋'];
    const calls = ctx.fillText.mock.calls;
    expect(calls.map(([s]) => s)).toEqual(expect.arrayContaining([
      '✦ 软软捏捏屋 · TABA ATELIER ✦', '🌸 Zen Lv.7', name, ...labels, '同款配方口令',
      encodeRecipeCode(premium), 'DreamStar Studio · 逐梦星空工作室',
    ]));
    const chips = calls.filter(([label]) => labels.includes(label));
    expect(new Set(chips.map(([, , y]) => y)).size).toBe(2);
    for (const [, x, , width] of chips) {
      expect(x - width / 2).toBeGreaterThan(40);
      expect(x + width / 2).toBeLessThan(680);
    }
    expect(ctx.drawImage).not.toHaveBeenCalled();
    expect(ctx.roundRect).toHaveBeenCalledWith(187, 203, 346, 346, 173);
  });

  it('cover-crops a landscape photo, omits unused chips and recovers from a broken saved image', async () => {
    const { ctx } = setup();
    vi.stubGlobal('Image', class {
      naturalWidth = 900;
      naturalHeight = 600;
      onload!: () => void;
      onerror!: () => void;
      set src(value: string) { if (value === photo) this.onload(); else this.onerror(); }
    });
    const options = { name: '布丁', recipe: savedRecipe(defaultRecipe('custard_pudding')),
      profile: 'cream_atelier' as const, zenLevel: 1, photoDataUrl: photo };
    await renderPostcardPoster(options);
    expect(ctx.drawImage).toHaveBeenCalledWith(expect.anything(), 150, 0, 600, 600, 80, 96, 560, 560);
    const text = ctx.fillText.mock.calls.map(([label]) => label);
    for (const unused of ['纯色', 'Taba 密封袋', '琥珀冰糖壳', 'TABA ATELIER']) expect(text).not.toContain(unused);
    await expect(renderPostcardPoster({ ...options, photoDataUrl: 'data:image/png,broken' })).resolves.toBe(png);
    expect(ctx.drawImage).toHaveBeenCalledOnce();
    expect(ctx.fillText.mock.calls.map(([label]) => label)).toContain('TABA ATELIER');
  });
});

describe('Postcard sharing and redemption', () => {
  it('shows the current code, then saves a named shelf PNG without re-capturing the active toy', async () => {
    const { host, game, modal, capturePhoto, named, ctx, link, download } = setup();
    modal.openCurrent();
    expect(modal.isOpen()).toBe(true);
    expect(host.querySelector('code')!.textContent).toBe(encodeRecipeCode(game.recipe));
    expect(named('📥 保存明信片 PNG').disabled).toBe(true);
    const item = game.saveCurrentToShowcase('猫爪 / 晚安:*?');
    game.selectToy('cloud_bear');
    modal.openCreation({ ...item, squishCount: 17 });
    await vi.waitFor(() => expect(named('📥 保存明信片 PNG').disabled).toBe(false));
    expect(capturePhoto).toHaveBeenCalledOnce();
    expect(ctx.fillText.mock.calls.map(([s]) => s)).toContain('揉捏 17 次');
    expect(host.querySelector('img')!.src).toBe(png);
    expect(host.querySelector('code')!.textContent).toBe(encodeRecipeCode(item.recipe));
    named('📥 保存明信片 PNG').click();
    expect(link).toMatchObject({ download: 'taba-猫爪-晚安.png', href: png });
    expect(download).toHaveBeenCalledOnce();
    expect(host.textContent).toContain('已保存高清明信片 PNG');
  });

  it('copies the full invitation with a clean link and falls back to it after native sharing fails', async () => {
    const { game, modal, named, host, shareNative } = setup();
    const writeText = vi.fn(async (_message: string) => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.stubGlobal('location', new URL('https://example.test/play/?recipe=old&other=1#old'));
    modal.openCurrent();
    const code = encodeRecipeCode(game.recipe);
    const message = formatShareMessage(game.getCurrentToy().name, game.recipe) + '\nhttps://example.test/play/?recipe=' + code;
    named('📋 复制同款口令').click();
    expect(writeText).toHaveBeenCalledWith(message);
    named('🎁 分享给好友').click();
    expect(shareNative).toHaveBeenCalledWith({ title: expect.stringContaining('樱花猫爪'), desc: message, query: 'recipe=' + code });
    await vi.waitFor(() => expect(host.textContent).toContain('粘贴给好友吧'));
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText).toHaveBeenLastCalledWith(message);
    shareNative.mockResolvedValueOnce(true);
    named('🎁 分享给好友').click();
    await vi.waitFor(() => expect(host.textContent).toContain('分享内容已准备好'));
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it('selects only share text for manual copying on a non-HTTP host with a blocked clipboard', async () => {
    const { modal, select, host, named, game } = setup();
    vi.stubGlobal('location', new URL('file:///index.html'));
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(Error('blocked')) } });
    modal.openCurrent();
    named('📋 复制同款口令').click();
    await vi.waitFor(() => expect(select).toHaveBeenCalledOnce());
    const manual = host.querySelector('textarea')!;
    expect(manual.hidden).toBe(false);
    expect(manual.value).toBe(formatShareMessage(game.getCurrentToy().name, game.recipe));
    expect(document.activeElement).toBe(manual);
  });

  it('rejects a changed checksum in place, then redeems an owned recipe by short code', () => {
    const { game, modal, input, named, host, showToast } = setup();
    const recipe = savedRecipe(defaultRecipe('cloud_bear')), code = encodeRecipeCode(recipe);
    const before = { ...game.recipe };
    modal.openCurrent();
    expect(input.getAttribute('aria-label')).toBe('好友同款口令');
    input.value = code.slice(0, -1) + (code.endsWith('0') ? '1' : '0');
    named('✨ 立即试捏同款').click();
    expect(host.textContent).toContain('口令无效或校验失败，请检查 TABA-XXXX-XXXX');
    expect(modal.isOpen()).toBe(true);
    expect(game.recipe).toEqual(before);
    expect(showToast).not.toHaveBeenCalled();
    input.value = code;
    named('✨ 立即试捏同款').click();
    expect(game.recipe).toEqual({ ...recipe, customImageDataUrl: null });
    expect(input.value).toBe('');
    expect(modal.isOpen()).toBe(false);
    expect(showToast).toHaveBeenCalledWith('✨ 已载入好友同款捏捏！');
  });

  it('accepts an entire Chinese WeChat message via form submission, with trial names and no purchase', () => {
    const { modal, host, game, input, showToast } = setup();
    modal.openCurrent(true);
    expect(document.activeElement).toBe(input);
    input.value = formatShareMessage('白桃兔兔', premium);
    const event = new Event('submit', { cancelable: true });
    host.querySelector('form')!.onsubmit!(event as SubmitEvent);
    expect(event.defaultPrevented).toBe(true);
    expect(modal.isOpen()).toBe(false);
    expect(game.recipe).toEqual({ ...premium, customImageDataUrl: null });
    expect(game.economy.ownsRecipe(premium)).toBe(false);
    expect(showToast).toHaveBeenCalledWith('🎁 已载入好友同款限时试捏（含 冰透软糖小兔、日落白桃、流光金箔）');
  });
});

it('opens redemption from either shelf and shares a saved card after cancelling deletion', () => {
  const { host, game, named } = setup();
  const onShare = vi.fn(), onRedeem = vi.fn();
  const shelf = new ShowcaseModal(host, game, vi.fn(), onShare, onRedeem);
  shelf.open();
  named('🎁 兑换好友口令').click();
  expect(shelf.isOpen()).toBe(false);
  const item = game.saveCurrentToShowcase('草莓心事');
  shelf.open();
  named('删除').click();
  named('取消').click();
  named('💌 明信片').click();
  expect(onShare).toHaveBeenCalledWith(item);
  expect(shelf.isOpen()).toBe(false);
  shelf.open();
  named('🎁 兑换好友口令').click();
  expect(onRedeem).toHaveBeenCalledTimes(2);
});

it('places the share shortcut immediately after the snapshot in the HUD', () => {
  const { host, game } = setup();
  const onOpenShare = vi.fn();
  const hud = new HudView(host, game, {
    onOpenShare, onToggleCraft: vi.fn(), onQuickSnapshot: vi.fn(), onOpenShowcase: vi.fn(),
    onOpenSettings: vi.fn(), onOpenShop: vi.fn(), onLocked: vi.fn(), onUserGesture: vi.fn(),
  });
  hud.start();
  const nav = [...hud.root.querySelector('nav')!.querySelectorAll('button')];
  const share = nav[nav.findIndex(b => b.textContent === '📸 收藏') + 1];
  expect(share.textContent).toBe('💌 分享');
  share.click();
  expect(onOpenShare).toHaveBeenCalledOnce();
});
