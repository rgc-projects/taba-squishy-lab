import './ui/styles/base.css';
import './ui/styles/hud.css';
import './ui/styles/workshop.css';
import './ui/styles/modals.css';

import { sdk } from 'virtual:rgc-sdk';
import { GameEngine } from './core/GameEngine';
import type { SaveDataV3 } from './core/types';
import { PlatformBridge } from './platform/PlatformBridge';
import { decodeSaveCode, ProgressStore } from './platform/ProgressStore';
import { Telemetry } from './platform/Telemetry';
import { AsmrAudioEngine } from './render/audio/AsmrAudioEngine';
import { SquishyRenderer } from './render/SquishyRenderer';
import { VISUAL_PROFILES } from './render/profiles/VisualProfileRegistry';
import { CraftWorkshopDrawer } from './ui/CraftWorkshopDrawer';
import { HudView } from './ui/HudView';
import { SettingsModal } from './ui/SettingsModal';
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
const store = new ProgressStore();
const engine = new GameEngine({ now: Date.now });
engine.hydrateSave(store.load());
const audio = new AsmrAudioEngine(engine.bus, new PlatformBridge());
audio.applySettings(engine.settings);
const unlock = () => void audio.unlock();
const renderer = new SquishyRenderer(stage, engine, unlock);

function syncTheme() {
  const profile = VISUAL_PROFILES[engine.settings.visualProfile];
  document.documentElement.dataset.theme = profile.darkUi ? 'dark' : 'light';
}
syncTheme();
engine.bus.on('profile:changed', syncTheme);

const shop = new ShopGachaModal(app, engine);
const onLocked = () => shop.open('shop', '🔒 前往工坊商店或盲盒机解锁');
const showcase = new ShowcaseModal(app, engine, onLocked);
const settings = new SettingsModal(app, engine, {
  onLocked,
  onSaveNow: save,
  onResetSave: () => restore(store.reset()),
  onImportSave: code => {
    const data = decodeSaveCode(code);
    if (data) restore(data);
    return !!data;
  },
});
const hud = new HudView(app, engine, {
  onLocked,
  onOpenShop: () => shop.open(),
  onUserGesture: unlock,
  onToggleCraft: () => engine.mode === 'craft' ? engine.exitCraftMode() : engine.enterCraftMode(),
  onOpenShowcase: () => showcase.open(),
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
const splash = new SplashView(app, unlock, () => {
  welcome = false;
  telemetry.track('session_start');
  // The welcome bounce is not the player's first gesture.
  engine.pokeCenter(.65);
  hud.start();
  frameStudio();
});

// Use the clear band between the controls. The bag extends farther below the
// camera target than above it. Adjusting the FOV keeps thumbnail zoom independent.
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
  // Fit the largest packaged toy (about 4.1 units tall at camera distance 6.8).
  const requiredFov = Math.atan(.30 * h / space) * 360 / Math.PI;
  camera.fov = Math.max(camera.fov, requiredFov);
  camera.setViewOffset(w, h, 0, Math.round(h / 2 - top - space * .44), w, h);
}
frameStudio();
// The order switcher and flavor strip can change the clear band without a window resize.
const studioObserver = new ResizeObserver(frameStudio);
studioObserver.observe(hud.root.querySelector('.hud-top')!);
studioObserver.observe(hud.root.querySelector('.hud-bottom')!);
engine.bus.on('mode:changed', frameStudio);
engine.bus.on('cinema:changed', ({ enabled }) => {
  drawer.root.inert = enabled;
  frameStudio();
});
engine.bus.on('settings:changed', frameStudio);
window.addEventListener('resize', frameStudio);

function save() { store.save(engine.exportSave()); }
let restoring = false;
function restore(data: SaveDataV3) {
  restoring = true;
  try {
    engine.hydrateSave(data);
    hud.syncAll();
    settings.sync();
    shop.sync();
    save();
  } finally { restoring = false; }
}
const cloudSync = store.createCloudSync({ readLocal: () => engine.exportSave(), writeLocal: restore });
void sdk.init().then(() => {
  sdk.platform.signalGameReady();
  return cloudSync.pullAndMerge();
}).catch(() => telemetry.track('sync_unavailable'));

// Never persist a partial snapshot while hydration publishes events.
for (const event of ['showcase:updated', 'shop:unlocked', 'daily:claimed', 'gacha:drawn',
  'customer:delivered', 'tutorial:updated'] as const) {
  engine.bus.on(event, () => { if (!restoring) save(); });
}
engine.bus.on('craft:completed', save);
let day = Math.floor(Date.now() / 86_400_000);
function refreshDay() {
  const current = Math.floor(Date.now() / 86_400_000);
  if (current === day) return;
  day = current;
  hud.syncBadge();
  if (shop.isOpen()) shop.sync();
}
document.addEventListener('visibilitychange', refreshDay);
window.setInterval(() => {
  refreshDay();
  save();
  cloudSync.markDirty();
  void cloudSync.push();
}, 6000);
window.addEventListener('beforeunload', save);
window.addEventListener('keydown', event => {
  if (welcome || event.isComposing) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    if (shop.isOpen()) shop.close();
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
    mountDevVfxLab({ engine, renderer, clock });
  });
}

let lastTime = performance.now();
function frame(now: number) {
  const dtSec = Math.min(.05, Math.max(0, (now - lastTime) / 1000)) * clock.scale;
  lastTime = now;
  renderer.sampleInput(dtSec);
  engine.update(dtSec);
  renderer.render(engine.paused ? clock.step : dtSec);
  clock.step = 0;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
