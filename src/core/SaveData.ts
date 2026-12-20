import { POSTCARD_STAMPS } from './data/collection';
import { CRAFT_ORDERS } from './data/orders';
import {
  ADDIN_CATALOG, DEFAULT_SETTINGS, defaultRecipe, DISH_SKINS, GLAZE_PALETTES, MATERIAL_FINISHES,
  resolveShellStyle, TOY_CATALOG,
} from './data/toys';
import { SHOWCASE_LIMIT } from './systems/CraftWorkshopSystem';
import { normalizeAdState } from './systems/AdRewardSystem';
import { normalizeDaily, normalizeUnlockKeys } from './systems/EconomySystem';
import type { SaveDataV3, SavedRecipe, ShowcaseCreation } from './types';

export function createDefaultSave(): SaveDataV3 {
  return sanitize({});
}

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
}

function num(value: unknown, fallback = 0, min = 0, max = 1e9): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value)) : fallback;
}

export function normalizeAmbientVolume(value: unknown): number {
  return num(value, DEFAULT_SETTINGS.ambientVolume, 0, 1);
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function choice<T extends string>(value: unknown, ids: readonly T[], fallback: T,
  aliases: Record<string, T> = {}): T {
  if (typeof value !== 'string') return fallback;
  if (Object.hasOwn(aliases, value)) return aliases[value];
  return ids.find(id => id === value) ?? fallback;
}

function readRecipe(value: unknown, legacyToy?: unknown): SavedRecipe {
  const raw = fields(value);
  const toyId = choice(raw.toyId ?? legacyToy, TOY_CATALOG.map(t => t.id), 'taba_paw', {
    crispy_berry: 'crystal_berry', slow_pudding: 'custard_pudding',
    boba_slime: 'galaxy_slime', custom_bun: 'cloud_bear',
  });
  const base = defaultRecipe(toyId);
  return {
    toyId,
    paletteId: choice(raw.paletteId ?? raw.colorId, GLAZE_PALETTES.map(p => p.id), base.paletteId, {
      sakura_pink: 'peach_sakura', berry_jam: 'strawberry_candy', caramel_cheese: 'caramel_custard',
      starry_soda: 'nebula_soda', matcha_milk: 'matcha_cream', taro_mochi: 'taro_velvet',
      peach_jelly: 'peach_sakura', crystal_clear: 'milk_cloud',
    }),
    finish: choice(raw.finish, MATERIAL_FINISHES.map(f => f.id), base.finish),
    addin: choice(raw.addin, ADDIN_CATALOG.map(a => a.id), base.addin, {
      glitter: 'holo_glitter', pearls: 'boba_pearls', sprinkles: 'sugar_sprinkles',
    }),
    bagEnabled: bool(raw.bagEnabled, base.bagEnabled),
    shellEnabled: bool(raw.shellEnabled, base.shellEnabled),
    shellStyle: resolveShellStyle(toyId, raw.shellStyle),
    holdShape: bool(raw.holdShape, false),
    softnessBias: num(raw.softnessBias, 0, -.5, .5),
  };
}

function readThumbnail(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 120_000) return null;
  const match = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  return match && match[1].length % 4 === 0 ? value : null;
}

function readShowcase(value: unknown): ShowcaseCreation[] {
  const items: ShowcaseCreation[] = [];
  if (!Array.isArray(value)) return items;
  const ids = new Set<string>();
  for (const entry of value) {
    const { id, name, createdAt, squishCount, thumbnailDataUrl, recipe } = fields(entry);
    if (typeof id !== 'string' || !id.trim() || ids.has(id) || typeof name !== 'string'
      || !name.trim() || typeof fields(recipe).toyId !== 'string') continue;
    ids.add(id);
    items.push({
      id, name, createdAt: num(createdAt, 0, 0, Number.MAX_SAFE_INTEGER - 1),
      squishCount: Math.floor(num(squishCount)), recipe: readRecipe(recipe),
      thumbnailDataUrl: readThumbnail(thumbnailDataUrl),
    });
    if (items.length === SHOWCASE_LIMIT) break;
  }
  return items;
}

