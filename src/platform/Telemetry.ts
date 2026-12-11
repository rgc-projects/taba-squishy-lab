import { sdk } from 'virtual:rgc-sdk';
import type { TelemetryEvent } from '@rgc/game-kit/sdk';

/**
 * Thin wrapper forwarding funnel telemetry & global crash handlers to `@rgc/game-kit`.
 */
export class Telemetry {
  installGlobalHandlers(): void {
    sdk.telemetry.installGlobalHandlers();
  }

  track(name: string, data?: Record<string, unknown>): void {
    sdk.telemetry.track(name, data);
  }

  getRecent(): ReadonlyArray<TelemetryEvent> {
    return sdk.telemetry.getRecent();
  }
}
