import { AUDIO_BANK_COUNTS, type Bank } from './MaterialProfiles';

interface Variations {
  buffers: AudioBuffer[];
  remaining: AudioBuffer[];
  last?: AudioBuffer;
}

export class AudioBank {
  private readonly banks = new Map<Bank, Variations>();
  private readonly abort = new AbortController();
  private readonly requests = new Map<string, Promise<void>>();

  constructor(private readonly ctx: AudioContext) {}

  load(): Promise<void> {
    return this.ensure(Object.keys(AUDIO_BANK_COUNTS) as Bank[]);
  }

  hasRequested(bank: Bank): boolean {
    return this.requests.has(`${bank}_1`);
  }

  isReady(bank: Bank): boolean {
    return this.banks.has(bank);
  }

  ensure(banks: readonly Bank[]): Promise<void> {
    if (this.abort.signal.aborted) return Promise.resolve();
    const pending: Promise<void>[] = [];
    for (const bank of new Set(banks)) {
      for (let i = 1; i <= AUDIO_BANK_COUNTS[bank]; i++) {
        const key = `${bank}_${i}`;
        let request = this.requests.get(key);
        if (!request) {
          request = this.decode(bank, key);
          this.requests.set(key, request);
        }
        pending.push(request);
      }
    }
    return Promise.all(pending).then(() => {});
  }

  private async decode(bank: Bank, key: string) {
    const { signal } = this.abort;
    try {
      const res = await fetch(`./audio/asmr/${key}.mp3`, { signal });
      if (!res.ok || signal.aborted) return;
      const buffer = await this.ctx.decodeAudioData(await res.arrayBuffer());
      if (signal.aborted || !buffer.duration) return;
      const group: Variations = this.banks.get(bank) ?? { buffers: [], remaining: [] };
      // Include late decodes in the current round without replaying an earlier pick.
      if (group.remaining.length) group.remaining.unshift(buffer);
      group.buffers.push(buffer);
      this.banks.set(bank, group);
    } catch { /* Missing or cancelled clips leave the other variations playable. */ }
  }

  pick(bank: Bank): AudioBuffer | undefined {
    const group = this.banks.get(bank);
    if (!group) return;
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
    this.banks.clear();
  }
}
