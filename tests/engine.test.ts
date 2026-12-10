import { describe, expect, it } from 'vitest';
import { FixedStepAccumulator } from '../src/core/FixedStepAccumulator';
import { GameEngine } from '../src/core/GameEngine';
import { SlimeFluidField } from '../src/core/physics/SlimeFluidField';
import type { FingerContact } from '../src/core/types';
import {
  createDefaultSave,
  decodeSaveCode,
  encodeSaveCode,
  migrateSaveData,
} from '../src/platform/ProgressStore';

describe('SculptClayEngine (1:1 Large Viscoplastic Deformation)', () => {
  it('smashes flat dramatically when pressed down and spreads outward like a real squishy', () => {
    const engine = new GameEngine({ seed: 7 });
    engine.selectToy('taba_paw');
    const before = engine.sculpt.computeBounds();
    const initialHeight = before.maxY - before.minY;

    // Press straight down on center for 0.6s
    engine.beginFingerContact(1, { x: 0, y: before.maxY * 0.85, z: 0 }, { x: 0, y: -1, z: 0 }, 'knead', 0.95);
    for (let i = 0; i < 36; i++) {
      engine.stepFixed(1 / 60);
    }
    engine.endFingerContact(1);

    const after = engine.sculpt.computeBounds();
    // Should deform deeply (not tiny 5% jello wiggle!)
    expect(after.maxY).toBeLessThan(before.maxY - initialHeight * 0.25);
    // Zero NaNs
    for (let i = 0; i < engine.sculpt.pos.length; i++) {
      expect(Number.isFinite(engine.sculpt.pos[i])).toBe(true);
    }
  });

  it('stretches 1:1 dramatically when grabbed and pulled outward', () => {
    const engine = new GameEngine({ seed: 11 });
    engine.selectToy('taba_paw');
    const before = engine.sculpt.computeBounds();

    engine.beginFingerContact(1, { x: 1.1, y: 0.9, z: 0 }, { x: 1, y: 0, z: 0 }, 'stretch', 0.95);
    for (let i = 1; i <= 30; i++) {
      const pullX = 1.1 + (i / 30) * 1.15;
      engine.moveFingerContact(1, { x: pullX, y: 1.15, z: 0 }, { x: 1, y: 0.2, z: 0 }, { x: 2.2, y: 0.4, z: 0 }, 0.95);
      engine.stepFixed(1 / 60);
    }
    const after = engine.sculpt.computeBounds();
    expect(after.maxX).toBeGreaterThan(before.maxX + 0.65);
    engine.endFingerContact(1);
  });

  it('pinches into an hourglass waist with dramatic upward bulge under 2 opposing fingers', () => {
    const engine = new GameEngine({ seed: 23 });
    engine.selectToy('taba_paw');
    const before = engine.sculpt.computeBounds();

    for (let i = 0; i < 36; i++) {
      const x = 1.2 - (i / 36) * 0.55;
      const fingers: FingerContact[] = [
        {
          id: 1,
          mode: 'knead',
          pos: { x: -x, y: 0.85, z: 0 },
          pushDir: { x: 1, y: -0.05, z: 0 },
          vel: { x: 1.2, y: 0, z: 0 },
          radius: 0.66,
          pressure: 0.95,
        },
        {
          id: 2,
          mode: 'knead',
          pos: { x, y: 0.85, z: 0 },
          pushDir: { x: -1, y: -0.05, z: 0 },
          vel: { x: -1.2, y: 0, z: 0 },
          radius: 0.66,
          pressure: 0.95,
        },
      ];
      engine.sculpt.step(1 / 60, fingers, 0);
    }

    const after = engine.sculpt.computeBounds();
    // Center bulges UPWARD noticeably while sides pinch inward AND stays cleanly bounded (never explodes!)
    expect(after.maxY).toBeGreaterThan(before.maxY + 0.12);
    expect(after.maxY).toBeLessThanOrEqual(2.36);
    expect(after.maxX - after.minX).toBeLessThan((before.maxX - before.minX) * 0.88);
  });

  it('holds sculpted shape permanently when holdShape=true and recovers smoothly when false', () => {
    const engine = new GameEngine({ seed: 31 });
    engine.selectToy('slow_pudding');
    engine.updateDiy({ holdShape: true });
    const restMaxY = engine.sculpt.computeBounds().maxY;

    engine.pokeCenter(0.55);
    const dentedY = engine.sculpt.computeBounds().maxY;
    expect(dentedY).toBeLessThan(restMaxY - 0.15);

    // Wait 2 seconds in holdShape clay mode -> dent MUST stay!
    for (let i = 0; i < 120; i++) engine.stepFixed(1 / 60);
    expect(engine.sculpt.computeBounds().maxY).toBeCloseTo(dentedY, 2);

    // Switch back to slow-rise -> breathes back upward smoothly!
    engine.updateDiy({ holdShape: false });
    for (let i = 0; i < 240; i++) engine.stepFixed(1 / 60);
    expect(engine.sculpt.computeBounds().maxY).toBeGreaterThan(dentedY + 0.08);
  });
});

