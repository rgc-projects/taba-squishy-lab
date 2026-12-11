import { sdk } from 'virtual:rgc-sdk';
import {
  decodeSaveCode as coreDecodeSaveCode,
  encodeSaveCode as coreEncodeSaveCode,
} from '@rgc/game-kit/core';
import type { DualSlotLocalStore, SyncCoordinator } from '@rgc/game-kit/sdk';
import { DEFAULT_SETTINGS } from '../core/GameEngine';
import type { SaveDataV1, ToyId } from '../core/types';

const LEGACY_STORAGE_KEY = 'taba_squishy_lab_save_v1';
const VALID_TOYS: ToyId[] = ['taba_paw', 'crispy_berry', 'slow_pudding', 'boba_slime', 'custom_bun'];

export function createDefaultSave(): SaveDataV1 {
  return {
    schemaVersion: 1,
    coins: 30,
    zenPoints: 0,
    zenLevel: 1,
    unlockedToyIds: [...VALID_TOYS],
    stats: {
      totalSquishSec: 0,
      totalShellShatters: 0,
      totalBubblePops: 0,
      totalStretches: 0,
      bagKneadSec: 0,
    },
    completedOrderIds: [],
    activeOrderIndex: 0,
    selectedToyId: 'taba_paw',
    diy: {
      colorId: 'sakura_pink',
      bagEnabled: true,
      shellEnabled: false,
      holdShape: false,
      addin: 'glitter',
      softnessBias: 0,
    },
    settings: { ...DEFAULT_SETTINGS },
  };
}

/**
 * Pure migration and sanitization pipeline for persisted save JSON.
 * Guarantees forward/backward compatibility and never throws on malformed input.
 */
export function migrateSaveData(raw: unknown): SaveDataV1 {
  const base = createDefaultSave();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;

  const num = (val: unknown, fallback: number, min = 0, max = 1e9): number => {
    if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
    return Math.max(min, Math.min(max, val));
  };

  const selectedToyId =
    typeof obj.selectedToyId === 'string' && VALID_TOYS.includes(obj.selectedToyId as ToyId)
      ? (obj.selectedToyId as ToyId)
      : base.selectedToyId;

  const statsObj = (obj.stats && typeof obj.stats === 'object' ? obj.stats : {}) as Record<
    string,
    unknown
  >;
  const diyObj = (obj.diy && typeof obj.diy === 'object' ? obj.diy : {}) as Record<string, unknown>;
  const settingsObj = (
    obj.settings && typeof obj.settings === 'object' ? obj.settings : {}
  ) as Record<string, unknown>;

  const validAddins = ['none', 'glitter', 'pearls', 'sprinkles'] as const;
  const addin =
    typeof diyObj.addin === 'string' && (validAddins as readonly string[]).includes(diyObj.addin)
      ? (diyObj.addin as SaveDataV1['diy']['addin'])
      : base.diy.addin;

  const validProfiles = ['cream_studio', 'sakura_candy', 'midnight_cozy'] as const;
  const visualProfile =
    typeof settingsObj.visualProfile === 'string' &&
    (validProfiles as readonly string[]).includes(settingsObj.visualProfile)
      ? (settingsObj.visualProfile as SaveDataV1['settings']['visualProfile'])
      : base.settings.visualProfile;

  const validTools = ['knead', 'pinch', 'stretch', 'orbit'] as const;
  const defaultTool =
    typeof settingsObj.defaultTool === 'string' &&
    (validTools as readonly string[]).includes(settingsObj.defaultTool)
      ? (settingsObj.defaultTool as SaveDataV1['settings']['defaultTool'])
      : base.settings.defaultTool;

  return {
    schemaVersion: 1,
    coins: Math.floor(num(obj.coins, base.coins)),
    zenPoints: Math.floor(num(obj.zenPoints, base.zenPoints)),
    zenLevel: Math.floor(num(obj.zenLevel, base.zenLevel, 1, 999)),
    unlockedToyIds: [...VALID_TOYS],
    stats: {
      totalSquishSec: num(statsObj.totalSquishSec, 0),
      totalShellShatters: Math.floor(num(statsObj.totalShellShatters, 0)),
      totalBubblePops: Math.floor(num(statsObj.totalBubblePops, 0)),
      totalStretches: Math.floor(num(statsObj.totalStretches, 0)),
      bagKneadSec: num(statsObj.bagKneadSec, 0),
    },
    completedOrderIds: Array.isArray(obj.completedOrderIds)
      ? obj.completedOrderIds.filter((x): x is string => typeof x === 'string').slice(0, 64)
      : [],
    activeOrderIndex: Math.floor(num(obj.activeOrderIndex, 0, 0, 100)),
    selectedToyId,
    diy: {
      colorId: typeof diyObj.colorId === 'string' ? diyObj.colorId : base.diy.colorId,
      bagEnabled: typeof diyObj.bagEnabled === 'boolean' ? diyObj.bagEnabled : base.diy.bagEnabled,
      shellEnabled:
        typeof diyObj.shellEnabled === 'boolean' ? diyObj.shellEnabled : base.diy.shellEnabled,
      holdShape: typeof diyObj.holdShape === 'boolean' ? diyObj.holdShape : base.diy.holdShape,
      addin,
      softnessBias: num(diyObj.softnessBias, 0, -0.5, 0.5),
    },
    settings: {
      masterVolume: num(settingsObj.masterVolume, base.settings.masterVolume, 0, 1),
      asmrVolume: num(settingsObj.asmrVolume, base.settings.asmrVolume, 0, 1),
      hapticsEnabled:
        typeof settingsObj.hapticsEnabled === 'boolean'
          ? settingsObj.hapticsEnabled
          : base.settings.hapticsEnabled,
      visualProfile,
      highQuality:
        typeof settingsObj.highQuality === 'boolean'
          ? settingsObj.highQuality
          : base.settings.highQuality,
      defaultTool,
    },
  };
}

