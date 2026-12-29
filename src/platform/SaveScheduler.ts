import type { GameEngine } from '../core/GameEngine';
import type { SaveDataV3 } from '../core/types';
import type { ProgressStore } from './ProgressStore';

type CloudSync = ReturnType<ProgressStore['createCloudSync']>;

export function createSaveScheduler(engine: GameEngine, store: Pick<ProgressStore, 'save'>, cloud: CloudSync) {
  let revision = 0, localRevision = 0, cloudRevision = 0;
  let lastZen = engine.progress.zenPoints, localSaved = true;
  let restoring = false, pushing = false;
  let debounce: ReturnType<typeof setTimeout> | undefined;

  function changed() {
    if (!restoring) revision++;
  }

  function flush(force = false): boolean {
    if (restoring || engine.adRewards.isSettling) return false;
    clearTimeout(debounce);
    debounce = undefined;
    // Fractional Zen from a short contact may not cross a progress:zen threshold.
    if (lastZen !== engine.progress.zenPoints && localRevision === revision) changed();
    if (!force && localRevision === revision) return localSaved;
    lastZen = engine.progress.zenPoints;
    localRevision = revision;
    localSaved = store.save(engine.exportSave());
    return localSaved;
  }

  for (const event of ['diy:updated', 'settings:changed', 'progress:coins', 'progress:zen', 'order:progress'] as const) {
    engine.bus.on(event, changed);
  }
  engine.bus.on('showcase:updated', () => {
    if (restoring) return;
    changed();
    clearTimeout(debounce);
    debounce = setTimeout(flush, 900);
  });
  for (const event of ['shop:unlocked', 'daily:claimed', 'gacha:drawn', 'customer:delivered',
    'craft:completed', 'tutorial:updated', 'postcard:stamp', 'ad:reward_claimed'] as const) {
    engine.bus.on(event, () => {
      if (restoring) return;
      changed();
      flush();
    });
  }

  function restore(data: SaveDataV3, fromCloud = false) {
    // Hydration publishes several intermediate snapshots. Persist only the final one.
    restoring = true;
    try { engine.hydrateSave(data); }
    finally { restoring = false; }
    changed();
    if (fromCloud) cloudRevision = revision;
    flush();
  }

  async function tick() {
    if (debounce !== undefined || restoring || engine.adRewards.isSettling || engine.telemetry.isInteracting) return;
    flush();
    if (pushing || cloudRevision === revision) return;
    const status = cloud.getCloudStatus();
    if (!status.initialPullSucceeded || status.nextAutoSyncAtMs > Date.now()) return;
    const uploading = revision;
    pushing = true;
    try {
      if (!status.hasDirtyChanges) cloud.markDirty();
      // A new edit during this upload must still be queued on the next tick.
      if (await cloud.push()) cloudRevision = uploading;
    } finally { pushing = false; }
  }

  return { tick, restore, flush: () => flush(!localSaved), saveNow: () => flush(true) };
}
