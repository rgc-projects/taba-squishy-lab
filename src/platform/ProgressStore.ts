import { sdk } from 'virtual:rgc-sdk';
import { decodeSaveCode as decode, encodeSaveCode as encode } from '@rgc/game-kit/core';
import type { DualSlotLocalStore, KeyValueStorageLike, SyncCoordinator } from '@rgc/game-kit/sdk';
import { createDefaultSave, migrateSaveData } from '../core/SaveData';
import type { SaveData, SaveDataV3 } from '../core/types';

export { createDefaultSave, migrateSaveData };

const STORAGE_KEY = 'rgc_taba_squishy_lab_save_v3';
const LEGACY_KEYS = ['rgc_taba_squishy_lab_save_v2', 'rgc_taba_squishy_lab_save_v1', 'taba_squishy_lab_save_v1'];
const PREFIX = 'SQ3';
const FREE_COUNT = createDefaultSave().unlockedKeys.length;

export function encodeSaveCode(save: SaveData): string {
  return encode(migrateSaveData(save), PREFIX);
}

export function decodeSaveCode(code: string): SaveDataV3 | null {
  if (typeof code !== 'string') return null;
  const match = /^(SQ[123]):([a-f0-9]{8}:)?[A-Za-z0-9+/]+={0,2}$/.exec(code.trim());
  if (!match) return null;
  const [, prefix, checksum] = match;
  if (!checksum && prefix !== 'SQ1') return null;
  const raw = decode<{ schemaVersion?: unknown }>(code, { expectedPrefix: prefix });
  const version = raw?.schemaVersion;
  if (version !== Number(prefix.slice(2)) && !(version === 3 && prefix === 'SQ2')) return null;
  return migrateSaveData(raw);
}

export class ProgressStore {
  private readonly store: DualSlotLocalStore<SaveDataV3>;

  constructor(backend?: KeyValueStorageLike) {
    this.store = sdk.storage.createLocalStore<SaveDataV3>({
      storageKey: STORAGE_KEY, legacyStorageKeys: LEGACY_KEYS, saveCodePrefix: PREFIX,
      createDefault: createDefaultSave, migrate: migrateSaveData, backend,
    });
  }

  load(): SaveDataV3 {
    return this.store.load();
  }

  save(data: SaveData): void {
    this.store.save(data.schemaVersion === 3 ? data : migrateSaveData(data));
  }

  reset(): SaveDataV3 {
    return this.store.reset();
  }

  createCloudSync(handlers: {
    readLocal: () => SaveDataV3;
    writeLocal: (data: SaveDataV3) => void;
  }): SyncCoordinator<SaveDataV3> {
    return sdk.storage.createCloudSync<SaveDataV3>({
      schemaVersion: 3, readLocal: handlers.readLocal,
      writeLocal: data => handlers.writeLocal(migrateSaveData(data)),
      isFreshEmpty: s => s.zenPoints === 0 && s.zenLevel === 1 && s.coins === 30 &&
        !s.completedOrderIds.length && !s.stats.totalSquishSec && !s.stats.totalCrafted && !s.showcase.length &&
        s.unlockedKeys.length === FREE_COUNT && !s.daily.lastClaimDay && !s.customerCompletedCount &&
        !s.tutorial.gestureHintSeen && !s.tutorial.shellHintSeen,
      scoreProgress: s => s.zenLevel * 1000 + s.zenPoints + s.completedOrderIds.length * 250
        + Math.floor(s.stats.totalSquishSec) + s.stats.totalCrafted * 25 + s.showcase.length
        + s.customerCompletedCount * 25 + (s.unlockedKeys.length - FREE_COUNT) * 10,
    });
  }
}
