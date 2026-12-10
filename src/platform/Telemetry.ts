export class Telemetry {
  private events: Array<{ name: string; ts: number; data?: Record<string, unknown> }> = [];

  installGlobalHandlers(): void {
    window.addEventListener('error', (e) => {
      this.track('runtime_error', { message: e.message });
    });
    window.addEventListener('unhandledrejection', (e) => {
      this.track('unhandled_rejection', { reason: String(e.reason) });
    });
  }

  track(name: string, data?: Record<string, unknown>): void {
    this.events.push({ name, ts: Date.now(), data });
    if (this.events.length > 200) this.events.shift();
  }

  getRecent(): ReadonlyArray<{ name: string; ts: number; data?: Record<string, unknown> }> {
    return this.events;
  }
}
