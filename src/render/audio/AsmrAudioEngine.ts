import type { EventBus } from '../../core/events/EventBus';
import type { GameSettings } from '../../core/types';
import type { PlatformBridge } from '../../platform/PlatformBridge';

type SampleBankName = 'silicone' | 'peel' | 'slime' | 'pop' | 'crack' | 'bag' | 'foam';

const SAMPLE_MANIFEST: Record<SampleBankName, string[]> = {
  silicone: ['silicone_1.mp3', 'silicone_2.mp3', 'silicone_3.mp3', 'silicone_4.mp3'],
  peel: ['peel_1.mp3', 'peel_2.mp3', 'peel_3.mp3'],
  slime: ['slime_1.mp3', 'slime_2.mp3', 'slime_3.mp3', 'slime_4.mp3', 'slime_5.mp3'],
  pop: ['pop_1.mp3', 'pop_2.mp3', 'pop_3.mp3', 'pop_4.mp3'],
  crack: ['crack_1.mp3', 'crack_2.mp3', 'crack_3.mp3', 'crack_4.mp3'],
  bag: ['bag_1.mp3', 'bag_2.mp3'],
  foam: ['foam_1.mp3', 'foam_2.mp3'],
};

/**
 * Commercial-Grade Real-Foley Granular ASMR Audio Engine (Web Audio API).
 * Combines 24 curated real-recorded CC0 ASMR foley samples (~162 KB total) with
 * real-time granular slicing, velocity-linked pitch modulation, anti-repetition selection,
 * binaural stereo panning, and silky velvet memory-foam breath synthesis.
 */
