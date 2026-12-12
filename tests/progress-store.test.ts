import { describe, expect, it } from 'vitest';
import { createDefaultSave, migrateSaveData, ProgressStore } from '../src/platform/ProgressStore';

describe('Progress store migration and recovery', () => {
  it.each([
    ['crispy_berry', 'crystal_berry', 'midnight_cozy', 'midnight_lofi'],
    ['slow_pudding', 'custard_pudding', 'sakura_candy', 'sakura_patisserie'],
    ['boba_slime', 'galaxy_slime', 'cream_studio', 'cream_atelier'],
    ['custom_bun', 'cloud_bear', 'cream_studio', 'cream_atelier'],
  ])('migrates v1 %s, settings, statistics and DIY options', (old, toy, profile, theme) => {
    const data = migrateSaveData({ schemaVersion: 1, selectedToyId: old, coins: 109, zenLevel: 4, zenPoints: 29,
      settings: { visualProfile: profile, hapticsEnabled: false, masterVolume: .32 },
      stats: { totalShellShatters: 7, totalSquishSec: 18.6, totalBubblePops: 12, totalStretches: 3, bagKneadSec: 4 },
      diy: { colorId: 'taro_mochi', addin: 'pearls', holdShape: true, softnessBias: .8 } });
    expect(data).toMatchObject({ schemaVersion: 2, coins: 109, zenLevel: 4, zenPoints: 29,
      settings: { visualProfile: theme, hapticsEnabled: false, masterVolume: .32 },
      activeRecipe: { toyId: toy, paletteId: 'taro_velvet', addin: 'boba_pearls', holdShape: true, softnessBias: .5 } });
    expect(data.stats).toEqual({ totalShellShatters: 7, totalSquishSec: 18.6, totalBubblePops: 12,
      totalStretches: 3, bagKneadSec: 4, totalCrafted: 0 });
  });

  it('rejects malformed nested values and strips custom image data', () => {
    for (const value of [null, undefined, false, NaN, [], 'nonsense', { get stats() { throw Error(); } }]) {
      expect(migrateSaveData(value)).toEqual(createDefaultSave());
    }
    const data = migrateSaveData({ coins: -8, zenPoints: Infinity, activeOrderIndex: 999, stats: { totalStretches: NaN },
      activeRecipe: { toyId: '__proto__', paletteId: 'constructor', finish: [], customImageDataUrl: 'private' },
      settings: { masterVolume: 3, highQuality: 1 }, showcase: [null, {}, { id: 0 }, 'bad'] });
    expect(data.activeRecipe).toEqual(createDefaultSave().activeRecipe);
    expect(data.settings.masterVolume).toBe(1);
    expect(data.showcase).toEqual([]);
    expect(data.coins + data.zenPoints + data.stats.totalStretches).toBe(0);
    expect(data.activeOrderIndex).toBeLessThan(8);
  });

  it.each(['rgc_taba_squishy_lab_save_v1', 'taba_squishy_lab_save_v1'])('inherits %s and recovers a broken primary', key => {
    const slots = new Map([[key, JSON.stringify({ schemaVersion: 1, coins: 72, selectedToyId: 'crispy_berry' })]]);
    const store = new ProgressStore({
      getItem: id => slots.get(id) ?? null,
      setItem: (id, value) => { slots.set(id, value); },
      removeItem: id => { slots.delete(id); },
    });
    const primary = 'rgc_taba_squishy_lab_save_v2';
    const save = store.load();
    expect(save.coins).toBe(72);
    expect(save.activeRecipe.toyId).toBe('crystal_berry');
    expect(slots.has(primary)).toBe(true);
    store.save({ ...save, coins: 99 });
    expect(store.load().coins).toBe(99);
    slots.set(primary, '{');
    expect(store.load()).toEqual(save);
    expect(store.reset()).toEqual(createDefaultSave());
  });
});
