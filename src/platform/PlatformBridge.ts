import { sdk } from 'virtual:rgc-sdk';
import type { HapticLevel } from '@rgc/game-kit/sdk';

export type HapticPattern = 'poke' | 'squish' | 'crack' | 'shatter' | 'pop' | 'ui' | 'pour' | 'craft';

const PATTERN_TO_LEVEL: Record<HapticPattern, HapticLevel> = {
  ui: 'light',
  pour: 'light',
  craft: 'medium',
  squish: 'light',
  pop: 'light',
  poke: 'medium',
  crack: 'medium',
  shatter: 'heavy',
};

/**
 * Thin wrapper delegating haptics and lifecycle to `@rgc/game-kit`'s compile-time
 * bound `virtual:rgc-sdk` (Web / TapTap / Capacitor).
 */
export class PlatformBridge {
  hapticsEnabled = true;
  private lastSquishPulseMs = 0;

  vibrate(kind: HapticPattern): void {
    if (!this.hapticsEnabled) return;
    if (kind === 'squish') {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - this.lastSquishPulseMs < 95) return;
      this.lastSquishPulseMs = now;
    }
    sdk.platform.vibrate(PATTERN_TO_LEVEL[kind]);
  }
}
