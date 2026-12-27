import { isAppleWebKit, isMobileDevice } from '../../platform/BrowserCompat';
import type { AudioBank } from './AudioBank';
import { bag, materials, touchMix, unit, type BedProfile, type Profile } from './MaterialProfiles';
import type { SpatialMixer, SpatialPath } from './SpatialMixer';

interface Movement {
  active: boolean;
  activity: number;
  compression: number;
  x: number;
  profile: Profile;
  bagEnabled: boolean;
  shellIntact: number;
  tension?: number;
}

const overlap = .18;
const fadeIn = Float32Array.from({ length: 65 }, (_, i) => Math.sin(i * Math.PI / 128));
const fadeOut = fadeIn.slice().reverse();

class Bed {
  private readonly filter: BiquadFilterNode;
  private readonly level: GainNode;
  private readonly path: SpatialPath;
  private readonly decks = new Set<AudioBufferSourceNode>();
  private next = 0;
  private watchdog?: ReturnType<typeof setTimeout>;
  private cleanup?: ReturnType<typeof setTimeout>;
  private lastTouchMs = 0;
  private lastParamTime = -1;
  private lastPruneTime = 0;
  retiring = false;

  constructor(private readonly ctx: AudioContext, private readonly bank: AudioBank, mixer: SpatialMixer,
    readonly profile: BedProfile, x: number, private readonly onDisconnect?: (bed: Bed) => void) {
    this.path = mixer.path(x);
    this.level = ctx.createGain();
    this.level.gain.value = 0;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = profile.type;
    this.filter.frequency.value = profile.minHz;
    // Web Audio lowpass Q is in dB, bandpass Q is linear.
    this.filter.Q.value = profile.type === 'lowpass' ? -3 : .6;
    this.filter.connect(this.level).connect(this.path.input);
  }

  private startDeck(when: number, rate: number) {
    const buffer = this.bank.pick(this.profile.bank);
    if (!buffer) return;
    const source = this.ctx.createBufferSource(), blend = this.ctx.createGain();
    source.buffer = buffer;
    source.loop = true;
    source.playbackRate.value = rate;
    source.connect(blend).connect(this.filter);
    blend.gain.value = 0;
    const start = Math.max(when, this.ctx.currentTime);
    blend.gain.setValueCurveAtTime(fadeIn, start, this.decks.size && when === this.next ? overlap : .025);
    this.next = start + 1.8 + Math.random() * .4;
    blend.gain.setValueCurveAtTime(fadeOut, this.next, overlap);
    this.decks.add(source);
    source.onended = () => {
      source.disconnect();
      blend.disconnect();
      this.decks.delete(source);
      if (this.retiring && !this.decks.size) this.disconnect();
    };
    // Avoid crossing possible decoder padding even at the highest playback rate.
    const room = buffer.duration - (this.next + overlap - start) * 1.08;
    source.start(start, Math.random() * Math.max(0, room));
    source.stop(this.next + overlap);
  }

  update(activity: number, compression: number, x: number, gain: number, tension = 0) {
    const now = this.ctx.currentTime;
    const { baseRate, velocityPitch, minHz, maxHz } = this.profile;
    const pull = (this.profile.tensionPitch ?? -.12) * tension;
    const load = (this.profile.compressionPitch ?? 0) * compression;
    const rate = Math.min(1.08, Math.max(.76, baseRate + velocityPitch * activity + pull + load));
    // Schedule both sides against the audio clock, ahead of the render frame.
    if (!this.decks.size || now + .24 >= this.next) this.startDeck(Math.max(now, this.next), rate);
    const safari = isAppleWebKit();
    const mobile = safari || isMobileDevice();
    // On mobile & Apple WebKit, throttle AudioParam writes (~30Hz) to cut main-thread churn;
    // on Apple WebKit also periodically prune prior setTargetAtTime events.
    if (!mobile || this.lastParamTime < 0 || now - this.lastParamTime >= .032) {
      this.lastParamTime = now;
      const prune = safari && now - this.lastPruneTime >= 1.2;
      if (prune) this.lastPruneTime = now;
      for (const source of this.decks) {
        if (prune) { try { source.playbackRate.cancelAndHoldAtTime?.(now); } catch { /* ignore */ } }
        source.playbackRate.setTargetAtTime(rate, now, .065);
      }
      const brightness = unit(activity * .84 + compression * .16 + 1.55 * pull + load);
      if (prune) { try { this.filter.frequency.cancelAndHoldAtTime?.(now); } catch { /* ignore */ } }
      this.filter.frequency.setTargetAtTime(minHz + (maxHz - minHz) * brightness, now, .042);
      this.path.move(x);
      const target = gain * activity ** .62 * (.64 + .36 * compression);
      if (prune) { try { this.level.gain.cancelAndHoldAtTime?.(now); } catch { /* ignore */ } }
      this.level.gain.setTargetAtTime(target, now, .042);
    }
    // Detect stalled simulation frames without interrupting the gain envelope.
    if (typeof window !== 'undefined') {
      if (mobile) {
        this.lastTouchMs = performance.now();
        if (!this.watchdog) this.armWatchdog();
      } else {
        clearTimeout(this.watchdog);
        this.watchdog = setTimeout(() => this.fade(), 220);
      }
    }
  }

