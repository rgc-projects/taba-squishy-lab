import { GameEngine } from '../src/core/GameEngine';
import type { FingerContact, ToyId } from '../src/core/types';

export const dt = 1 / 60;
export const down = { x: 0, y: -1, z: 0 };
export const point = (x = 0, y = 1.5, z = 0) => ({ x, y, z });
export const finger = (id: number, x = 0, y = 1.5, z = 0): FingerContact => ({
  id, pos: point(x, y, z), mode: 'knead', pressure: .95, radius: .62,
  pushDir: down, vel: point(0, 0),
});

export function tick(engine: GameEngine, frames: number): void {
  for (let i = 0; i < frames; i++) engine.stepFixed(dt);
}

export function play(toy: ToyId = 'taba_paw') {
  const engine = new GameEngine({ seed: 42 });
  engine.selectToy(toy);
  return engine;
}
