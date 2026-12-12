import { sdk } from 'virtual:rgc-sdk';
import { decodeSaveCode as decode, encodeSaveCode as encode } from '@rgc/game-kit/core';
import type { DualSlotLocalStore, KeyValueStorageLike, SyncCoordinator } from '@rgc/game-kit/sdk';
import { CRAFT_ORDERS } from '../core/data/orders';
import {
  ADDIN_CATALOG, DEFAULT_SETTINGS, defaultRecipe, GLAZE_PALETTES, MATERIAL_FINISHES,
  resolveShellStyle, savedRecipe, TOY_CATALOG,
} from '../core/data/toys';
import { SHOWCASE_LIMIT } from '../core/systems/CraftWorkshopSystem';
import { emptyStats } from '../core/systems/ProgressSystem';
import type { SaveDataV2, SavedRecipe, ShowcaseCreation } from '../core/types';

const STORAGE_KEY = 'rgc_taba_squishy_lab_save_v2';
const LEGACY_KEYS = ['rgc_taba_squishy_lab_save_v1', 'taba_squishy_lab_save_v1'];
const PREFIX = 'SQ2';

export function createDefaultSave(): SaveDataV2 {
  return {
    schemaVersion: 2, coins: 30, zenPoints: 0, zenLevel: 1, stats: emptyStats(),
    completedOrderIds: [], activeOrderIndex: 0, activeRecipe: savedRecipe(defaultRecipe('taba_paw')),
    showcase: [], settings: { ...DEFAULT_SETTINGS },
  };
}

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
}

function num(value: unknown, fallback = 0, min = 0, max = 1e9): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value)) : fallback;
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
      thumbnailDataUrl: typeof thumbnailDataUrl === 'string' && thumbnailDataUrl.startsWith('data:image/')
        ? thumbnailDataUrl : null,
    });
    if (items.length === SHOWCASE_LIMIT) break;
  }
  return items;
}

function sanitize(raw: Fields): SaveDataV2 {
  const stats = fields(raw.stats), settings = fields(raw.settings), defaults = DEFAULT_SETTINGS;
  const completed = Array.isArray(raw.completedOrderIds)
    ? raw.completedOrderIds.filter((id): id is string => CRAFT_ORDERS.some(def => def.id === id)) : [];
  return {
    schemaVersion: 2,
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
    activeOrderIndex: Math.floor(num(raw.activeOrderIndex)) % CRAFT_ORDERS.length,
    activeRecipe: readRecipe(raw.activeRecipe ?? raw.diy, raw.selectedToyId),
    showcase: readShowcase(raw.showcase),
    settings: {
      masterVolume: num(settings.masterVolume, defaults.masterVolume, 0, 1),
      asmrVolume: num(settings.asmrVolume, defaults.asmrVolume, 0, 1),
      hapticsEnabled: bool(settings.hapticsEnabled, defaults.hapticsEnabled),
      visualProfile: choice(settings.visualProfile,
        ['cream_atelier', 'sakura_patisserie', 'midnight_lofi'] as const, defaults.visualProfile, {
          cream_studio: 'cream_atelier', sakura_candy: 'sakura_patisserie', midnight_cozy: 'midnight_lofi',
        }),
      highQuality: bool(settings.highQuality, defaults.highQuality),
      defaultTool: choice(settings.defaultTool, ['knead', 'pinch', 'stretch', 'orbit'] as const, defaults.defaultTool),
    },
  };
}

export function migrateSaveData(raw: unknown): SaveDataV2 {
  try {
    return sanitize(fields(raw));
  } catch {
    return createDefaultSave();
  }
}

export function encodeSaveCode(save: SaveDataV2): string {
  return encode(migrateSaveData(save), PREFIX);
}

export function decodeSaveCode(code: string): SaveDataV2 | null {
  if (typeof code !== 'string' || !/^SQ2:[a-f0-9]{8}:[A-Za-z0-9+/]+={0,2}$/.test(code.trim())) return null;
  const raw = decode<unknown>(code, { expectedPrefix: PREFIX });
  if (fields(raw).schemaVersion !== 2) return null;
  return migrateSaveData(raw);
}

export class ProgressStore {
  private readonly store: DualSlotLocalStore<SaveDataV2>;

  constructor(backend?: KeyValueStorageLike) {
    this.store = sdk.storage.createLocalStore<SaveDataV2>({
      storageKey: STORAGE_KEY, legacyStorageKeys: LEGACY_KEYS, saveCodePrefix: PREFIX,
      createDefault: createDefaultSave, migrate: migrateSaveData, backend,
    });
  }

  load(): SaveDataV2 {
    return this.store.load();
  }

  save(data: SaveDataV2): void {
    this.store.save(data);
  }

  reset(): SaveDataV2 {
    return this.store.reset();
  }

  createCloudSync(handlers: {
    readLocal: () => SaveDataV2;
    writeLocal: (data: SaveDataV2) => void;
  }): SyncCoordinator<SaveDataV2> {
    return sdk.storage.createCloudSync<SaveDataV2>({
      schemaVersion: 2, ...handlers,
      isFreshEmpty: s => s.zenPoints === 0 && s.zenLevel === 1 && s.coins === 30 &&
        !s.completedOrderIds.length && !s.stats.totalSquishSec && !s.stats.totalCrafted && !s.showcase.length,
      scoreProgress: s => s.zenLevel * 1000 + s.zenPoints + s.completedOrderIds.length * 250
        + Math.floor(s.stats.totalSquishSec) + s.stats.totalCrafted * 25 + s.showcase.length,
    });
  }
}
