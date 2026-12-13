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
      beds.stop();
      player.dispose();
      body.dispose();
      mixer.dispose();
      master.dispose();
      void ctx.close().catch(() => {});
    },
  };
}
