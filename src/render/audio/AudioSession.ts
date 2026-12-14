import { createGraph, resumeWithWatchdog } from './AudioGraph';
import { initialBanks, type AudioSelection } from './AudioTiers';
import type { Bank } from './MaterialProfiles';

// The session survives graph replacement. Only a user gesture may create a context.
export class AudioSession {
  graph?: ReturnType<typeof createGraph>;
  private selection: AudioSelection = {};
  private resuming?: ReturnType<typeof resumeWithWatchdog>;
  private needsRebuild = false;
  private disposed = false;
  suspended = false;
  stalledRecoveries = 0;

  constructor(private readonly create: () => ReturnType<typeof createGraph>, private readonly resetClock: () => void) {}

  get state() {
    if (this.disposed) return 'closed';
    if (this.needsRebuild) return 'stalled';
    return this.graph?.ctx.state ?? 'locked';
  }

  async suspend() {
    this.suspended = true;
    this.resuming?.cancel();
    const ctx = this.graph?.ctx;
    if (ctx && ctx.state !== 'closed') await ctx.suspend().catch(() => {});
  }

  async resume() {
    this.suspended = false;
    const ctx = this.graph?.ctx;
    if (!ctx || this.needsRebuild) return;
    if (ctx.state === 'closed') { this.needsRebuild = true; return; }
    this.resuming ??= resumeWithWatchdog(ctx, stalled => {
      this.resuming = undefined;
      this.needsRebuild = stalled;
    });
    await this.resuming.ready;
  }

  async unlock(initial: AudioSelection = this.selection) {
    this.selection = initial;
    await this.prepare(initialBanks(initial));
  }

  async prepare(banks: readonly Bank[]) {
    if (this.disposed || this.suspended || typeof window === 'undefined') return;
    if (typeof document !== 'undefined' && (document.hidden || document.visibilityState === 'hidden')) return;
    if (this.graph && (this.needsRebuild || this.graph.ctx.state === 'closed')) {
      this.resuming?.cancel();
      this.resetClock();
      this.graph.dispose();
      this.graph = undefined;
      this.needsRebuild = true;
    }
    if (!this.graph) {
      this.graph = this.create();
      if (!this.graph) return;
      if (this.needsRebuild) {
        this.stalledRecoveries++;
        this.needsRebuild = false;
        banks = [...initialBanks(this.selection), ...banks];
      }
    }
    const graph = this.graph;
    if (graph.ctx.state !== 'running') await this.resume();
    if (this.graph !== graph || this.suspended || this.needsRebuild || graph.ctx.state !== 'running') return;
    await graph.bank.ensure(banks);
    return graph;
  }

  dispose() {
    this.disposed = true;
    this.resuming?.cancel();
    this.graph?.dispose();
    this.graph = undefined;
  }
}
