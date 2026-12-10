export type HapticPattern = 'poke' | 'squish' | 'crack' | 'shatter' | 'pop' | 'ui';

/**
 * Unified platform adapter (Web / MiniGame / Capacitor).
 * Safely degrades haptic and platform features without throwing in unsupported browsers.
 */
export class PlatformBridge {
  hapticsEnabled = true;
  private lastSquishPulseMs = 0;

  vibrate(kind: HapticPattern): void {
    if (!this.hapticsEnabled) return;
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;

    const now = performance.now();
    if (kind === 'squish') {
      if (now - this.lastSquishPulseMs < 95) return;
      this.lastSquishPulseMs = now;
    }

    try {
      switch (kind) {
        case 'poke':
          navigator.vibrate(14);
          break;
        case 'squish':
          navigator.vibrate(8);
          break;
        case 'crack':
          navigator.vibrate([10, 18, 14]);
          break;
        case 'shatter':
          navigator.vibrate([22, 16, 32]);
          break;
        case 'pop':
          navigator.vibrate(12);
          break;
        case 'ui':
          navigator.vibrate(6);
          break;
      }
    } catch {
      // Ignore vibration permission failures
    }
  }
}
