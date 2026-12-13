import type { EventBus, GameEventMap } from '../../core/EventBus';
import type { AmbientPresetId, GameSettings } from '../../core/types';
import type { PlatformBridge } from '../../platform/PlatformBridge';
import { auditionBanks, playAudition, type AuditionCue, type AuditionOptions } from './AudioAudition';
import { createGraph } from './AudioGraph';
import { bindAudioTiers, initialBanks, type AudioSelection } from './AudioTiers';
import { materials, touchMix, unit, type Bank } from './MaterialProfiles';
import { ShellFoley } from './ShellFoley';
import { releaseFoley } from './ReleaseFoley';
import type { AudioMixProfile } from './SpatialMixer';
import { WorkshopFoley } from './WorkshopFoley';

export type { AudioMixProfile, AuditionCue, AuditionOptions };
export type { FoleyOutput } from './AudioGraph';

export class AsmrAudioEngine {
  private graph?: ReturnType<typeof createGraph>;
  private readonly off: (() => void)[];
  private readonly shell: ShellFoley;
  private volume = .72;
  private ambience: [AmbientPresetId, number, number] = ['off', 1, .36];
  private highQuality = true;
  private profile: AudioMixProfile = 'v32_binaural';
  private disposed = false;
  private suspended = false;
  private nextContact = 0;
  private nextRelease = 0;
  private nextPop = 0;
  private nextAccent = 0;
  private nextSnap = 0;
  private pressUntil = 0;

  constructor(bus: EventBus, private readonly platform: PlatformBridge, { observeVisibility = true } = {}) {
    const output = () => this.volume ? this.graph : undefined;
    const shell = this.shell = new ShellFoley(platform, output);
    const workshop = new WorkshopFoley(platform, output);
    let cinema = false;
    let coat = 0;
    const complete = () => { if (!cinema) workshop.complete(); };
    this.off = [
      ...bindAudioTiers(bus, () => this.graph?.bank),
      bus.on('cinema:changed', ({ enabled }) => { cinema = enabled; }),
      bus.on('settings:changed', e => this.applySettings(e.settings)),
      bus.on('toy:changed', () => { coat++; this.silence(); }),
      bus.on('squish:impulse', e => this.impulse(e)),
      bus.on('squish:strain', e => this.strain(e)),
      bus.on('squish:release_wobble', e => this.release(e)),
      bus.on('bag:crinkle', e => this.snap(e)),
      bus.on('bubble:pop', e => {
        const graph = output();
        if (graph && graph.now < this.nextPop) return;
        platform.vibrate('pop');
        if (!graph) return;
        const overlap = this.nextPop ? unit((this.nextPop + .10 - graph.now) / .10) : 0;
        this.nextPop = graph.now + .028;
        this.nextAccent = Math.max(this.nextAccent, graph.now + .10);
        const force = unit(e.intensity);
        graph.player.play('slime_pop', graph.now, e.pos.x, (.17 + .33 * force ** 2) * (1 - .36 * overlap),
          { rate: 1.09 - .18 * force, filter: ['lowpass', 2900 + 2200 * force] });
      }),
      bus.on('shell:reset', () => {
        coat++;
        shell.reset();
        this.graph?.player.fadeShell();
      }),
      bus.on('shell:tap', e => { coat++; shell.tap(e); }),
      bus.on('shell:crack', e => shell.crack(e)),
      bus.on('shell:buckle', e => shell.buckle(e)),
      bus.on('shell:shatter', e => shell.shatter(e)),
      bus.on('shell:land', e => shell.land(e)),
      bus.on('tool:spoon_hit', e => {
        this.contact();
        workshop.spoon(e, !!this.graph && shell.busy(this.graph.now));
      }),
      bus.on('tool:stamp_press', e => { this.contact(); workshop.stamp(e); }),
      bus.on('tool:freeze_spray', () => workshop.freeze()),
      bus.on('craft:glaze_coat', ({ freezeSpray }) => {
        const id = ++coat;
        if (freezeSpray) return workshop.glaze(true);
        // Coalesce synchronous recipe changes. A fresh freeze or immediate
        // shell impact takes precedence over the ordinary drizzle.
        queueMicrotask(() => { if (id === coat) workshop.glaze(false); });
      }),
      bus.on('craft:bag_seal', e => workshop.seal(e)),
      bus.on('craft:pour_state', e => workshop.pourState(e)),
      bus.on('craft:pour_fx', () => workshop.pour()),
      bus.on('craft:sprinkle_fx', () => workshop.sprinkle()),
      bus.on('craft:completed', complete),
      bus.on('order:completed', complete),
      bus.on('customer:delivered', complete),
    ];
    if (observeVisibility && typeof document !== 'undefined') {
      const doc = document;
      const visibility = () => {
        if (doc.hidden || doc.visibilityState === 'hidden') void this.suspend();
        else void this.resume();
      };
      doc.addEventListener('visibilitychange', visibility);
      this.off.push(() => doc.removeEventListener('visibilitychange', visibility));
    }
  }

