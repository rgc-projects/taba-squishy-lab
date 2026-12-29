import './polyfills';
import './ui/styles/base.css';
import './ui/styles/hud.css';
import './ui/styles/workshop.css';
import './ui/styles/modals.css';
import './ui/styles/share.css';

import { sdk } from 'virtual:rgc-sdk';
import { createAdLoadingOverlay } from '@rgc/game-kit/sdk';
import { GameEngine } from './core/GameEngine';
import { decodeRecipeCode } from './core/RecipeCode';
import { localDayKey } from './core/systems/EconomySystem';
import type { SaveDataV3 } from './core/types';
import { isAppleWebKit, isMobileDevice } from './platform/BrowserCompat';
import { PlatformBridge } from './platform/PlatformBridge';
import { decodeSaveCode, ProgressStore } from './platform/ProgressStore';
import { RewardedAdService } from './platform/RewardedAdService';
import { createSaveScheduler } from './platform/SaveScheduler';
import { Telemetry } from './platform/Telemetry';
import { AsmrAudioEngine } from './render/audio/AsmrAudioEngine';
import { SquishyRenderer } from './render/SquishyRenderer';
import { VISUAL_PROFILES } from './render/profiles/VisualProfileRegistry';
import { CraftWorkshopDrawer } from './ui/CraftWorkshopDrawer';
import { HudView } from './ui/HudView';
import { SettingsModal } from './ui/SettingsModal';
import { SharePostcardModal } from './ui/SharePostcardModal';
import { ShopGachaModal } from './ui/ShopGachaModal';
import { ShowcaseModal } from './ui/ShowcaseModal';
import { SplashView } from './ui/SplashView';

const app = document.getElementById('app')!;
const stage = document.createElement('div');
stage.className = 'stage-root';
app.append(stage);

const telemetry = new Telemetry();
telemetry.installGlobalHandlers();
telemetry.track('app_boot');
const mobileRuntime = isMobileDevice();
const store = new ProgressStore();
const engine = new GameEngine({ now: Date.now, slimeGridSize: mobileRuntime ? 64 : 96 });
function coatFreshOpeningPaw(save: SaveDataV3) {
  if (save.stats.totalSquishSec === 0 && !save.completedOrderIds.length
    && save.activeRecipe.toyId === 'taba_paw' && !save.tutorial.shellHintSeen) {
    engine.updateRecipe({ shellEnabled: true });
  }
}
const initialSave = store.load();
engine.hydrateSave(initialSave);
coatFreshOpeningPaw(initialSave);
const platform = new PlatformBridge();
const audio = new AsmrAudioEngine(engine.bus, platform, { observeVisibility: false });
audio.applySettings(engine.settings);
const unlock = () => {
  void audio.unlock({
    audioProfile: engine.getCurrentToy().audioProfile, bagEnabled: engine.recipe.bagEnabled,
    shellEnabled: engine.recipe.shellEnabled, shellAudioKind: engine.shell.audioKind, mode: engine.mode,
  });
  ads.schedulePreload();
};
const renderer = new SquishyRenderer(stage, engine, unlock);

function syncTheme() {
  const profile = VISUAL_PROFILES[engine.settings.visualProfile];
  document.documentElement.dataset.theme = profile.darkUi ? 'dark' : 'light';
}
if (isAppleWebKit()) document.documentElement.dataset.webkit = 'safari';
if (mobileRuntime) document.documentElement.dataset.mobile = '1';
syncTheme();
engine.bus.on('profile:changed', syncTheme);

let adActive = false;
let platformPaused = false;
const ads = new RewardedAdService({
  engine,
  setAdActive: active => { adActive = active; syncLifecycle(); },
  flushSave: () => saves.flush(),
});
// A body-level z-index cannot cover the shop's native modal dialog.
const adDialog = document.createElement('dialog');
adDialog.className = 'ad-dialog';
adDialog.addEventListener('cancel', event => event.preventDefault());
const useModal = typeof adDialog.showModal === 'function';
if (useModal) document.body.append(adDialog);
const adOverlay = createAdLoadingOverlay({ container: useModal ? adDialog : document.body });
ads.subscribe(() => {
  const busy = ads.busy;
  adOverlay.setVisible(busy);
  if (useModal && busy !== adDialog.open) {
    if (busy) adDialog.showModal();
    else adDialog.close();
  }
});
function blockAdInput(event: Event) {
  if (!ads.busy) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}
