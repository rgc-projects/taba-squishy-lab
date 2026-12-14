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

function guardCloudSync(sync: SyncCoordinator<SaveDataV3>) {
  let initialPullSucceeded = false;
  return {
    getCloudStatus: () => ({ ...sync.getSnapshot(), initialPullSucceeded }),
    markDirty: () => sync.markDirty(),
    async pullAndMerge() {
      initialPullSucceeded = false;
      initialPullSucceeded = (await sync.pullAndMerge()) === true;
      return initialPullSucceeded;
    },
    push(options?: Parameters<typeof sync.push>[0]) {
      return initialPullSucceeded ? sync.push(options) : Promise.resolve(false);
    },
  };
}

export class ProgressStore {
  private readonly store: DualSlotLocalStore<SaveDataV3>;
  private cloud?: ReturnType<typeof guardCloudSync>;
  private primaryWritten = false;
  private writeFailed = false;

  constructor(backend?: KeyValueStorageLike) {
    // The SDK swallows storage exceptions and can silently fall back to RAM. Verify its
    // actual serialized slots here, without building a second copy of the save.
    const storage = () => backend ?? globalThis.localStorage;
    this.store = sdk.storage.createLocalStore<SaveDataV3>({
      storageKey: STORAGE_KEY, legacyStorageKeys: LEGACY_KEYS, saveCodePrefix: PREFIX,
      createDefault: createDefaultSave, migrate: migrateSaveData,
      backend: {
        getItem: key => storage().getItem(key),
        removeItem: key => storage().removeItem(key),
        setItem: (key, value) => {
          try {
            const target = storage();
            target.setItem(key, value);
            if (target.getItem(key) !== value) this.writeFailed = true;
            else if (key === STORAGE_KEY) this.primaryWritten = true;
          } catch { this.writeFailed = true; }
        },
      },
    });
  }

  load(): SaveDataV3 {
    return this.store.load();
  }

  save(data: SaveData): boolean {
    this.primaryWritten = this.writeFailed = false;
    try {
      this.store.save(data.schemaVersion === 3 ? data : migrateSaveData(data));
      return this.primaryWritten && !this.writeFailed;
    } catch { return false; }
  }

  reset(): SaveDataV3 {
    return this.store.reset();
  }

  getCloudStatus() { return this.cloud?.getCloudStatus() ?? null; }

  createCloudSync(handlers: {
    readLocal: () => SaveDataV3;
    writeLocal: (data: SaveDataV3) => void;
  }) {
    const sync = sdk.storage.createCloudSync<SaveDataV3>({
      schemaVersion: 3, readLocal: handlers.readLocal,
      writeLocal: data => handlers.writeLocal(migrateSaveData(data)),
      isFreshEmpty: s => s.zenPoints === 0 && s.zenLevel === 1 && s.coins === 30 &&
        !s.completedOrderIds.length && !s.activeOrderProgress && !s.stats.totalSquishSec && !s.stats.totalCrafted &&
        !s.showcase.length && s.unlockedKeys.length === FREE_COUNT && !s.daily.lastClaimDay && !s.customerCompletedCount &&
        !s.tutorial.gestureHintSeen && !s.tutorial.shellHintSeen,
      scoreProgress: s => s.zenLevel * 1000 + s.zenPoints + s.completedOrderIds.length * 250
        + Math.floor(s.stats.totalSquishSec) + s.stats.totalCrafted * 25 + s.showcase.length
        + s.customerCompletedCount * 25 + (s.unlockedKeys.length - FREE_COUNT) * 10,
    });
    this.cloud = guardCloudSync(sync);
    return this.cloud;
  }
}
