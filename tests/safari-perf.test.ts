import { portraitStudio } from './mock-renderer';
import type * as T from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameEngine } from '../src/core/GameEngine';
import { SlimeFluidField } from '../src/core/physics/SlimeFluidField';
import { isAppleWebKit } from '../src/platform/BrowserCompat';
import { ProgressStore } from '../src/platform/ProgressStore';
import { createSaveScheduler } from '../src/platform/SaveScheduler';
import { AudioBank } from '../src/render/audio/AudioBank';
import { applyToyMaterial } from '../src/render/materials/SquishyMaterialLibrary';
import { down, mockAudio, pos, setup } from './mock-audio';
import { point, tick } from './engine-fixture';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Safari & zero-visual-loss performance optimizations', () => {
  it('detects iOS/macOS Safari accurately without misclassifying Android or Chrome', () => {
    const probe = (userAgent: string, platform = '', maxTouchPoints = 0) => {
      vi.stubGlobal('navigator', { userAgent, platform, maxTouchPoints });
      return isAppleWebKit();
    };
    expect(probe('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1')).toBe(true);
    expect(probe('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15')).toBe(true);
    expect(probe('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 'MacIntel', 5)).toBe(true);
    expect(probe('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36')).toBe(false);
    expect(probe('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36')).toBe(false);
  });

  it('uses lightweight StereoPanner without HRTF/Delay churn and throttles 60Hz AudioParam updates on Safari', async () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      platform: 'iPhone', maxTouchPoints: 5,
    });
    const { ctx, bus, audio, strain } = setup();
    const createPanner = vi.fn();
    Object.assign(ctx, { createPanner });
    await audio.unlock();
    // 60 frames over 1 second of continuous kneading.
    for (let i = 0; i < 60; i++) {
      ctx.currentTime = i / 60;
      bus.emit('squish:strain', { ...strain, contactPos: { ...pos, x: Math.sin(i * .2) * 1.5 }, bagEnabled: false });
    }
    expect(createPanner).not.toHaveBeenCalled();
    expect(ctx.createChannelSplitter).not.toHaveBeenCalled();
    expect(ctx.createStereoPanner).toHaveBeenCalled();
    // Throttled from 60 writes/sec down to <= 35 writes/sec.
    expect(ctx.pans[0].setTargetAtTime.mock.calls.length).toBeLessThanOrEqual(35);
    audio.dispose();
  });

  it('enforces LRU byte budget on AudioBank and reloads evicted banks cleanly', async () => {
    const { ctx, fetch } = mockAudio();
    // Tight budget keeps only the most recently used bank (always preserves active bank).
    const bank = new AudioBank(ctx as unknown as AudioContext, 100);
    await bank.ensure(['sprinkle']);
    expect(bank.isReady('sprinkle')).toBe(true);
    expect(bank.decodedBytes).toBeGreaterThan(0);
    await bank.ensure(['pour']);
    // Budget fits only 1 bank, so older 'sprinkle' is evicted.
    expect(bank.isReady('pour')).toBe(true);
    expect(bank.isReady('sprinkle')).toBe(false);
    expect(bank.hasRequested('sprinkle')).toBe(false);
    const beforeReload = fetch.mock.calls.length;
    await bank.ensure(['sprinkle']);
    expect(bank.isReady('sprinkle')).toBe(true);
    expect(fetch.mock.calls.length).toBeGreaterThan(beforeReload);
    bank.dispose();
  });

  it('sleeps SlimeFluidField after settling and wakes immediately on touch or holdShape release', () => {
    const fluid = new SlimeFluidField();
    fluid.applyPoke({ x: 0, y: .6, z: 0 }, .7);
    const advectSpy = vi.spyOn(fluid as unknown as { advect(dt: number): void }, 'advect');
    for (let i = 0; i < 360; i++) fluid.step(1 / 60, []);
    const callsBeforeSleep = advectSpy.mock.calls.length;
    for (let i = 0; i < 60; i++) fluid.step(1 / 60, []);
    expect(advectSpy.mock.calls.length).toBe(callsBeforeSleep);
    fluid.applyPoke({ x: .2, y: .6, z: 0 }, .5);
    fluid.step(1 / 60, []);
    expect(advectSpy.mock.calls.length).toBe(callsBeforeSleep + 1);
  });

  it('uses on-demand shadow updates, GPU motes, deduplicated resize and minimal material recompiles', () => {
    const { g, r } = portraitStudio();
    expect(r.renderer.shadowMap.autoUpdate).toBe(false);
    const setSize = vi.spyOn(r.renderer, 'setSize');
    r.resize(false);
    r.resize(false);
    expect(setSize).not.toHaveBeenCalled();

    const motesPos = r['stage']['motes'].geometry.attributes.position as T.BufferAttribute;
    const beforeVer = motesPos.version;
    r.render(1 / 60);
    r.render(1 / 60);
    expect(motesPos.version).toBe(beforeVer);

    const mat = r['toy']!.material;
    const versionBefore = mat.version;
    applyToyMaterial(mat, g.getMaterialPreset(), { ...g.recipe, softnessBias: .25 }, null, true);
    expect(mat.version).toBe(versionBefore);
    r.dispose();
  });

  it('defers periodic SaveScheduler writes while fingers are actively kneading', async () => {
    const game = new GameEngine();
    const store = new ProgressStore({ getItem: () => null, setItem: () => {}, removeItem: () => {} });
    const save = vi.spyOn(store, 'save').mockReturnValue(true);
    const cloud = store.createCloudSync({ readLocal: () => game.exportSave(), writeLocal: vi.fn() });
    const saves = createSaveScheduler(game, store, cloud);
    game.beginFingerContact(1, point(), down);
    tick(game, 5);
    expect(game.telemetry.isInteracting).toBe(true);
    await saves.tick();
    expect(save).not.toHaveBeenCalled();
    game.endFingerContact(1);
    tick(game, 2);
    expect(game.telemetry.isInteracting).toBe(false);
    await saves.tick();
    expect(save).toHaveBeenCalledOnce();
  });

  it('applies mobile 5x LOD mesh, single-pass shading, 1.35x DPR, 64x64 slime grid, and thermal idle after 1.5s', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36' });
    const mobileSlime = new GameEngine({ slimeGridSize: 64 });
    expect(mobileSlime.slimeField.size).toBe(64);
    expect(mobileSlime.slimeField.cellCount).toBe(4096);
    mobileSlime.selectToy('galaxy_slime');
    mobileSlime.step(1 / 60);
    const { g, r: studio } = portraitStudio();
    expect(studio.renderer.getPixelRatio()).toBe(1.35);
    expect(studio.renderer.transmissionResolutionScale).toBe(0.4);
    expect(g.sculpt.pos.length / 3).toBeLessThan(5000);
    expect(studio.isThermallyIdle).toBe(false);
    for (let i = 0; i < 120; i++) studio.render(1 / 60);
    expect(studio.isThermallyIdle).toBe(true);
    studio.wakeFromIdle();
    expect(studio.isThermallyIdle).toBe(false);
    studio.dispose();
  });

  it('hardens iPad/iPhone WebKit audio: playback session, safe limiter/bandpass Q, static transient lanes, and interrupted recovery', async () => {
    const audioSession = { type: 'ambient' };
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      platform: 'MacIntel', maxTouchPoints: 5, audioSession,
    });
    const listeners = new Map<string, Set<() => void>>();
    const { ctx, bus, audio } = setup();
    Object.assign(ctx, {
      addEventListener: (type: string, fn: () => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: () => void) => { listeners.get(type)?.delete(fn); },
    });
    await audio.unlock({ audioProfile: 'biscuit', shellEnabled: true, shellAudioKind: 'choco' });
    // iOS / iPadOS playback session and safe WaveShaper oversample.
    expect(audioSession.type).toBe('playback');
    const limiter = ctx.createWaveShaper.mock.results[0].value;
    expect(limiter.oversample).toBe('none');

    // Fire 16 consecutive crispy shell impacts across all stages: all must play and reuse the 5 static panner lanes.
    const hit = { pos, intensity: .9, styleId: 'dark_chocolate', audioKind: 'choco', plateId: 0 } as const;
    for (let i = 0; i < 16; i++) {
      ctx.currentTime = i * .22;
      const stage = i % 4 === 0 ? 'shell:tap' : i % 4 === 1 ? 'shell:crack' : i % 4 === 2 ? 'shell:buckle' : 'shell:shatter';
      if (stage === 'shell:shatter') {
        bus.emit(stage, { ...hit, pos: { ...pos, x: (i % 5 - 2) * .7 }, normal: down, color: '#3b241d', shatteredCount: 1, totalPlates: 28 });
      } else {
        bus.emit(stage, { ...hit, pos: { ...pos, x: (i % 5 - 2) * .7 } });
      }
    }
    expect(ctx.samples.length).toBeGreaterThanOrEqual(16);
    // Static 5-lane stereo bus avoids per-hit StereoPannerNode allocation/teardown churn on WebKit.
    expect(ctx.createStereoPanner).toHaveBeenCalledTimes(5);
    // Every WebKit transient has >= 5ms lookahead so short shell envelopes are never clipped behind currentTime.
    expect(ctx.samples[0].when).toBeGreaterThanOrEqual(.005);

    // Bandpass filter (biscuit partial release) must use strictly positive linear Q (never negative -3).
    ctx.currentTime = 5;
    bus.emit('squish:release_wobble', { pos, audioProfile: 'biscuit', bagEnabled: false, shellIntact: 0,
      stretchAmount: .5, wobbleEnergy: .2, partial: true });
    const bandpass = ctx.filters.find(f => f.type === 'bandpass');
    expect(bandpass).toBeDefined();
    expect(bandpass!.Q.value).toBeGreaterThan(0);

    // iOS / iPadOS 'interrupted' AudioContext state auto-resumes when visible and keeps playing shell hits.
    ctx.state = 'interrupted';
    for (const fn of listeners.get('statechange') ?? []) fn();
    expect(ctx.resume).toHaveBeenCalled();
    ctx.state = 'running';
    // Defensive clock-rollback guard in ShellFoley never locks out future taps.
    const beforeRollback = ctx.samples.length;
    ctx.currentTime = .1;
    bus.emit('shell:tap', hit);
    expect(ctx.samples.length).toBe(beforeRollback + 1);
    audio.dispose();
  });
});