for (const type of ['keydown', 'click', 'pointerdown', 'cancel']) {
  window.addEventListener(type, blockAdInput, true);
}
const shop = new ShopGachaModal(app, engine, ads, msg => hud.showToast(msg));
const onLocked = (dish?: string) => shop.open(
  'shop',
  ads.enabled ? '🎬 限定模具与主题看 1 次视频永久解锁，色釉/配料/瓷盘可用糖果币或盲盒解锁' : '🔒 前往工坊商店或盲盒机解锁',
  dish,
);
const share = new SharePostcardModal(app, engine, {
  capturePhoto: () => renderer.captureStudioPhoto(640),
  shareNative: payload => platform.share(payload),
  showToast: msg => hud.showToast(msg),
});
const showcase = new ShowcaseModal(app, engine, onLocked,
  item => share.openCreation(item), () => share.openCurrent(true));
const settings = new SettingsModal(app, engine, {
  onLocked,
  onSaveNow: () => saves.saveNow(),
  onResetSave: () => restore(store.reset()),
  onImportSave: code => {
    const data = decodeSaveCode(code);
    if (data) restore(data);
    return !!data;
  },
});
const hud = new HudView(app, engine, {
  ads,
  onLocked,
  onOpenShop: () => shop.open(),
  onUserGesture: unlock,
  onToggleCraft: () => engine.mode === 'craft' ? engine.exitCraftMode() : engine.enterCraftMode(),
  onOpenShowcase: () => showcase.open(),
  onOpenShare: () => share.openCurrent(),
  onOpenSettings: () => settings.open(),
  onQuickSnapshot: () => {
    const item = engine.saveCurrentToShowcase(undefined, renderer.captureThumbnail());
    hud.showToast(`📸 已收藏 · ${item.name}`);
  },
});
const drawer = new CraftWorkshopDrawer(app, engine, {
  onLocked,
  showToast: message => hud.showToast(message),
  onCompleteCraft: name => engine.completeCraftToShowcase(name, renderer.captureThumbnail()),
});

let welcome = true;
const shared = decodeRecipeCode(new URLSearchParams(window.location.search).get('recipe') ?? '');
let sharedSelection: typeof engine.recipe | undefined;
const splash = new SplashView(app, () => {
  if (shared) {
    engine.applySharedRecipe(shared);
    sharedSelection = engine.recipe;
  }
  unlock();
}, () => {
  welcome = false;
  telemetry.track('session_start');
  // The welcome bounce is not the player's first gesture.
  engine.pokeCenter(.65);
  hud.start();
  if (shared) hud.showToast('🎁 已载入好友同款捏捏！');
  frameStudio();
});

// Fit the bag between the controls without changing thumbnail zoom.
function frameStudio() {
  renderer.resize(hud.isZen);
  if (hud.isZen) return;
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  const lower = welcome ? splash.root.querySelector<HTMLElement>('.splash-card')! :
    engine.mode === 'craft' ? drawer.root : hud.root.querySelector<HTMLElement>('.hud-bottom')!;
  const top = welcome ? 0 : hud.root.querySelector('.hud-actions')!.getBoundingClientRect().bottom;
  const space = Math.max(h * .25, lower.offsetTop - top);
  const camera = renderer.camera;
  // Fit the 5.26-unit plate and near seal between the controls, never zoom mid-stroke.
  const requiredFov = Math.atan(Math.max(.425 * h / space, .415 * h / w)) * 360 / Math.PI;
  camera.fov = Math.max(camera.fov, requiredFov);
  camera.setViewOffset(w, h, 0, Math.round(h / 2 - top - space * .41), w, h);
}
frameStudio();
// The order switcher and flavor strip can change the clear band without a window resize.
const studioObserver = new ResizeObserver(frameStudio);
studioObserver.observe(hud.root.querySelector('.hud-top')!);
studioObserver.observe(hud.root.querySelector('.hud-bottom')!);
engine.bus.on('mode:changed', frameStudio);
engine.bus.on('diy:updated', frameStudio);
engine.bus.on('cinema:changed', ({ enabled }) => {
  drawer.root.inert = enabled;
  frameStudio();
});
engine.bus.on('settings:changed', frameStudio);
function resize() { platform.applySafeInsets(); frameStudio(); }
window.addEventListener('resize', resize);

