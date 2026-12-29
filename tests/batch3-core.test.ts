import { afterEach, describe, expect, it, vi } from 'vitest';
import { sdk } from 'virtual:rgc-sdk';
import {
  ADDIN_CATALOG, defaultRecipe, GLAZE_PALETTES, MATERIAL_FINISHES, savedRecipe, SHELL_STYLES, TOY_CATALOG,
} from '../src/core/data/toys';
import { GameEngine } from '../src/core/GameEngine';
import { decodeRecipeCode, encodeRecipeCode, formatShareMessage } from '../src/core/RecipeCode';
import type { SavedRecipe } from '../src/core/types';
import { PlatformBridge } from '../src/platform/PlatformBridge';
import { ProgressStore } from '../src/platform/ProgressStore';
import { RewardedAdService } from '../src/platform/RewardedAdService';
import { AudioBank } from '../src/render/audio/AudioBank';
import { AUDIO_BANK_COUNTS, type Bank } from '../src/render/audio/MaterialProfiles';
import { mockAudio, pos, setup } from './mock-audio';
import { mockDom } from './mock-dom';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const paw = savedRecipe(defaultRecipe('taba_paw'));
const premium: SavedRecipe = {
  ...savedRecipe(defaultRecipe('jelly_bunny')), addin: 'gold_leaf', paletteId: 'sunset_peach', shellEnabled: true,
};

