import { AmbientBedLayer } from './AmbientBedLayer';
import { AudioBank } from './AudioBank';
import { ContinuousLayer } from './ContinuousLayer';
import { MasterChain } from './MasterChain';
import { PhysicalFoley } from './PhysicalFoley';
import { SpatialMixer, type AudioMixProfile } from './SpatialMixer';
import { TransientPlayer } from './TransientPlayer';

export interface FoleyOutput {
  now: number;
  player: Pick<TransientPlayer, 'play' | 'whenReady'>;
  body: Pick<PhysicalFoley, 'excite' | 'exhale'>;
}

// Safari may leave resume pending, or report running without advancing the clock.
// Do not block the gesture on the clock probe or depend on a WebGL frame to run it.
export function resumeWithWatchdog(ctx: AudioContext, checked: (stalled: boolean) => void) {
  let finish!: () => void;
  const ready = new Promise<void>(resolve => { finish = resolve; });
  let active = true;
  let timer = setTimeout(() => complete(true), 1000);
  function complete(stalled: boolean) {
    if (!active) return;
    active = false;
    clearTimeout(timer);
    finish();
    checked(stalled);
  }
  void (async () => {
    try { await ctx.resume(); } catch { complete(true); return; }
    if (!active) return;
    if (ctx.state !== 'running') return complete(true);
    const start = ctx.currentTime;
    clearTimeout(timer);
    timer = setTimeout(() => complete(ctx.state !== 'running' || ctx.currentTime <= start), 250);
    finish();
  })();
  return { ready, cancel: () => complete(false) };
}

export function createGraph(volume: number, highQuality: boolean, profile: AudioMixProfile) {
  const Context = window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return;
  let ctx: AudioContext;
  try { ctx = new Context(); } catch { return; }
  const bank = new AudioBank(ctx);
  const master = new MasterChain(ctx, volume);
  const mixer = new SpatialMixer(ctx, master, highQuality);
  mixer.setProfile(profile);
  const beds = new ContinuousLayer(ctx, bank, mixer);
  const player = new TransientPlayer(ctx, bank, mixer);
  const body = new PhysicalFoley(ctx, mixer);
  const ambient = new AmbientBedLayer(ctx);
  return {
    ctx, bank, master, mixer, beds, player, body, ambient,
    get now() { return ctx.currentTime; },
    dispose() {
      bank.dispose();
      ambient.dispose();
      beds.dispose();
      player.dispose();
      body.dispose();
      mixer.dispose();
      master.dispose();
      void ctx.close().catch(() => {});
    },
  };
}
