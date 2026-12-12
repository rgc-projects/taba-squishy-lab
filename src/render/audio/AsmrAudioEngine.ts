import type { EventBus, GameEventMap } from '../../core/EventBus';
import type { GameSettings } from '../../core/types';
import type { PlatformBridge } from '../../platform/PlatformBridge';
import { AudioBank } from './AudioBank';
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
  const master = new MasterChain(ctx, volume, highQuality);
  const mixer = new SpatialMixer(ctx, master, highQuality);
  const beds = new ContinuousLayer(ctx, bank, mixer);
  const player = new TransientPlayer(ctx, bank, mixer);
  const body = new PhysicalFoley(ctx, mixer);
  return { ctx, bank, master, mixer, beds, player, body, get now() { return ctx.currentTime; } };
}

type Graph = ReturnType<typeof createGraph>;
export type FoleyOutput = Pick<Graph, 'player' | 'body' | 'now'>;

export class AsmrAudioEngine {
  private graph?: Graph;
  private readonly off: (() => void)[];
  private readonly shell: ShellFoley;
  private volume = .72;
  private highQuality = true;
  private disposed = false;
  private nextPop = 0;
  private nextAccent = 0;
  private nextSnap = 0;
  private pressUntil = 0;
  private motion = 0;
  private lastCrinkle = 0;

  constructor(bus: EventBus, private readonly platform: PlatformBridge) {
    const output = () => this.graph;
    const shell = this.shell = new ShellFoley(platform, output);
    const workshop = new WorkshopFoley(platform, output);
    this.off = [
      bus.on('settings:changed', e => this.applySettings(e.settings)),
      bus.on('toy:changed', () => {
        this.stop();
        shell.reset();
        this.nextAccent = this.nextSnap = this.nextPop = 0;
      }),
      bus.on('squish:impulse', e => this.impulse(e)),
      bus.on('squish:strain', e => this.strain(e)),
      bus.on('squish:release_wobble', e => this.release(e)),
      bus.on('bag:crinkle', e => {
        const spike = e.intensity - this.lastCrinkle;
        this.lastCrinkle = e.intensity;
        if (e.intensity > .33 && (spike > .16 || this.motion > .48)) this.snap(e.pos.x, e.intensity);
      }),
      bus.on('bubble:pop', e => {
        const graph = this.graph;
        if (graph && graph.now < this.nextPop) return;
        platform.vibrate('pop');
        if (!graph) return;
        this.nextPop = graph.now + .024;
        graph.player.play('slime_pop', graph.now, e.pos.x, .4 + .28 * unit(e.intensity));
      }),
      bus.on('shell:reset', () => shell.reset()),
      bus.on('shell:tap', e => shell.tap(e)),
      bus.on('shell:crack', e => shell.crack(e)),
      bus.on('shell:buckle', e => shell.buckle(e)),
      bus.on('shell:shatter', e => shell.shatter(e)),
      bus.on('craft:pour_fx', () => workshop.pour()),
      bus.on('craft:sprinkle_fx', () => workshop.sprinkle()),
      bus.on('craft:completed', () => workshop.complete()),
      bus.on('order:completed', () => workshop.complete()),
    ];
  }

  applySettings(settings: GameSettings) {
    this.volume = unit(settings.masterVolume) * unit(settings.asmrVolume);
    this.highQuality = settings.highQuality;
    this.platform.hapticsEnabled = settings.hapticsEnabled;
    this.graph?.master.configure(this.volume, this.highQuality);
    this.graph?.mixer.configure(this.highQuality);
    if (!this.volume) this.stop();
  }

  async unlock(): Promise<void> {
    if (this.disposed || typeof window === 'undefined') return;
    if (!this.graph) {
      const Context = window.AudioContext ??
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Context) return;
      let ctx: AudioContext;
      try { ctx = new Context(); } catch { return; }
      this.graph = createGraph(ctx, this.volume, this.highQuality);
    }
    const { ctx, bank } = this.graph;
    if (ctx.state !== 'running') {
      try { await ctx.resume(); } catch { return; }
    }
    if (!this.disposed) await bank.load();
  }

  private snap(x: number, intensity: number) {
    if (!this.graph || this.graph.now < this.nextSnap) return;
    const { now, player } = this.graph;
    this.nextSnap = now + .28 + Math.random() * .2;
    player.play('bag_snap', now, x, .08 + .18 * unit(intensity), { accent: true });
  }

  private impulse(e: GameEventMap['squish:impulse']) {
    if (!e.shellContact) this.platform.vibrate('poke');
    if (!this.graph) return;
    const { now, player, body } = this.graph;
    const x = e.pos.x;
    this.pressUntil = now + .12;
    this.nextAccent = now + .22;
    if (!e.shellContact) {
      const gain = .18 + .22 * unit(e.intensity);
      const played = player.play(e.audioProfile === 'foam' ? 'foam_exhale' : 'slime_pop', now, x, gain,
        { rate: .78, filter: ['lowpass', 1050] });
      if (!played) body.excite(now, x, [165, 510, 920], 8, gain);
    }
    if (e.bagEnabled) this.snap(x, e.shellContact ? .08 : e.intensity);
  }

  private strain(e: GameEventMap['squish:strain']) {
    if (!this.graph) return;
    if (!e.isInteracting) return this.stop();
    const { beds, now, player } = this.graph;
    const x = e.contactPos.x;
    const attack = unit((this.pressUntil - now) / .12);
    const activity = this.motion = unit(e.fingerSpeed * .48 + Math.abs(e.strainRate) * .26 + attack * .42);
    const busy = this.shell.busy(now);
    beds.update({ active: this.volume > 0, activity, compression: e.peakCompression, x,
      profile: e.audioProfile, bagEnabled: e.bagEnabled, shellIntact: e.shellIntact });
    if (busy || activity < .32) return;
    this.platform.vibrate('squish');
    if (now < this.nextAccent || activity < .52 || e.shellIntact > .25) return;
    this.nextAccent = now + .42 + Math.random() * .45;
    if (e.bagEnabled) this.snap(x, activity * .55);
    else if (e.audioProfile !== 'foam' && e.audioProfile !== 'crispy') {
      player.play(materials[e.audioProfile].accent, now, x, .1 * activity,
        { rate: .94, filter: ['lowpass', 3400], accent: true });
    }
  }

  private stop() {
    this.graph?.beds.stop();
    this.pressUntil = this.motion = this.lastCrinkle = 0;
  }

  private release(e: GameEventMap['squish:release_wobble']) {
    this.stop();
    if (!this.graph) return;
    const { player, body, now } = this.graph;
    const { release } = materials[e.audioProfile];
    const power = unit(e.wobbleEnergy * 2.8 + e.stretchAmount);
    const x = e.pos.x;
    if (release === 'foam_exhale' || e.slowRise) {
      player.play('foam_exhale', now, x, .36 + .1 * power);
      body.exhale(now, x, .78 + .17 * power, .035);
    } else if (e.stretchAmount > .13 || (release === 'silicone_peel' && power > .04)) {
      player.play('silicone_peel', now, x, .19 + .21 * power);
    } else if (power > .005) {
      player.play('slime_pop', now, x, .08 + .14 * power, { rate: .8, filter: ['lowpass', 1350] });
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.off) off();
    if (!this.graph) return;
    const { ctx, bank, beds, player, body, mixer, master } = this.graph;
    this.graph = undefined;
    bank.dispose();
    beds.stop();
    player.dispose();
    body.dispose();
    mixer.dispose();
    master.dispose();
    void ctx.close().catch(() => {});
  }
}
