import { sdk } from 'virtual:rgc-sdk';
import type { HapticLevel, SharePayload } from '@rgc/game-kit/sdk';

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
 * Platform services supplied by the compile-time target.
 */
export class PlatformBridge {
  hapticsEnabled = true;
  private nextPulseMs = 0;
  private lastPriority = 0;

  applySafeInsets(): void {
    if (typeof document === 'undefined' || !document.documentElement?.style) return;
    const style = document.documentElement.style;
    const insets = sdk.platform.getSafeInsets();
    for (const edge of ['top', 'right', 'bottom', 'left'] as const) {
      // The web adapter returns zero even on devices with a browser safe area.
      const value = sdk.platform.id === 'web' && !insets[edge]
        ? `env(safe-area-inset-${edge}, 0px)` : `${insets[edge]}px`;
      style.setProperty(`--safe-${edge}`, value);
    }
    style.setProperty('--safe-capsule-right', `${insets.capsuleRight}px`);
  }

  bindLifecycle(handlers: { onPause(): void; onResume(): void }): () => void {
    return sdk.platform.bindLifecycle(handlers);
  }

  share(payload: SharePayload): Promise<boolean> {
    if ('share' in sdk.platform && typeof sdk.platform.share === 'function') return sdk.platform.share(payload);
    // Game Kit v0.1.1 exposes the same platform adapter via the invite facade.
    return sdk.share.invite(payload);
  }

  vibrate(kind: HapticPattern): void {
    if (!this.hapticsEnabled) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const priority = kind === 'shatter' ? 3 : kind === 'crack' ? 2 : kind === 'squish' || kind === 'pop' ? 0 : 1;
    if (now < this.nextPulseMs && priority <= this.lastPriority) return;
    this.lastPriority = priority;
    this.nextPulseMs = now + (kind === 'squish' ? 165 : kind === 'shatter' ? 110 : 68);
    sdk.platform.vibrate(PATTERN_TO_LEVEL[kind]);
  }
}
