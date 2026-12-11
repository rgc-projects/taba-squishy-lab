import './ui/styles/base.css';
import './ui/styles/hud.css';
import './ui/styles/modals.css';

import { sdk } from 'virtual:rgc-sdk';
import { GameEngine } from './core/GameEngine';
import { PlatformBridge } from './platform/PlatformBridge';
import { decodeSaveCode, ProgressStore } from './platform/ProgressStore';
import { Telemetry } from './platform/Telemetry';
import { AsmrAudioEngine } from './render/audio/AsmrAudioEngine';
import { SquishyRenderer } from './render/SquishyRenderer';
import { CodexModal } from './ui/CodexModal';
import { HudView } from './ui/HudView';
import { SettingsModal } from './ui/SettingsModal';
import { SplashView } from './ui/SplashView';

function bootstrap(): void {
  const app = document.getElementById('app');
  if (!app) return;

  const stage = document.createElement('div');
  stage.className = 'stage-root';
  app.appendChild(stage);

  const telemetry = new Telemetry();
  telemetry.installGlobalHandlers();
  telemetry.track('app_boot');

  const store = new ProgressStore();
  const platform = new PlatformBridge();
  const engine = new GameEngine();
  engine.hydrateSave(store.load());

  const cloudSync = store.createCloudSync({
    readLocal: () => engine.exportSave(),
    writeLocal: (next) => {
      store.save(next);
      engine.hydrateSave(next);
      hud.syncAll();
    },
  });
  void sdk.init().then(() => {
    sdk.platform.signalGameReady();
    void cloudSync.pullAndMerge();
  });

  const audio = new AsmrAudioEngine(engine.bus, platform);
  audio.applySettings(engine.settings);

  const unlockAudio = () => audio.unlock();

  const renderer = new SquishyRenderer(stage, engine, unlockAudio);

  const codex = new CodexModal(app, engine);
  const settingsModal = new SettingsModal(app, engine, {
    onSaveNow: () => store.save(engine.exportSave()),
    onResetSave: () => {
      const fresh = store.reset();
      engine.hydrateSave(fresh);
      hud.syncAll();
    },
    onImportSave: (code) => {
      const parsed = decodeSaveCode(code);
      if (!parsed) return false;
      store.save(parsed);
      engine.hydrateSave(parsed);
      hud.syncAll();
      return true;
    },
  });

  const hud = new HudView(app, engine, {
    onOpenCodex: () => codex.open(),
    onOpenSettings: () => settingsModal.open(),
    onUserGesture: unlockAudio,
    onRefreshAppearance: () => renderer.refreshAppearance(),
  });

  new SplashView(app, () => {
    unlockAudio();
    telemetry.track('session_start');
    // Gentle welcoming bounce on entry
    engine.pokeCenter(3.2);
  });

  // Periodic autosave & unload flush
  const saveInterval = window.setInterval(() => {
    store.save(engine.exportSave());
    cloudSync.markDirty();
    void cloudSync.push();
  }, 6000);
  window.addEventListener('beforeunload', () => {
    window.clearInterval(saveInterval);
    store.save(engine.exportSave());
  });

  window.addEventListener('resize', () => renderer.resize());
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (codex.isOpen()) codex.close();
      if (settingsModal.isOpen()) settingsModal.close();
    }
  });

  // DEV-only Physics & VFX Lab (100% tree-shaken out of production build!)
  if (import.meta.env.DEV) {
    void import('./dev/DevVfxLab').then(({ mountDevVfxLab }) => {
      mountDevVfxLab({ engine, renderer });
    });
  }

  // Main render loop (physics strictly stepped via FixedStepAccumulator inside engine.update)
  let lastTime = performance.now();
  const frame = (now: number) => {
    const dtSec = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    engine.update(dtSec);
    renderer.render(dtSec);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

bootstrap();