function restore(data: SaveDataV3, fromCloud = false) {
  saves.restore(data, fromCloud);
  coatFreshOpeningPaw(data);
  hud.syncAll();
  settings.sync();
  shop.sync();
}
const cloudSync = store.createCloudSync({ readLocal: () => engine.exportSave(), writeLocal: data => {
  // A late startup pull may change ownership while the shared toy is already on screen.
  const keepShared = engine.recipe === sharedSelection;
  restore(data, true);
  if (shared && keepShared) engine.applySharedRecipe(shared);
} });
const saves = createSaveScheduler(engine, store, cloudSync);
void sdk.init().then(() => {
  ads.refreshAvailability();
  resize();
  sdk.platform.signalGameReady();
  return cloudSync.pullAndMerge();
}).catch(() => telemetry.track('sync_unavailable'));

let day = localDayKey(Date.now());
function refreshDay() {
  const current = localDayKey(Date.now());
  if (current === day) return;
  day = current;
  engine.customerOrders.refreshDay();
  hud.syncBadge();
  if (shop.isOpen()) shop.sync();
}
window.setInterval(() => {
  if (rafId === undefined) return;
  refreshDay();
  void saves.tick().catch(() => telemetry.track('sync_unavailable'));
}, 20000);
window.addEventListener('beforeunload', () => saves.flush());
window.addEventListener('keydown', event => {
  if (welcome || event.isComposing) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    if (share.isOpen()) share.close();
    else if (shop.isOpen()) shop.close();
    else if (settings.isOpen()) settings.close();
    else if (showcase.isOpen()) showcase.close();
    else if (hud.isZen) hud.setZen(false);
    else engine.exitCraftMode();
  } else if (event.key.toLowerCase() === 'r' && !event.ctrlKey && !event.metaKey && !event.altKey
    && !(event.target instanceof HTMLElement && event.target.matches('input, textarea, select, [contenteditable]'))) {
    engine.resetShape();
  }
});

const clock = { scale: 1, step: 0 };
if (import.meta.env.DEV) {
  void import('./dev/DevVfxLab').then(({ mountDevVfxLab }) => {
    mountDevVfxLab({ engine, renderer, audio, clock, openShare: () => share.openCurrent() });
  });
}

app.addEventListener('pointerdown', () => {
  renderer.wakeFromIdle();
  // Guard against missed focus events on iOS/iPadOS after transient overlays/banners.
  if (platformPaused && !document.hidden && !adActive) {
    platformPaused = false;
    syncLifecycle();
  }
}, { capture: true, passive: true });
let lastTime = 0;
let rafId: number | undefined;
function frame(now: number) {
  rafId = requestAnimationFrame(frame);
  if (shop.isOpen() || settings.isOpen() || showcase.isOpen() || share.isOpen()) {
    lastTime = now;
    return;
  }
  const frameMs = Math.max(0, now - lastTime);
  // Never gate active vsync frames (avoids 60Hz->30fps / 90Hz->45fps judder);
  // only drop to 20/30fps once the scene has settled completely idle for 1.5s.
  if (renderer.isThermallyIdle && frameMs < (mobileRuntime ? 50 : 33)) return;
  const dtSec = Math.min(.05, frameMs / 1000) * clock.scale;
  lastTime = now;
  renderer.sampleInput(dtSec);
  engine.update(dtSec);
  renderer.render(engine.paused ? clock.step : dtSec, frameMs);
  clock.step = 0;
}

function syncLifecycle() {
  if (document.hidden || platformPaused || adActive) {
    renderer.cancelInput();
    saves.flush();
    if (rafId === undefined) return;
    cancelAnimationFrame(rafId);
    rafId = undefined;
    void audio.suspend();
  } else if (rafId === undefined) {
    refreshDay();
    lastTime = performance.now();
    rafId = requestAnimationFrame(frame);
    void audio.resume();
  }
}
platform.bindLifecycle({
  onPause() { platformPaused = true; syncLifecycle(); },
  onResume() { platformPaused = false; ads.refreshAvailability(); syncLifecycle(); },
});
document.addEventListener('visibilitychange', syncLifecycle);
syncLifecycle();
window.dispatchEvent(new Event('studio-ready'));