export class AsmrAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private asmrBus: GainNode | null = null;

  // Decoded real-recorded CC0 foley banks
  private banks: Record<SampleBankName, AudioBuffer[]> = {
    silicone: [],
    peel: [],
    slime: [],
    pop: [],
    crack: [],
    bag: [],
    foam: [],
  };
  private lastPickedIndex: Partial<Record<SampleBankName, number>> = {};
  private rawCache = new Map<string, ArrayBuffer>();
  private loadingStarted = false;
  private decodeStarted = false;

  // Velvet noise buffer for silky slow-rise memory-foam pore breathing
  private velvetBuf: AudioBuffer | null = null;
  private foamBedGain: GainNode | null = null;
  private foamBedFilter: BiquadFilterNode | null = null;

  private masterVolume = 0.82;
  private asmrVolume = 0.9;

  // Granular foley cadence timers
  private nextSquishGrainMs = 0;
  private nextBagCrinkleMs = 0;
  private nextBeadCrunchMs = 0;
  private nextBubbleFizzMs = 0;
  private unsubscribers: Array<() => void> = [];

  constructor(
    private bus: EventBus,
    private platform: PlatformBridge,
  ) {
    this.bindEvents();
    // Pre-fetch raw MP3 bytes immediately on page load so decoding is instant on first tap!
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      void this.prefetchRawSamples();
    }
  }

  private resolveAudioUrl(filename: string): string {
    const base = import.meta.env.BASE_URL || './';
    const cleanBase = base.endsWith('/') ? base : `${base}/`;
    return `${cleanBase}audio/asmr/${filename}`;
  }

  private async prefetchRawSamples(): Promise<void> {
    if (this.loadingStarted) return;
    this.loadingStarted = true;
    const allFiles = Object.values(SAMPLE_MANIFEST).flat();
    await Promise.all(
      allFiles.map(async (file) => {
        try {
          const res = await fetch(this.resolveAudioUrl(file));
          if (!res.ok) return;
          const buf = await res.arrayBuffer();
          this.rawCache.set(file, buf);
        } catch {
          // Safe silent fallback if offline or blocked
        }
      }),
    );
    if (this.ctx) {
      void this.decodeAllBanks();
    }
  }

  private async decodeAllBanks(): Promise<void> {
    if (!this.ctx || this.decodeStarted) return;
    this.decodeStarted = true;
    const ctx = this.ctx;

    const entries = Object.entries(SAMPLE_MANIFEST) as Array<[SampleBankName, string[]]>;
    await Promise.all(
      entries.map(async ([bankName, files]) => {
        const decoded: AudioBuffer[] = [];
        for (const file of files) {
          try {
            let raw = this.rawCache.get(file);
            if (!raw) {
              const res = await fetch(this.resolveAudioUrl(file));
              if (!res.ok) continue;
              raw = await res.arrayBuffer();
              this.rawCache.set(file, raw);
            }
            // Slice copy because decodeAudioData detaches the passed ArrayBuffer
            const audioBuf = await ctx.decodeAudioData(raw.slice(0));
            decoded.push(audioBuf);
          } catch {
            // Skip failed clip safely
          }
        }
        this.banks[bankName] = decoded;
      }),
    );
  }

  /** Returns number of loaded real foley clips (useful for QA/telemetry) */
  getLoadedSampleCount(): number {
    return Object.values(this.banks).reduce((sum, arr) => sum + arr.length, 0);
  }

  unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });

      // Close-mic ASMR condenser mastering chain
      const lowWarmth = this.ctx.createBiquadFilter();
      lowWarmth.type = 'lowshelf';
      lowWarmth.frequency.value = 180;
      lowWarmth.gain.value = 2.5;

      const presence = this.ctx.createBiquadFilter();
      presence.type = 'peaking';
      presence.frequency.value = 4200;
      presence.Q.value = 1.1;
      presence.gain.value = 2.2;

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 16;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.12;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterVolume;

      this.asmrBus = this.ctx.createGain();
      this.asmrBus.gain.value = this.asmrVolume;

      this.asmrBus.connect(lowWarmth);
      lowWarmth.connect(presence);
      presence.connect(compressor);
      compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.buildVelvetFoamBed();
      void this.decodeAllBanks();
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  applySettings(settings: GameSettings): void {
    this.masterVolume = settings.masterVolume;
    this.asmrVolume = settings.asmrVolume;
    this.platform.hapticsEnabled = settings.hapticsEnabled;
    if (this.ctx && this.masterGain && this.asmrBus) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(this.masterVolume, now, 0.04);
      this.asmrBus.gain.setTargetAtTime(this.asmrVolume, now, 0.04);
    }
  }

  private buildVelvetFoamBed(): void {
    if (!this.ctx || !this.asmrBus) return;
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * 2.0);
    this.velvetBuf = this.ctx.createBuffer(1, len, sr);
    const vd = this.velvetBuf.getChannelData(0);
    const grid = Math.max(12, Math.floor(sr / 1800));
    let smooth = 0;
    for (let i = 0; i < len; i += grid) {
      const pos = i + Math.floor(Math.random() * grid);
      if (pos < len) vd[pos] = (Math.random() < 0.5 ? -1 : 1) * (0.45 + Math.random() * 0.55);
    }
    for (let i = 0; i < len; i++) {
      smooth = smooth * 0.58 + vd[i] * 0.42;
      vd[i] = Math.max(-1, Math.min(1, smooth * 2.4));
    }

    const src = this.ctx.createBufferSource();
    src.buffer = this.velvetBuf;
    src.loop = true;

    this.foamBedFilter = this.ctx.createBiquadFilter();
    this.foamBedFilter.type = 'bandpass';
    this.foamBedFilter.frequency.value = 640;
    this.foamBedFilter.Q.value = 1.15;

    this.foamBedGain = this.ctx.createGain();
    this.foamBedGain.gain.value = 0;

    src.connect(this.foamBedFilter);
    this.foamBedFilter.connect(this.foamBedGain);
    this.foamBedGain.connect(this.asmrBus);
    src.start();
  }

  private createPannedDest(posX: number): AudioNode {
    if (!this.ctx || !this.asmrBus) throw new Error('AudioContext not ready');
    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.72, Math.min(0.72, posX * 0.38));
      panner.connect(this.asmrBus);
      return panner;
    }
    return this.asmrBus;
  }

  /** Pick a non-repeating real sample from a bank */
  private pickSample(bank: SampleBankName): AudioBuffer | null {
    const list = this.banks[bank];
    if (!list || list.length === 0) return null;
    if (list.length === 1) return list[0];
    const prev = this.lastPickedIndex[bank] ?? -1;
    let idx = Math.floor(Math.random() * list.length);
    if (idx === prev) idx = (idx + 1) % list.length;
    this.lastPickedIndex[bank] = idx;
    return list[idx];
  }

  /**
   * Core Granular Real-Foley Player:
   * Plays either a full real recording or a smooth windowed granular slice with
   * velocity-modulated playbackRate, optional tone filter, and binaural stereo pan!
   */
  private playSample(options: {
    bank: SampleBankName;
    posX: number;
    gain: number;
    rateMin?: number;
    rateMax?: number;
    delaySec?: number;
    grainDurSec?: number;
    randomOffset?: boolean;
    lowpassHz?: number;
    highpassHz?: number;
  }): boolean {
    if (!this.ctx || !this.asmrBus) return false;
    const buf = this.pickSample(options.bank);
    if (!buf) return false;

    const dest = this.createPannedDest(options.posX);
    const t0 = this.ctx.currentTime + (options.delaySec ?? 0);
    const rateMin = options.rateMin ?? 0.9;
    const rateMax = options.rateMax ?? 1.12;
    const rate = rateMin + Math.random() * (rateMax - rateMin);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;

    // Optional granular slicing from interior of the real clip
    const rawDur = buf.duration;
    let offset = 0;
    let playDur = rawDur / rate;
    if (options.grainDurSec && rawDur > options.grainDurSec * 1.15) {
      const sliceSrcDur = Math.min(rawDur, options.grainDurSec * rate);
      if (options.randomOffset) {
        const maxOff = Math.max(0, rawDur - sliceSrcDur - 0.02);
        offset = Math.random() * maxOff;
      }
      playDur = sliceSrcDur / rate;
    }

    let node: AudioNode = src;
    if (options.highpassHz) {
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = options.highpassHz;
      node.connect(hp);
      node = hp;
    }
    if (options.lowpassHz) {
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = options.lowpassHz;
      node.connect(lp);
      node = lp;
    }

    const g = this.ctx.createGain();
    const peak = Math.max(0.01, Math.min(1.0, options.gain));
    const attack = options.grainDurSec ? 0.012 : 0.005;
    const releaseStart = Math.max(attack + 0.01, playDur - (options.grainDurSec ? 0.035 : 0.02));
    g.gain.setValueAtTime(0.001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + attack);
    g.gain.setValueAtTime(peak, t0 + releaseStart);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + playDur + 0.008);

    node.connect(g);
    g.connect(dest);
    src.start(t0, offset, playDur * rate + 0.02);
    return true;
  }

  private bindEvents(): void {
    this.unsubscribers.push(
      this.bus.on('squish:poke', ({ intensity, pos, audioProfile, bagEnabled, shellIntact }) => {
        this.platform.vibrate('poke');
        this.playTactileTouch(intensity, pos.x, audioProfile, bagEnabled, shellIntact);
      }),
      this.bus.on(
        'squish:strain',
        ({ strainEnergy, strainRate, pos, bagEnabled, audioProfile, addin, shellIntact, isInteracting }) => {
          this.processContinuousFoley(
            strainEnergy,
            strainRate,
            pos.x,
            bagEnabled,
            audioProfile,
            addin,
            shellIntact,
            isInteracting,
          );
        },
      ),
      this.bus.on('squish:release', ({ stretchAmount, pos, audioProfile, bagEnabled }) => {
        this.platform.vibrate('poke');
        this.playReleaseFoley(stretchAmount, pos.x, audioProfile, bagEnabled);
      }),
      this.bus.on('shell:crack', ({ pos, intensity }) => {
        this.platform.vibrate('crack');
        this.playDryWaxCrack(pos.x, intensity);
      }),
      this.bus.on('shell:shatter', ({ pos }) => {
        this.platform.vibrate('shatter');
        this.playSugarShellShatter(pos.x);
      }),
      this.bus.on('shell:recoated', () => {
        this.platform.vibrate('ui');
        this.playGlazeChime();
      }),
      this.bus.on('bubble:pop', ({ pos, intensity }) => {
        this.platform.vibrate('pop');
        this.playSlimeBubbleSnap(pos.x, intensity);
      }),
      this.bus.on('order:completed', () => {
        this.playSuccessChime();
      }),
      this.bus.on('settings:changed', ({ settings }) => {
        this.applySettings(settings);
      }),
    );
  }

  private playTactileTouch(
    intensity: number,
    posX: number,
    profile: string,
    bagEnabled: boolean,
    shellIntact: number,
  ): void {
    if (!this.ctx || !this.asmrBus) return;

    // Intact hard sugar shell -> crisp dry shell tap (real crunch micro-grain!)
    if (shellIntact > 0.35) {
      this.playSample({
        bank: 'crack',
        posX,
        gain: 0.45 * intensity,
        rateMin: 1.35,
        rateMax: 1.65,
        grainDurSec: 0.08,
        highpassHz: 900,
      });
      return;
    }

    if (profile === 'silicone') {
      this.playSample({
        bank: 'silicone',
        posX,
        gain: 0.65 * intensity,
        rateMin: 0.88,
        rateMax: 1.12,
        grainDurSec: 0.24,
      });
    } else if (profile === 'slime') {
      this.playSample({
        bank: 'slime',
        posX,
        gain: 0.72 * intensity,
        rateMin: 0.9,
        rateMax: 1.15,
        grainDurSec: 0.32,
      });
      this.playSample({
        bank: 'pop',
        posX,
        gain: 0.34 * intensity,
        rateMin: 1.05,
        rateMax: 1.35,
        delaySec: 0.04,
      });
    } else if (profile === 'foam') {
      this.playSample({
        bank: 'foam',
        posX,
        gain: 0.48 * intensity,
        rateMin: 0.76,
        rateMax: 0.95,
        lowpassHz: 1500,
      });
      this.triggerFoamPuff(this.createPannedDest(posX), intensity * 0.75, 0.18, 560);
    } else if (profile === 'mochi') {
      this.playSample({
        bank: 'foam',
        posX,
        gain: 0.45 * intensity,
        rateMin: 0.92,
        rateMax: 1.1,
        lowpassHz: 2100,
      });
      this.playSample({
        bank: 'silicone',
        posX,
        gain: 0.3 * intensity,
        rateMin: 0.95,
        rateMax: 1.12,
        grainDurSec: 0.16,
      });
    } else {
      // Exposed strawberry jelly core
      this.playSample({
        bank: 'slime',
        posX,
        gain: 0.6 * intensity,
        rateMin: 0.95,
        rateMax: 1.18,
        grainDurSec: 0.24,
      });
    }

    if (bagEnabled) {
      this.playSample({
        bank: 'bag',
        posX,
        gain: 0.42 * intensity,
        rateMin: 1.05,
        rateMax: 1.35,
        grainDurSec: 0.16,
        randomOffset: true,
        highpassHz: 1800,
      });
    }
  }

  private processContinuousFoley(
    strainEnergy: number,
    strainRate: number,
    posX: number,
    bagEnabled: boolean,
    profile: string,
    addin: string,
    shellIntact: number,
    isInteracting: boolean,
  ): void {
    if (!this.ctx || !this.asmrBus) return;
    const now = this.ctx.currentTime;
    const ms = performance.now();

    // 1. Silky memory-foam / mochi pore airflow during slow kneading & recovery
    if (this.foamBedGain && this.foamBedFilter) {
      const isFoamLike = profile === 'foam' || profile === 'mochi';
      const foamMotion = isFoamLike
        ? Math.min(1, strainRate * 0.4 + (isInteracting ? strainEnergy * 0.09 : strainEnergy * 0.05))
        : 0;
      const targetGain = foamMotion > 0.04 ? Math.min(0.15, foamMotion * 0.15) : 0;
      this.foamBedGain.gain.setTargetAtTime(targetGain, now, 0.05);
      this.foamBedFilter.frequency.setTargetAtTime(
        (profile === 'foam' ? 520 : 780) + Math.min(800, strainRate * 240),
        now,
        0.06,
      );
    }

    if (strainRate < 0.08 && !isInteracting) return;
    const activity = Math.min(1, strainRate * 0.55 + (isInteracting ? 0.16 : 0));

    // 2. Real Clear Taba Bag Crinkle Granular Slicing!
    if (bagEnabled && strainRate > 0.11 && ms >= this.nextBagCrinkleMs) {
      this.nextBagCrinkleMs = ms + Math.max(75, 195 - activity * 105) + Math.random() * 65;
      this.playSample({
        bank: 'bag',
        posX,
        gain: Math.min(0.55, 0.2 + activity * 0.38),
        rateMin: 1.0 + activity * 0.25,
        rateMax: 1.28 + activity * 0.28,
        grainDurSec: 0.11 + Math.random() * 0.09,
        randomOffset: true,
        highpassHz: 1900,
      });
    }

    // 3. Real Recorded Material Kneading Grains (Silicone / Slime / Mochi)
    if (shellIntact < 0.45 && strainRate > 0.12 && ms >= this.nextSquishGrainMs) {
      if (profile === 'silicone' || profile === 'crispy') {
        this.nextSquishGrainMs = ms + Math.max(95, 230 - activity * 115) + Math.random() * 75;
        const usePeel = activity > 0.42 && Math.random() < 0.42;
        this.playSample({
          bank: usePeel ? 'peel' : 'silicone',
          posX,
          gain: Math.min(0.68, 0.28 + activity * 0.42),
          rateMin: 0.84 + activity * 0.14,
          rateMax: 1.06 + activity * 0.2,
          grainDurSec: usePeel ? 0.18 : 0.16 + Math.random() * 0.12,
          randomOffset: !usePeel,
        });
      } else if (profile === 'slime') {
        this.nextSquishGrainMs = ms + Math.max(90, 215 - activity * 105) + Math.random() * 70;
        this.playSample({
          bank: 'slime',
          posX,
          gain: Math.min(0.72, 0.3 + activity * 0.44),
          rateMin: 0.85 + activity * 0.18,
          rateMax: 1.12 + activity * 0.22,
          grainDurSec: 0.18 + Math.random() * 0.14,
          randomOffset: true,
        });
      } else if (profile === 'foam' || profile === 'mochi') {
        this.nextSquishGrainMs = ms + Math.max(150, 290 - activity * 100) + Math.random() * 80;
        this.playSample({
          bank: 'foam',
          posX,
          gain: Math.min(0.42, 0.18 + activity * 0.25),
          rateMin: 0.78,
          rateMax: 1.02,
          grainDurSec: 0.18,
          randomOffset: true,
          lowpassHz: profile === 'foam' ? 1400 : 2000,
        });
      }
    }

    // 4. Real Bubble Micro-Pops while swirling fast through slime
    if (profile === 'slime' && strainRate > 0.3 && ms >= this.nextBubbleFizzMs) {
      this.nextBubbleFizzMs = ms + Math.max(115, 270 - activity * 120) + Math.random() * 90;
      this.playSample({
        bank: 'pop',
        posX,
        gain: Math.min(0.42, 0.16 + activity * 0.28),
        rateMin: 1.05,
        rateMax: 1.48,
      });
      if (activity > 0.62) this.platform.vibrate('squish');
    }

    // 5. Real Crunchy Bead "踩雪声" Grains when pearls or sprinkles are mixed in!
    if ((addin === 'pearls' || addin === 'sprinkles') && strainRate > 0.24 && ms >= this.nextBeadCrunchMs) {
      this.nextBeadCrunchMs = ms + Math.max(68, 175 - activity * 85) + Math.random() * 60;
      this.playSample({
        bank: 'crack',
        posX,
        gain: Math.min(0.38, 0.14 + activity * 0.26),
        rateMin: 1.32,
        rateMax: 1.78,
        grainDurSec: 0.065 + Math.random() * 0.045,
        randomOffset: true,
        highpassHz: 1400,
      });
    }
  }

  private playReleaseFoley(
    stretchAmount: number,
    posX: number,
    profile: string,
    bagEnabled: boolean,
  ): void {
    if (!this.ctx || !this.asmrBus) return;
    const power = Math.min(1, 0.48 + stretchAmount * 0.45);

    if (profile === 'foam') {
      this.triggerFoamPuff(this.createPannedDest(posX), power * 0.85, 0.48, 560);
    } else if (profile === 'silicone' || profile === 'slime' || profile === 'crispy') {
      // Real sticky peel-off pop!
      this.playSample({
        bank: 'peel',
        posX,
        gain: 0.62 * power,
        rateMin: 0.9,
        rateMax: 1.18,
      });
      if (stretchAmount > 0.5) {
        this.playSample({
          bank: profile === 'slime' ? 'slime' : 'silicone',
          posX,
          gain: 0.45 * power,
          rateMin: 0.95,
          rateMax: 1.2,
          delaySec: 0.04,
          grainDurSec: 0.2,
        });
      }
    } else {
      this.triggerFoamPuff(this.createPannedDest(posX), power * 0.55, 0.24, 740);
      this.playSample({
        bank: 'peel',
        posX,
        gain: 0.38 * power,
        rateMin: 0.95,
        rateMax: 1.15,
        grainDurSec: 0.16,
      });
    }

    if (bagEnabled) {
      this.playSample({
        bank: 'bag',
        posX,
        gain: 0.36 * power,
        rateMin: 1.05,
        rateMax: 1.32,
        grainDurSec: 0.15,
        randomOffset: true,
        highpassHz: 1850,
      });
    }
  }

  private playSlimeBubbleSnap(posX: number, intensity: number): void {
    this.playSample({
      bank: 'pop',
      posX,
      gain: Math.min(0.85, 0.55 + intensity * 0.3),
      rateMin: 0.88,
      rateMax: 1.28,
    });
  }

  private playDryWaxCrack(posX: number, intensity: number): void {
    this.playSample({
      bank: 'crack',
      posX,
      gain: Math.min(0.8, 0.48 + intensity * 0.32),
      rateMin: 1.15,
      rateMax: 1.45,
      grainDurSec: 0.14,
      highpassHz: 420,
    });
  }

  private playSugarShellShatter(posX: number): void {
    if (!this.ctx || !this.asmrBus) return;
    // Layered 2-voice real crisp crunch cascade!
    this.playSample({
      bank: 'crack',
      posX,
      gain: 0.88,
      rateMin: 0.96,
      rateMax: 1.14,
      highpassHz: 280,
    });
    this.playSample({
      bank: 'crack',
      posX: posX + (Math.random() - 0.5) * 0.4,
      gain: 0.65,
      rateMin: 1.22,
      rateMax: 1.48,
      delaySec: 0.032,
      grainDurSec: 0.22,
      highpassHz: 600,
    });
    // Juicy exposed jelly reveal right underneath
    this.playSample({
      bank: 'peel',
      posX,
      gain: 0.4,
      rateMin: 0.95,
      rateMax: 1.15,
      delaySec: 0.045,
      grainDurSec: 0.18,
    });

    // Subtle delicate porcelain dish shard clinks landing 0.18-0.30s later
    const dest = this.createPannedDest(posX);
    const now = this.ctx.currentTime;
    for (let j = 0; j < 2; j++) {
      const tClink = now + 0.18 + j * 0.09 + Math.random() * 0.04;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 3400 + Math.random() * 1500;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, tClink);
      g.gain.linearRampToValueAtTime(0.04, tClink + 0.002);
      g.gain.exponentialRampToValueAtTime(0.001, tClink + 0.03);
      osc.connect(g);
      g.connect(dest);
      osc.start(tClink);
      osc.stop(tClink + 0.034);
    }
  }

  private triggerFoamPuff(dest: AudioNode, intensity: number, durSec: number, centerHz: number): void {
    if (!this.ctx || !this.velvetBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.velvetBuf;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(centerHz * 1.22, now);
    bp.frequency.exponentialRampToValueAtTime(centerHz * 0.72, now + durSec);
    bp.Q.value = 1.1;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.22 * intensity, now + durSec * 0.25);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durSec);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(dest);
    src.start(now, Math.random() * 1.0, durSec + 0.02);
  }

  private playGlazeChime(): void {
    if (!this.ctx || !this.asmrBus) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.asmrBus) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t = now + idx * 0.055;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.075, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      osc.connect(gain);
      gain.connect(this.asmrBus);
      osc.start(t);
      osc.stop(t + 0.2);
    });
  }

  private playSuccessChime(): void {
    if (!this.ctx || !this.asmrBus) return;
    const now = this.ctx.currentTime;
    const notes = [587.33, 739.99, 880, 1174.66];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.asmrBus) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      const t = now + idx * 0.065;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.09, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      osc.connect(gain);
      gain.connect(this.asmrBus);
      osc.start(t);
      osc.stop(t + 0.26);
    });
  }

  dispose(): void {
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