  get audioProfileMode() { return this.profile; }

  setMixProfile(profile: AudioMixProfile): void {
    this.profile = profile;
    this.graph?.mixer.setProfile(profile);
    this.shell.setProfile(profile);
  }

  attachLevelMeter() { return this.graph?.master.attachMeter() ?? null; }

  async audition(cue: AuditionCue, opts: AuditionOptions = {}): Promise<boolean> {
    if (!this.volume) return false;
    const graph = await this.prepare(auditionBanks(cue, opts));
    if (!graph || !this.volume || this.suspended || graph !== this.graph || graph.ctx.state !== 'running') return false;
    return playAudition(graph, this.profile, cue, opts);
  }

  applySettings(settings: GameSettings) {
    this.volume = unit(settings.masterVolume) * unit(settings.asmrVolume);
    this.ambience = [settings.ambientPreset, settings.masterVolume, settings.ambientVolume];
    this.highQuality = settings.highQuality;
    this.platform.hapticsEnabled = settings.hapticsEnabled;
    this.graph?.master.configure(this.volume);
    this.graph?.mixer.configure(this.highQuality);
    this.graph?.ambient.configure(...this.ambience);
    if (!this.volume) this.silence();
  }

  async suspend(): Promise<void> {
    this.suspended = true;
    this.silence();
    const ctx = this.graph?.ctx;
    if (ctx && ctx.state !== 'closed') await ctx.suspend().catch(() => {});
  }

  async resume(): Promise<void> {
    this.suspended = false;
    const ctx = this.graph?.ctx;
    if (ctx && ctx.state !== 'closed') await ctx.resume().catch(() => {});
  }

  async unlock(initial: AudioSelection = {}): Promise<void> {
    await this.prepare(initialBanks(initial));
  }

  private async prepare(banks: readonly Bank[]) {
    if (this.disposed || this.suspended || typeof window === 'undefined') return;
    if (typeof document !== 'undefined' && (document.hidden || document.visibilityState === 'hidden')) return;
    if (!this.graph) {
      this.graph = createGraph(this.volume, this.highQuality, this.profile);
      if (!this.graph) return;
      this.graph.ambient.configure(...this.ambience);
    }
    const { ctx, bank } = this.graph;
    if (ctx.state !== 'running') {
      try { await ctx.resume(); } catch { return; }
    }
    if (!this.disposed && !this.suspended) await bank.ensure(banks);
    return this.graph;
  }

  private snap({ pos, intensity, gesture }: GameEventMap['bag:crinkle']) {
    if (gesture === 'contact' || intensity <= .33) return;
    if (!this.volume || !this.graph || this.graph.now < this.nextSnap || this.shell.busy(this.graph.now)) return;
    const { now, player } = this.graph;
    const turn = gesture === 'turn', force = unit(intensity);
    this.nextSnap = now + .28 - .09 * force;
    player.play('bag_snap', now, pos.x, .045 + .14 * force, {
      rate: (turn ? 1.02 : .87) + .12 * force, filter: ['lowpass', 3100 + 4900 * force], accent: true,
    });
  }

