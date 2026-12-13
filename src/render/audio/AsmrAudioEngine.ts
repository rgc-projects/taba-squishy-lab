import type { EventBus, GameEventMap } from '../../core/EventBus';
import type { AmbientPresetId, GameSettings } from '../../core/types';
import type { PlatformBridge } from '../../platform/PlatformBridge';
import { AmbientBedLayer } from './AmbientBedLayer';
import { AudioBank } from './AudioBank';
import { bindAudioTiers, initialBanks, type AudioSelection } from './AudioTiers';
import { ContinuousLayer } from './ContinuousLayer';
import { MasterChain } from './MasterChain';
import { materials, unit } from './MaterialProfiles';
import { PhysicalFoley } from './PhysicalFoley';
import { ShellFoley } from './ShellFoley';
import { SpatialMixer } from './SpatialMixer';
import { TransientPlayer } from './TransientPlayer';
import { WorkshopFoley } from './WorkshopFoley';

function createGraph(ctx: AudioContext, volume: number, highQuality: boolean) {
  const bank = new AudioBank(ctx);
  const master = new MasterChain(ctx, volume);
  const mixer = new SpatialMixer(ctx, master, highQuality);
  const beds = new ContinuousLayer(ctx, bank, mixer);
  const player = new TransientPlayer(ctx, bank, mixer);
  const body = new PhysicalFoley(ctx, mixer);
  const ambient = new AmbientBedLayer(ctx);
  return { ctx, bank, master, mixer, beds, player, body, ambient, get now() { return ctx.currentTime; } };
}

type Graph = ReturnType<typeof createGraph>;
export type FoleyOutput = Pick<Graph, 'player' | 'body' | 'now'>;

export class AsmrAudioEngine {
  private graph?: Graph;
  private readonly off: (() => void)[];
  private readonly shell: ShellFoley;
  private volume = .72;
  private ambience: [AmbientPresetId, number, number] = ['off', 1, .36];
  private highQuality = true;
  private disposed = false;
  private suspended = false;
  private nextContact = 0;
  private nextRelease = 0;
  private nextPop = 0;
  private nextAccent = 0;
  private nextSnap = 0;
  private pressUntil = 0;
  private motion = 0;
  private lastCrinkle = 0;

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
      bus.on('bag:crinkle', e => {
        const spike = e.intensity - this.lastCrinkle;
        this.lastCrinkle = e.intensity;
        if (e.intensity > .33 && (spike > .16 || this.motion > .48)) this.snap(e.pos.x, e.intensity);
      }),
      bus.on('bubble:pop', e => {
        const graph = output();
        if (graph && graph.now < this.nextPop) return;
        platform.vibrate('pop');
        if (!graph) return;
        this.nextPop = graph.now + .028;
        this.nextAccent = Math.max(this.nextAccent, graph.now + .10);
        graph.player.play('slime_pop', graph.now, e.pos.x, .28 + .22 * unit(e.intensity));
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
    if (this.disposed || this.suspended || typeof window === 'undefined') return;
    if (typeof document !== 'undefined' && (document.hidden || document.visibilityState === 'hidden')) return;
    if (!this.graph) {
      const Context = window.AudioContext ??
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Context) return;
      let ctx: AudioContext;
      try { ctx = new Context(); } catch { return; }
      this.graph = createGraph(ctx, this.volume, this.highQuality);
      this.graph.ambient.configure(...this.ambience);
    }
    const { ctx, bank } = this.graph;
    if (ctx.state !== 'running') {
      try { await ctx.resume(); } catch { return; }
    }
    if (!this.disposed && !this.suspended) await bank.ensure(initialBanks(initial));
  }

  private snap(x: number, intensity: number) {
    if (!this.volume || !this.graph || this.graph.now < this.nextSnap || this.shell.busy(this.graph.now)) return;
    const { now, player } = this.graph;
    this.nextSnap = now + .28 + Math.random() * .2;
    player.play('bag_snap', now, x, .06 + .13 * unit(intensity), { accent: true });
  }

  private contact() {
    if (!this.volume || !this.graph) return;
    const { now } = this.graph;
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
    const gain = (.16 + .18 * unit(e.intensity)) * (e.bagEnabled ? .82 : 1);
    const played = player.play(material.bank, now, x, gain, {
      rate: material.baseRate, stroke: .12, filter: ['lowpass', material.minHz + 520],
    });
    if (!played) body.excite(now, x, [165, 510, 920], 8, gain);
  }

  private strain(e: GameEventMap['squish:strain']) {
    if (!this.graph) return;
    if (!e.isInteracting) return this.stop();
    const { beds, now, player } = this.graph;
    const x = e.contactPos.x;
    const attack = unit((this.pressUntil - now) / .12);
    const activity = this.motion = unit(e.fingerSpeed * .48 + Math.abs(e.strainRate) * .26 + attack * .42);
    const busy = this.shell.busy(now);
    const shellIntact = e.shellIntact;
    beds.update({ active: this.volume > 0, activity, compression: e.peakCompression, x,
      profile: e.audioProfile, bagEnabled: e.bagEnabled, shellIntact });
    if (!this.volume || busy || activity < .32) return;
    this.platform.vibrate('squish');
    if (now < this.nextAccent || activity < .52 || shellIntact > .25) return;
    this.nextAccent = now + .42 + Math.random() * .45;
    if (e.bagEnabled) this.snap(x, activity * .55);
    else if (e.audioProfile !== 'foam' && e.audioProfile !== 'crispy') {
      const accent = materials[e.audioProfile].accent;
      if (accent === 'silicone_peel') this.nextRelease = now + .11;
      if (accent === 'slime_pop') this.nextPop = now + .05;
      player.play(accent, now, x, .09 * activity,
        { rate: .94, filter: ['lowpass', 3400], accent: true });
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
    this.pressUntil = this.motion = this.lastCrinkle = 0;
  }

  private release(e: GameEventMap['squish:release_wobble']) {
    this.stop();
    if (!this.volume || !this.graph) return;
    const { player, body, now } = this.graph;
    const { release } = materials[e.audioProfile];
    const power = unit(e.wobbleEnergy * 2.8 + e.stretchAmount);
    const x = e.pos.x;
    if (now < this.nextRelease) return;
    if (release === 'foam_exhale' || e.slowRise) {
      this.nextRelease = now + .24;
      const played = player.play('foam_exhale', now, x, .23 + .12 * power);
      if (!played) body.exhale(now, x, .78 + .17 * power, .018);
    } else if (e.stretchAmount > .13 || (release === 'silicone_peel' && power > .04)) {
      this.nextRelease = now + .13;
      player.play('silicone_peel', now, x, .15 + .18 * power);
    } else if (power > .005 && now >= this.nextPop && !this.shell.busy(now)) {
      this.nextPop = now + .055;
      player.play('slime_pop', now, x, .08 + .14 * power, { rate: .8, filter: ['lowpass', 1350] });
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.off) off();
    if (!this.graph) return;
    const { ctx, bank, beds, player, body, mixer, master, ambient } = this.graph;
    this.graph = undefined;
    bank.dispose();
    ambient.dispose();
    beds.stop();
    player.dispose();
    body.dispose();
    mixer.dispose();
    master.dispose();
    void ctx.close().catch(() => {});
  }
}