export function encodeSaveCode(save: SaveDataV1): string {
  return coreEncodeSaveCode(save, 'SQ1');
}

export function decodeSaveCode(code: string): SaveDataV1 | null {
  return coreDecodeSaveCode<SaveDataV1>(code, {
    expectedPrefix: 'SQ1',
    migrate: migrateSaveData,
  });
}

/**
 * Dual-slot local store backed by `@rgc/game-kit/sdk` with seamless inheritance of
 * legacy `taba_squishy_lab_save_v1` saves and pluggable cloud sync support.
 */
export class ProgressStore {
  private readonly store: DualSlotLocalStore<SaveDataV1>;

  constructor() {
    this.store = sdk.storage.createLocalStore<SaveDataV1>({
      storageKey: 'rgc_taba_squishy_lab_save_v1',
      legacyStorageKeys: [LEGACY_STORAGE_KEY],
      saveCodePrefix: 'SQ1',
      createDefault: createDefaultSave,
      migrate: migrateSaveData,
    });
  }

  load(): SaveDataV1 {
    return this.store.load();
  }

  save(data: SaveDataV1): void {
    this.store.save(data);
  }

  reset(): SaveDataV1 {
    return this.store.reset();
  }

  createCloudSync(handlers: {
    readLocal: () => SaveDataV1;
    writeLocal: (data: SaveDataV1) => void;
  }): SyncCoordinator<SaveDataV1> {
    return sdk.storage.createCloudSync<SaveDataV1>({
      schemaVersion: 1,
      readLocal: handlers.readLocal,
      writeLocal: handlers.writeLocal,
      isFreshEmpty: (s) =>
        s.zenPoints === 0 &&
        s.zenLevel === 1 &&
        s.coins === 30 &&
        s.completedOrderIds.length === 0 &&
        s.stats.totalSquishSec === 0,
      scoreProgress: (s) =>
        s.zenLevel * 1000 +
        s.zenPoints +
        s.completedOrderIds.length * 250 +
        Math.floor(s.stats.totalSquishSec),
    });
  }
}