  private contact() {
    if (!this.volume || !this.graph) return;
    const { now } = this.graph;
    this.graph.player.fadeRecovery();
    this.nextRelease = 0;
    this.pressUntil = now + .12;
    this.nextAccent = now + .22;
    this.nextSnap = Math.max(this.nextSnap, now + .16);
  }

  private impulse(e: GameEventMap['squish:impulse']) {
    if (!e.shellContact) this.platform.vibrate('poke');
    if (!this.volume || !this.graph) return;
    this.contact();
    const { now, player, body } = this.graph;
    const x = e.pos.x;
    // The shell already emitted its own tap/crack. A bag snaps only after motion.
    if (e.shellContact || now < this.nextContact) return;
    this.nextContact = now + .034;
    // A short stroke from the toy's own recording leaves room for its release.
    const material = materials[e.audioProfile];
    const gain = (.16 + .18 * unit(e.intensity)) * (e.bagEnabled ? .82 : 1) * touchMix[e.audioProfile].onset;
    const played = player.play(material.bank, now, x, gain, {
      rate: material.baseRate, stroke: .12, filter: ['lowpass', material.minHz + 520],
    });
    if (!played) body.excite(now, x, [165, 510, 920], 8, gain);
  }

  private strain(e: GameEventMap['squish:strain']) {
    if (!e.isInteracting) return this.stop();
    if (e.fingerSpeed > .55 && e.shellIntact < .3) this.platform.vibrate('squish');
    if (!this.graph) return;
    const { beds, now, player } = this.graph;
    const x = e.contactPos.x;
    const attack = unit((this.pressUntil - now) / .12);
    const movement = unit(e.fingerSpeed * .48);
    const settling = Math.min(.46, Math.sqrt(Math.abs(e.strainRate)) * .60 * touchMix[e.audioProfile].settle);
    const activity = unit(movement + settling + attack * .42);
    const busy = this.shell.busy(now);
    const shellIntact = e.shellIntact;
    beds.update({ active: this.volume > 0, activity, compression: e.peakCompression, x,
      profile: e.audioProfile, bagEnabled: e.bagEnabled, shellIntact, tension: e.tension });
    // A tensile stroke is still attached. Reserve its peel for the release.
    if (!this.volume || busy || e.bagEnabled || e.tension || now < this.nextAccent || movement < .52 || shellIntact > .25) return;
    this.nextAccent = now + .42 + Math.random() * .45;
    if (e.audioProfile === 'silicone') {
      const bright = this.profile === 'v32_binaural';
      player.play('silicone_peel', now, x, .105 * activity,
        { stroke: .105, rate: .9, rise: .18, filter: ['lowpass', bright ? 5400 : 3400], accent: true });
    }
  }

  private silence() {
    this.stop();
    this.graph?.player.fadeAll();
    this.graph?.body.dispose();
    this.shell.reset();
    this.nextContact = this.nextRelease = this.nextAccent = this.nextSnap = this.nextPop = 0;
  }

  private stop() {
    this.graph?.beds.stop();
    this.pressUntil = 0;
  }

  private release(e: GameEventMap['squish:release_wobble']) {
    if (!e.partial) this.stop();
    if (!this.volume || !this.graph) return;
    const { now } = this.graph;
    if (e.partial && this.shell.busy(now)) return;
    if (now < this.nextRelease || e.shellIntact >= .65) return;
    const cue = releaseFoley(this.graph, e, this.profile === 'v32_binaural', now >= this.nextPop && !this.shell.busy(now));
    if (cue === 'breath') this.nextRelease = now + .24;
    if (cue === 'peel') this.nextRelease = now + .13;
    if (cue === 'strand' || cue === 'wobble') this.nextRelease = now + .12;
    if (cue === 'pop') this.nextPop = now + .055;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.off) off();
    this.graph?.dispose();
    this.graph = undefined;
  }
}
