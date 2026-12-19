import { isAppleWebKit } from '../../platform/BrowserCompat';
import { AUDIO_BANK_COUNTS, type Bank } from './MaterialProfiles';

interface Variations {
  buffers: AudioBuffer[];
  remaining: AudioBuffer[];
  bytes: number;
  lastUsed: number;
  last?: AudioBuffer;
}

const DEFAULT_DESKTOP_BUDGET_BYTES = 48 * 1024 * 1024;
const DEFAULT_SAFARI_BUDGET_BYTES = 24 * 1024 * 1024;

function bufferBytes(buffer: AudioBuffer, fallbackRate = 48000): number {
  const samples = buffer.length || Math.round((buffer.duration || 0) * (buffer.sampleRate || fallbackRate));
  return Math.max(0, samples * (buffer.numberOfChannels || 1) * 4);
}

export class AudioBank {
  private readonly banks = new Map<Bank, Variations>();
  private readonly loadedKeys = new Set<string>();
  private readonly abort = new AbortController();
  private readonly requests = new Map<string, Promise<void>>();
  private readonly maxBytes: number;
  private totalBytes = 0;
  private tick = 0;

  constructor(private readonly ctx: AudioContext, maxBytes?: number) {
    this.maxBytes = maxBytes ?? (isAppleWebKit() ? DEFAULT_SAFARI_BUDGET_BYTES : DEFAULT_DESKTOP_BUDGET_BYTES);
  }

  get loadedBanks() { return this.banks.size; }
  get decodedBytes() { return this.totalBytes; }

  load(): Promise<void> {
    return this.ensure(Object.keys(AUDIO_BANK_COUNTS) as Bank[]);
  }

  hasRequested(bank: Bank): boolean {
    for (let i = 1; i <= AUDIO_BANK_COUNTS[bank]; i++) {
      const key = `${bank}_${i}`;
      if (!this.loadedKeys.has(key) && !this.requests.has(key)) return false;
    }
    return true;
  }

  isReady(bank: Bank): boolean {
    return this.banks.has(bank);
  }

  ensure(banks: readonly Bank[]): Promise<void> {
    if (this.abort.signal.aborted) return Promise.resolve();
    const pending: Promise<void>[] = [];
    for (const bank of new Set(banks)) {
      const existing = this.banks.get(bank);
      if (existing) existing.lastUsed = ++this.tick;
      for (let i = 1; i <= AUDIO_BANK_COUNTS[bank]; i++) {
        const key = `${bank}_${i}`;
        if (this.loadedKeys.has(key)) continue;
        let request = this.requests.get(key);
        if (!request) {
          // Evict only the failed variation and clear completed promises to avoid retention.
          request = this.decode(bank, key)
            .catch(() => { this.loadedKeys.delete(key); })
            .finally(() => { this.requests.delete(key); });
          this.requests.set(key, request);
        }
        pending.push(request);
      }
    }
    return Promise.all(pending).then(() => {});
  }

  private evictIfNeeded(keep: Bank) {
    while (this.totalBytes > this.maxBytes && this.banks.size > 1) {
      let victim: Bank | undefined;
      let oldest = Infinity;
      for (const [id, group] of this.banks) {
        if (id === keep) continue;
        if (group.lastUsed < oldest) { oldest = group.lastUsed; victim = id; }
      }
      if (!victim) break;
      const group = this.banks.get(victim)!;
      this.totalBytes = Math.max(0, this.totalBytes - group.bytes);
      this.banks.delete(victim);
      for (let i = 1; i <= AUDIO_BANK_COUNTS[victim]; i++) this.loadedKeys.delete(`${victim}_${i}`);
    }
  }

  private async decode(bank: Bank, key: string) {
    const { signal } = this.abort;
    const res = await fetch(`./audio/asmr/${key}.mp3`, { signal });
    if (!res.ok) throw new Error(key);
    if (signal.aborted) return;
    const buffer = await this.ctx.decodeAudioData(await res.arrayBuffer());
    if (signal.aborted) return;
    if (!buffer.duration) throw new Error(key);
    const bytes = bufferBytes(buffer, this.ctx.sampleRate);
    const group: Variations = this.banks.get(bank) ?? { buffers: [], remaining: [], bytes: 0, lastUsed: 0 };
    // Include late decodes in the current round without replaying an earlier pick.
    if (group.remaining.length) group.remaining.unshift(buffer);
    group.buffers.push(buffer);
    group.bytes += bytes;
    group.lastUsed = ++this.tick;
    this.totalBytes += bytes;
    this.loadedKeys.add(key);
    this.banks.set(bank, group);
    this.evictIfNeeded(bank);
  }

  pick(bank: Bank): AudioBuffer | undefined {
    const group = this.banks.get(bank);
    if (!group) return;
    group.lastUsed = ++this.tick;
    const { buffers, remaining } = group;
    if (!remaining.length) {
      remaining.push(...buffers);
      for (let i = remaining.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
      }
      // Protect the boundary between successive shuffled rounds.
      const end = remaining.length - 1;
      if (end && remaining[end] === group.last) {
        [remaining[0], remaining[end]] = [remaining[end], remaining[0]];
      }
    }
    return group.last = remaining.pop();
  }

  dispose() {
    this.abort.abort();
    this.requests.clear();
    this.loadedKeys.clear();
    this.banks.clear();
    this.totalBytes = 0;
  }
}