describe('SlimeFluidField (2.5D Advection & Heightfield Slime Pool)', () => {
  it('carves deep glossy finger trenches and advects marbled galaxy dye along multi-finger drag', () => {
    const field = new SlimeFluidField();
    const centerIdx = 40 * field.size + 40;
    const initialH = field.height[centerIdx];
    const initialDyeR = field.dyeR[centerIdx];

    for (let i = 0; i < 24; i++) {
      const fx = -0.6 + (i / 24) * 1.2;
      field.step(1 / 60, [
        {
          id: 1,
          mode: 'knead',
          pos: { x: fx, y: 0.5, z: 0 },
          pushDir: { x: 0, y: -1, z: 0 },
          vel: { x: 3.0, y: 0, z: 0 },
          radius: 0.6,
          pressure: 0.95,
        },
      ]);
    }

    // Center trench was visibly carved deep and dye advected
    expect(field.height[centerIdx]).toBeLessThan(initialH - 0.18);
    expect(field.dyeR[centerIdx]).not.toBeCloseTo(initialDyeR, 3);
  });
});

describe('Multi-Finger Crispy Shell, Bubbles & Save Migration', () => {
  it('shatters crispy wax shell and pops bubbles inside boba_slime with multiple fingers', () => {
    const engine = new GameEngine({ seed: 42 });
    engine.selectToy('crispy_berry');
    let shatters = 0;
    engine.bus.on('shell:shatter', () => shatters++);

    engine.beginFingerContact(1, { x: -0.45, y: 1.5, z: 0 }, { x: 0.4, y: -0.9, z: 0 }, 'knead', 0.95);
    engine.beginFingerContact(2, { x: 0.45, y: 1.5, z: 0 }, { x: -0.4, y: -0.9, z: 0 }, 'knead', 0.95);
    for (let i = 0; i < 65; i++) engine.stepFixed(1 / 60);
    engine.clearAllFingers();
    expect(shatters).toBeGreaterThan(0);

    engine.selectToy('boba_slime');
    let pops = 0;
    engine.bus.on('bubble:pop', () => pops++);
    engine.beginFingerContact(1, { x: 0.4, y: 0.6, z: 0.2 }, { x: 0, y: -1, z: 0 }, 'knead', 0.95);
    engine.beginFingerContact(2, { x: -0.4, y: 0.6, z: -0.2 }, { x: 0, y: -1, z: 0 }, 'knead', 0.95);
    for (let i = 0; i < 60; i++) engine.stepFixed(1 / 60);
    engine.clearAllFingers();
    expect(pops).toBeGreaterThan(0);
  });

  it('accumulates high-Hz frame deltas and roundtrips save codes with holdShape', () => {
    const acc = new FixedStepAccumulator(1 / 60, 4);
    let steps = 0;
    for (let i = 0; i < 144; i++) steps += acc.advance(1 / 144, () => {});
    expect(steps).toBeGreaterThanOrEqual(59);
    expect(steps).toBeLessThanOrEqual(61);

    const sanitized = migrateSaveData({ coins: -5, diy: { holdShape: true } });
    expect(sanitized.coins).toBe(0);
    expect(sanitized.diy.holdShape).toBe(true);

    const save = createDefaultSave();
    save.diy.holdShape = true;
    save.coins = 188;
    const decoded = decodeSaveCode(encodeSaveCode(save));
    expect(decoded?.diy.holdShape).toBe(true);
    expect(decoded?.coins).toBe(188);
  });
});