function sanitize(raw: Fields): SaveDataV3 {
  const stats = fields(raw.stats), settings = fields(raw.settings), defaults = DEFAULT_SETTINGS;
  const completed = Array.isArray(raw.completedOrderIds)
    ? raw.completedOrderIds.filter((id): id is string => CRAFT_ORDERS.some(def => def.id === id)) : [];
  const tutorial = fields(raw.tutorial);
  const activeRecipe = readRecipe(raw.activeRecipe ?? raw.diy, raw.selectedToyId);
  const showcase = readShowcase(raw.showcase);
  const activeOrderIndex = Math.floor(num(raw.activeOrderIndex)) % CRAFT_ORDERS.length;
  const visualProfile = choice(settings.visualProfile,
    ['cream_atelier', 'sakura_patisserie', 'midnight_lofi'] as const, defaults.visualProfile, {
      cream_studio: 'cream_atelier', sakura_candy: 'sakura_patisserie', midnight_cozy: 'midnight_lofi',
    });
  // Only pre-ownership saves grant items by reference. V3 may contain sandbox creations.
  const keys = Array.isArray(raw.unlockedKeys) ? raw.unlockedKeys.filter(k => typeof k === 'string') : [];
  if (raw.schemaVersion !== 3) {
    keys.push(`theme:${visualProfile}`);
    for (const recipe of [activeRecipe, ...showcase.map(item => item.recipe)]) {
      keys.push(`toy:${recipe.toyId}`, `palette:${recipe.paletteId}`, `addin:${recipe.addin}`);
    }
  }
  const unlockedKeys = normalizeUnlockKeys(keys);
  const dishSkin = choice(settings.dishSkin, DISH_SKINS.map(d => d.id), defaults.dishSkin);
  const stamps = Array.isArray(raw.unlockedStamps) ? raw.unlockedStamps : [];
  const unlockedStamps = POSTCARD_STAMPS.map(s => s.id).filter(id => stamps.includes(id));
  const ads = normalizeAdState(raw.ads);
  return {
    schemaVersion: 3, unlockedKeys,
    dailySignatureClaimedDay: normalizeDaily({ lastClaimDay: raw.dailySignatureClaimedDay }).lastClaimDay,
    unlockedStamps, selectedStamp: choice(raw.selectedStamp, unlockedStamps, 'none'),
    daily: normalizeDaily(fields(raw.daily)),
    customerCompletedCount: Math.floor(num(raw.customerCompletedCount)),
    tutorial: {
      shellHintSeen: bool(tutorial.shellHintSeen, false),
      gestureHintSeen: bool(tutorial.gestureHintSeen, false),
    },
    ...(ads ? { ads } : {}),
    coins: Math.floor(num(raw.coins, 30)),
    zenPoints: num(raw.zenPoints),
    zenLevel: Math.floor(num(raw.zenLevel, 1, 1, 9999)),
    stats: {
      totalSquishSec: num(stats.totalSquishSec),
      totalShellShatters: Math.floor(num(stats.totalShellShatters)),
      totalBubblePops: Math.floor(num(stats.totalBubblePops)),
      totalStretches: Math.floor(num(stats.totalStretches)),
      bagKneadSec: num(stats.bagKneadSec),
      totalCrafted: Math.floor(num(stats.totalCrafted)),
    },
    completedOrderIds: Array.from(new Set(completed)),
    activeOrderIndex,
    activeOrderProgress: num(raw.activeOrderProgress, 0, 0, CRAFT_ORDERS[activeOrderIndex].targetCount),
    activeRecipe, showcase,
    settings: {
      masterVolume: num(settings.masterVolume, defaults.masterVolume, 0, 1),
      asmrVolume: num(settings.asmrVolume, defaults.asmrVolume, 0, 1),
      ambientPreset: choice(settings.ambientPreset, ['off', 'rain', 'cafe_hearth'] as const, defaults.ambientPreset),
      ambientVolume: normalizeAmbientVolume(settings.ambientVolume),
      hapticsEnabled: bool(settings.hapticsEnabled, defaults.hapticsEnabled),
      visualProfile,
      dishSkin: unlockedKeys.includes(`dish:${dishSkin}`) ? dishSkin : defaults.dishSkin,
      highQuality: bool(settings.highQuality, defaults.highQuality),
      defaultTool: choice(settings.defaultTool === 'pinch' ? 'knead' : settings.defaultTool,
        ['knead', 'stretch', 'spoon', 'stamp', 'orbit'] as const, defaults.defaultTool),
    },
  };
}

export function migrateSaveData(raw: unknown): SaveDataV3 {
  try {
    return sanitize(fields(raw));
  } catch {
    return createDefaultSave();
  }
}