  private armWatchdog() {
    this.watchdog = setTimeout(() => {
      this.watchdog = undefined;
      if (this.retiring) return;
      const elapsed = performance.now() - this.lastTouchMs;
      if (elapsed >= 210) this.fade();
      else this.watchdog = setTimeout(() => {
        this.watchdog = undefined;
        if (!this.retiring && performance.now() - this.lastTouchMs >= 210) this.fade();
        else if (!this.retiring) this.armWatchdog();
      }, Math.max(30, 220 - elapsed));
    }, 220);
  }

  fade() {
    if (this.retiring) return;
    clearTimeout(this.watchdog);
    this.watchdog = undefined;
    this.retiring = true;
    const now = this.ctx.currentTime;
    const level = this.level.gain;
    level.cancelAndHoldAtTime?.(now);
    level.setTargetAtTime(0, now, .025);
    for (const deck of this.decks) {
      try { deck.stop(now + .14); } catch { /* already stopped */ }
    }
    if (!this.decks.size) this.disconnect();
    else if (typeof setTimeout !== 'undefined') {
      // Fallback cleanup in case Safari drops onended on a retiring bed.
      this.cleanup = setTimeout(() => this.forceDisconnect(), 450);
    }
  }

  forceDisconnect() {
    this.retiring = true;
    for (const deck of this.decks) {
      try { deck.stop(); } catch { /* already stopped */ }
      try { deck.disconnect(); } catch { /* ignore */ }
    }
    this.decks.clear();
    this.disconnect();
  }

  private disconnect() {
    clearTimeout(this.watchdog);
    clearTimeout(this.cleanup);
    this.watchdog = this.cleanup = undefined;
    this.filter.disconnect();
    this.level.disconnect();
    this.path.dispose();
    this.onDisconnect?.(this);
  }
}

export class ContinuousLayer {
  private toy?: Bed;
  private wrapper?: Bed;
  private readonly retiring = new Set<Bed>();

  constructor(private readonly ctx: AudioContext, private readonly bank: AudioBank,
    private readonly mixer: SpatialMixer) {}

  private retire(bed?: Bed) {
    if (!bed) return;
    this.retiring.add(bed);
    bed.fade();
  }

  private spawn(profile: BedProfile, x: number) {
    return new Bed(this.ctx, this.bank, this.mixer, profile, x, b => this.retiring.delete(b));
  }

  update({ active, activity, compression, x, profile, bagEnabled, shellIntact, tension }: Movement) {
    if (!active || activity < (this.toy ? .018 : .04) || this.ctx.state !== 'running') {
      this.stop();
      return;
    }
    const material = materials[profile === 'crispy' && shellIntact < .25 ? 'silicone' : profile];
    if (this.toy?.profile !== material || this.toy.retiring) {
      this.retire(this.toy);
      this.toy = this.spawn(material, x);
    }
    const gain = (bagEnabled ? .31 : .39) * touchMix[profile].bed * (1 - .76 * unit(shellIntact));
    this.toy.update(unit(activity), unit(compression), x, gain, tension);
    if (bagEnabled) {
      if (!this.wrapper || this.wrapper.retiring) this.wrapper = this.spawn(bag, x);
      this.wrapper.update(unit(activity), unit(compression), x, .17 * (1 - .4 * unit(shellIntact)));
    } else if (this.wrapper) {
      this.retire(this.wrapper);
      this.wrapper = undefined;
    }
  }

  stop() {
    this.retire(this.toy);
    this.retire(this.wrapper);
    this.toy = this.wrapper = undefined;
  }

  dispose() {
    this.toy?.forceDisconnect();
    this.wrapper?.forceDisconnect();
    for (const bed of [...this.retiring]) bed.forceDisconnect();
    this.retiring.clear();
    this.toy = this.wrapper = undefined;
  }
}