describe('V1 recipe codes', () => {
  it.each(TOY_CATALOG)('round-trips all 56,448 combinations for $id', ({ id: toyId }) => {
    const keys = Object.keys(paw) as (keyof SavedRecipe)[];
    let count = 0;
    for (const { id: paletteId } of GLAZE_PALETTES)
      for (const { id: finish } of MATERIAL_FINISHES)
        for (const { id: addin } of ADDIN_CATALOG)
          for (const { id: shellStyle } of SHELL_STYLES)
            for (let flags = 0; flags < 8; flags++)
              for (const softnessBias of [-.5, 0, .5]) {
                const recipe = { toyId, paletteId, finish, addin, shellStyle, softnessBias,
                  bagEnabled: !!(flags & 1), shellEnabled: !!(flags & 2), holdShape: !!(flags & 4) };
                const decoded = decodeRecipeCode(encodeRecipeCode(recipe));
                // Only construct a Vitest diff on mismatch inside the exhaustive loop.
                if (!decoded || keys.some(key => decoded[key] !== recipe[key])) expect(decoded).toEqual(recipe);
                count++;
              }
    expect(count).toBe(56_448);
  });

  it('keeps the V1 code stable and extracts a single-line share from chat or wrapped text', () => {
    expect(encodeRecipeCode(paw)).toBe('TABA-2028-5JXZ');
    const code = encodeRecipeCode(premium);
    expect(code).toMatch(/^TABA-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    const message = formatShareMessage('草莓\n猫爪', premium);
    expect(message).toContain('草莓 猫爪');
    expect(message).toContain(code);
    expect(message).not.toMatch(/[\r\n]/);
    expect(decodeRecipeCode(message)).toEqual(premium);
    expect(decodeRecipeCode('口令：' + code.toLowerCase().split('').join(' \n') + '！')).toEqual(premium);
    expect(decodeRecipeCode(encodeRecipeCode({ ...paw, softnessBias: .123 }))).toEqual({ ...paw, softnessBias: .12 });
  });

  it('rejects every single digit substitution and malformed or extra characters', () => {
    const code = encodeRecipeCode(premium);
    for (let i = 0; i < code.length; i++) {
      for (const char of '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-') {
        if (char === code[i]) continue;
        const changed = code.slice(0, i) + char + code.slice(i + 1);
        expect(decodeRecipeCode(changed), changed).toBeNull();
      }
    }
    for (const input of ['', code.slice(0, -1), code + '1', 'X' + code, code.replace('TABA', 'TAPA')]) {
      expect(decodeRecipeCode(input)).toBeNull();
    }
  });

  it('rejects valid CRCs with an unknown version, toy, palette, add-in, shell or softness', () => {
    for (const suffix of ['4028-5JQG', '3428-5J3D', '23J8-5JGT', '203R-5JSC', '202E-5JVB', '2028-75DN']) {
      expect(decodeRecipeCode('TABA-' + suffix)).toBeNull();
    }
  });
});

describe('Friend trials', () => {
  it('keeps owned recipes on restore, exits craft and detaches the previous creation', () => {
    const game = new GameEngine();
    game.updateRecipe({ customImageDataUrl: 'private' });
    game.saveCurrentToShowcase();
    game.enterCraftMode();
    const owned = { ...paw, paletteId: 'matcha_cream', softnessBias: -.25 };
    expect(game.applySharedRecipe(owned)).toEqual({ isTrial: false, lockedNames: [] });
    expect(game.mode).toBe('play');
    expect(game.recipe).toEqual({ ...owned, customImageDataUrl: null });
    game.pokeCenter();
    expect(game.showcase[0].squishCount).toBe(0);
    const restored = new GameEngine();
    restored.hydrateSave(game.exportSave());
    expect(restored.recipe).toEqual(game.recipe);
  });

  it('temporarily grants just the three missing parts and never writes ownership', () => {
    const game = new GameEngine();
    const initial = game.exportSave();
    expect(game.applySharedRecipe(premium)).toEqual({
      isTrial: true, lockedNames: ['冰透软糖小兔', '日落白桃', '流光金箔'],
    });
    expect(game.recipe).toEqual({ ...premium, customImageDataUrl: null });
    expect(game.economy.canUseRecipe(premium, false)).toBe(true);
    expect(game.economy.isUnlocked('toy', 'jelly_bunny')).toBe(false);
    expect(game.economy.canUse('palette', 'obsidian_aurora', false)).toBe(false);
    expect(game.economy.canUse('addin', 'dried_petals', false)).toBe(false);
    expect(game.selectToy('butter_toast')).toBe(false);
    expect(game.economy.canUseRecipe(premium, false)).toBe(true);
    const item = game.saveCurrentToShowcase();
    const snapshot = game.exportSave();
    expect(snapshot.unlockedKeys).toEqual(initial.unlockedKeys);
    expect(snapshot.activeRecipe).toEqual(paw);
    expect(snapshot).not.toHaveProperty('trialKeys');
    expect(game.selectToy('cloud_bear')).toBe(true);
    expect(game.selectToy('jelly_bunny')).toBe(false);
    expect(game.economy.canUse('palette', premium.paletteId, false)).toBe(false);
    expect(game.economy.canUse('addin', premium.addin, false)).toBe(false);
    game.applySharedRecipe(premium);
    game.hydrateSave(snapshot);
    expect(game.loadShowcaseCreation(item.id)).toBe(false);
    expect(game.economy.canUseRecipe(premium, false)).toBe(false);
  });

  it('revokes old trials before validating a combined toy and ingredient edit', () => {
    const game = new GameEngine();
    game.applySharedRecipe(premium);
    game.updateRecipe({ toyId: 'cloud_bear', paletteId: premium.paletteId, addin: premium.addin });
    expect(game.recipe).toEqual(defaultRecipe('cloud_bear'));
    expect(game.selectToy('jelly_bunny')).toBe(false);
  });

  it('replaces trials and preserves paid purchases made during a trial', () => {
    const game = new GameEngine();
    game.applySharedRecipe(premium);
    game.progress.coins = 90;
    expect(game.buyShopItem('addin', 'gold_leaf')).toBe(true);
    expect(game.applySharedRecipe({ ...paw, paletteId: premium.paletteId, addin: 'gold_leaf' }))
      .toEqual({ isTrial: true, lockedNames: ['日落白桃'] });
    expect(game.selectToy('jelly_bunny')).toBe(false);
    game.economy.clearTrial();
    expect(game.economy.canUse('palette', premium.paletteId, false)).toBe(false);
    expect(game.economy.canUse('addin', 'gold_leaf', false)).toBe(true);
    expect(game.exportSave().unlockedKeys).toContain('addin:gold_leaf');
  });
});

function requested(fetch: ReturnType<typeof mockAudio>['fetch']) {
  const names = fetch.mock.calls.map(([url]) => url.split('/').pop()!.replace(/_\d+\.mp3$/, ''));
  return new Set(names);
}

const core: Bank[] = ['silicone_loop', 'silicone_peel', 'slime_pop', 'foam_exhale', 'bag_loop', 'bag_snap'];
const chocolate = ['tap_choco', 'choco_crack', 'choco_buckle', 'choco_flake'];
const workshop = ['pour', 'sprinkle', 'tray_set', 'ceramic_clink'];

describe('Three-tier audio', () => {
  it('joins overlapping fetches, decodes once and reuses results during a full load', async () => {
    const { ctx, fetch } = mockAudio();
    const bank = new AudioBank(ctx as unknown as AudioContext);
    const first = bank.ensure(['pour', 'sprinkle']);
    expect(bank.hasRequested('pour')).toBe(true);
    expect(bank.hasRequested('tray_set')).toBe(false);
    await Promise.all([first, bank.ensure(['pour', 'pour', 'sprinkle'])]);
    await bank.ensure(['sprinkle']);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(ctx.decodeAudioData).toHaveBeenCalledTimes(3);
    expect(bank.pick('pour')).toBeDefined();
    await Promise.all([bank.load(), bank.ensure(['sprinkle', 'tray_set'])]);
    const total = Object.values(AUDIO_BANK_COUNTS).reduce((n, count) => n + count, 0);
    expect(fetch).toHaveBeenCalledTimes(total);
    expect(ctx.decodeAudioData).toHaveBeenCalledTimes(total);
    bank.dispose();
    await bank.ensure(['pour']);
    expect(fetch).toHaveBeenCalledTimes(total);
  });

  it('loads only the paw and bag on first gesture, then chocolate and finally the workshop', async () => {
    const { audio, game, fetch, ctx } = setup();
    expect(fetch).not.toHaveBeenCalled();
    await audio.unlock();
    expect(requested(fetch)).toEqual(new Set(core));
    expect(fetch).toHaveBeenCalledTimes(core.reduce((n, bank) => n + AUDIO_BANK_COUNTS[bank], 0));
    game.updateRecipe({ shellEnabled: true });
    expect(requested(fetch)).toEqual(new Set([...core, ...chocolate]));
    await audio.unlock({ shellEnabled: true, shellAudioKind: 'choco' });
    game.pokeCenter();
    expect(ctx.samples.some(s => s.bank === 'tap_choco')).toBe(true);
    game.enterCraftMode();
    expect(requested(fetch)).toEqual(new Set([...core, ...chocolate, ...workshop]));
    await audio.unlock({ mode: 'craft' });
    game.beginCraftPour();
    expect(ctx.samples.some(s => s.bank === 'pour')).toBe(true);
    expect(new Set(fetch.mock.calls.map(([url]) => url)).size).toBe(fetch.mock.calls.length);
    audio.dispose();
  });

  it('uses the initial profile and active shell, then responds to tool, toy and bag changes', async () => {
    const { audio, game, fetch } = setup();
    await audio.unlock({ audioProfile: 'foam', bagEnabled: false, shellEnabled: true, shellAudioKind: 'sugar' });
    expect(requested(fetch)).toEqual(new Set([
      'foam_loop', 'silicone_peel', 'slime_pop', 'foam_exhale', 'tap_sugar', 'sugar_crack', 'ceramic_clink',
    ]));
    game.setTool('spoon');
    expect(requested(fetch)).toContain('tap_choco');
    game.selectToy('galaxy_slime');
    expect(requested(fetch)).toContain('slime_loop');
    expect(requested(fetch)).not.toContain('bag_loop');
    game.updateRecipe({ bagEnabled: true });
    expect(requested(fetch)).toContain('bag_snap');
    expect(requested(fetch)).toContain('bag_loop');
    expect(requested(fetch)).not.toContain('tray_set');
    audio.dispose();
  });

  it('primes a shell tap and order sounds even outside the workshop', async () => {
    const { audio, bus, game, fetch, ctx } = setup();
    await audio.unlock();
    bus.emit('shell:tap', { styleId: 'frosted_icing', audioKind: 'icing', plateId: 0, pos, intensity: .8 });
    expect(requested(fetch)).toContain('icing_crack');
    expect(requested(fetch)).not.toContain('choco_crack');
    bus.emit('order:completed', { def: game.progress.getCurrentOrderDef(), coins: 35 });
    for (const bank of workshop) expect(requested(fetch)).toContain(bank);
    await vi.waitFor(() => expect(ctx.samples.map(s => s.bank)).toContain('tray_set'));
    expect(ctx.samples.map(s => s.when)).toEqual([0, .07, .155]);
    audio.dispose();
  });

  it('cancels pending workshop cues on a toy switch and respects a bag-off paw', async () => {
    const { audio, bus, game, fetch, ctx } = setup();
    await audio.unlock({ audioProfile: 'foam', bagEnabled: false });
    bus.emit('craft:sprinkle_fx', { addin: 'star_charms' });
    game.applySharedRecipe({ ...paw, bagEnabled: false });
    expect(requested(fetch)).not.toContain('bag_loop');
    await audio.unlock({ bagEnabled: false, mode: 'craft' });
    expect(ctx.samples).toHaveLength(0);
    audio.dispose();
  });

  it('stops continuous beds, ignores gestures while paused and resumes the same graph', async () => {
    const { audio, ctx, bus, strain, fetch } = setup();
    await audio.unlock();
    bus.emit('squish:strain', strain);
    expect(ctx.loops).toHaveLength(2);
    await audio.suspend();
    expect(ctx.suspend).toHaveBeenCalledOnce();
    for (const loop of ctx.loops) expect(loop.stop).toHaveBeenLastCalledWith(.14);
    await audio.unlock({ mode: 'craft' });
    expect(ctx.resume).not.toHaveBeenCalled();
    expect(requested(fetch)).not.toContain('pour');
    await audio.resume();
    expect(ctx.resume).toHaveBeenCalledOnce();
    bus.emit('squish:strain', strain);
    expect(ctx.loops).toHaveLength(4);
    audio.dispose();
    await audio.resume();
    expect(ctx.resume).toHaveBeenCalledOnce();
  });
});

describe('Platform bridge', () => {
  it('applies all five safe insets and leaves headless hosts alone', () => {
    const bridge = new PlatformBridge();
    const insets = vi.spyOn(sdk.platform, 'getSafeInsets').mockReturnValue({
      top: 23, right: 4, bottom: 11, left: 7, capsuleRight: 95, capsuleTop: 27, capsuleBottom: 63, hasCapsule: true,
    });
    bridge.applySafeInsets();
    expect(insets).not.toHaveBeenCalled();
    const setProperty = vi.fn();
    vi.stubGlobal('document', { documentElement: { style: { setProperty } } });
    bridge.applySafeInsets();
    expect(Object.fromEntries(setProperty.mock.calls)).toEqual({
      '--safe-top': '23px', '--safe-right': '4px', '--safe-bottom': '11px',
      '--safe-left': '7px', '--safe-capsule-right': '95px',
    });
  });

  it('passes through lifecycle cleanup and the full share payload', async () => {
    const bridge = new PlatformBridge();
    const off = vi.fn(), handlers = { onPause: vi.fn(), onResume: vi.fn() };
    const bind = vi.spyOn(sdk.platform, 'bindLifecycle').mockReturnValue(off);
    expect(bridge.bindLifecycle(handlers)).toBe(off);
    expect(bind).toHaveBeenCalledWith(handlers);
    const share = vi.spyOn(sdk.share, 'invite').mockResolvedValue(true);
    const payload = { title: '好友同款', desc: '来捏一捏', imageUrl: 'preview.png', query: 'recipe=' + encodeRecipeCode(paw) };
    await expect(bridge.share(payload)).resolves.toBe(true);
    expect(share).toHaveBeenCalledWith(payload);
  });

  it('starts the shared toy on the splash gesture and coordinates visibility with platform events', async () => {
    const { ctx, fetch } = mockAudio();
    const { AudioContext } = window;
    const host = mockDom();
    const events = new EventTarget();
    const doc = Object.assign(document, {
      getElementById: () => host, hidden: false, addEventListener: events.addEventListener.bind(events),
    });
    Object.assign(window, { AudioContext, setInterval: vi.fn(), setTimeout: vi.fn(),
      location: { search: '?recipe=' + encodeRecipeCode(premium) } });
    vi.stubGlobal('ResizeObserver', class { observe() {} });
    const frames = new Map<number, FrameRequestCallback>();
    let nextId = 0;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frames.set(++nextId, cb);
      return nextId;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    const now = vi.spyOn(performance, 'now').mockReturnValue(100);
    const lifecycle = vi.spyOn(PlatformBridge.prototype, 'bindLifecycle').mockReturnValue(() => {});
    const refresh = vi.spyOn(RewardedAdService.prototype, 'refreshAvailability');
    const resumeAds = vi.spyOn(sdk.ads, 'handleAppResume');
    const insets = vi.spyOn(PlatformBridge.prototype, 'applySafeInsets');
    const save = vi.spyOn(ProgressStore.prototype, 'save').mockReturnValue(true);
    vi.spyOn(sdk, 'init').mockResolvedValue();
    vi.spyOn(sdk.telemetry, 'installGlobalHandlers').mockImplementation(() => {});
    const sampleInput = vi.fn(), cancelInput = vi.fn();
    let enter!: () => void;
    vi.doMock('../src/render/SquishyRenderer', () => ({
      SquishyRenderer: class { resize() {} render() {} sampleInput = sampleInput; cancelInput = cancelInput; },
    }));
    vi.doMock('../src/dev/DevVfxLab', () => ({ mountDevVfxLab() {} }));
    vi.doMock('../src/ui/SplashView', () => ({
      SplashView: class {
        constructor(_app: HTMLElement, gesture: () => void, start: () => void) {
          enter = () => { gesture(); start(); };
        }
      },
    }));
    try {
      await import('../src/main');
      expect(fetch).not.toHaveBeenCalled();
      expect(insets).toHaveBeenCalledOnce();
      expect(refresh).toHaveBeenCalledTimes(2); // construction and SDK init
      window.dispatchEvent(new Event('resize'));
      expect(insets).toHaveBeenCalledTimes(2);
      enter();
      expect(host.querySelector('.toast')?.textContent).toBe('🎁 已载入好友同款捏捏！');
      expect(requested(fetch)).toContain('sugar_crack');
      expect(requested(fetch)).not.toContain('bag_loop');
      const [{ onPause, onResume }] = lifecycle.mock.calls[0];
      const ads = refresh.mock.contexts[0] as RewardedAdService;
      const supported = vi.spyOn(ads, 'enabled', 'get').mockReturnValue(true);
      vi.spyOn(sdk.ads, 'showRewarded').mockResolvedValueOnce({
        rewarded: false, reason: 'incomplete', scene: 'daily_double', adUnitId: 'test',
      });
      const watching = ads.watch('daily_double');
      const dialog = document.body.querySelector('dialog')!;
      const mask = document.body.querySelector('.rgc-ad-loading-mask')!;
      expect(dialog.open).toBe(true);
      expect(mask.classList.contains('is-visible')).toBe(true);
      const escape = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
      expect(window.dispatchEvent(escape)).toBe(false);
      expect(window.dispatchEvent(new Event('click', { cancelable: true }))).toBe(false);
      expect(await watching).toBe('incomplete');
      supported.mockRestore();
      expect(dialog.open).toBe(false);
      expect(mask.classList.contains('is-visible')).toBe(false);
      expect(window.dispatchEvent(new Event('click', { cancelable: true }))).toBe(true);
      refresh.mockClear();
      expect(frames.size).toBe(1);
      onPause();
      expect(cancelInput).toHaveBeenCalledOnce();
      Object.assign(doc, { hidden: true });
      events.dispatchEvent(new Event('visibilitychange'));
      expect(cancelInput).toHaveBeenCalledTimes(2);
      onResume();
      expect(refresh).toHaveBeenCalledOnce();
      expect(resumeAds).not.toHaveBeenCalled();
      expect(frames.size).toBe(0);
      expect(ctx.suspend).toHaveBeenCalledOnce();
      expect(ctx.resume).not.toHaveBeenCalled();
      expect(save).toHaveBeenCalledOnce();
      expect(save.mock.calls[0][0]).toMatchObject({ activeRecipe: paw });
      now.mockReturnValue(20_000);
      Object.assign(doc, { hidden: false });
      events.dispatchEvent(new Event('visibilitychange'));
      onResume();
      expect(ctx.resume).toHaveBeenCalledOnce();
      expect(frames.size).toBe(1);
      frames.get(nextId)!(20_016);
      expect(sampleInput).toHaveBeenCalledWith(.016);
    } finally {
      vi.doUnmock('../src/render/SquishyRenderer');
      vi.doUnmock('../src/dev/DevVfxLab');
      vi.doUnmock('../src/ui/SplashView');
    }
  });
});
