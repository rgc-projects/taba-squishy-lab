# ASMR acoustic audit

This is the historical 63-file baseline. The [material pass](touch-and-asmr.md) adds eight derived files, bringing the live library to 71 files. The CSV below describes the original set only.

All 63 recordings were rebuilt from CC0 sources, encoded at 48 kHz mono and measured again from the shipped MP3s. The 19 banks retain their names and counts. See the [per-file measurements](asmr-measurements.csv) and [source map](../public/audio/asmr/LICENSE.txt).

## Decoded bank

| Worst case across files | Before | After |
|---|---:|---:|
| Estimated 4? true peak, linear | 0.80676 | 0.47697 |
| Files above 0.65 | 3 | 0 |
| Absolute DC | 0.00009396 | 0.00006179 |
| Absolute value in first or last five samples | 0.05145 | 0.000278 |
| Absolute wrap step, 8 loops | 0.02985 | 0.000141 |
| Absolute 100 ms RMS change across wrap | 17.59 dB | 0.22 dB |
| Lead-in | 45 ms | 10 ms |
| Longest internal quiet stretch | 258 ms | 34 ms |
| RMS spread within one bank | 15.78 dB | 0.14 dB |
| MP3 bytes, total | 752,484 | 660,948 |

The high peaks were in bag_snap_1, slime_pop_4 and slime_pop_5. Neither pass found full-scale samples, clipped plateaus or isolated single-sample spikes under the tests below. Short internal pauses remain in the chocolate buckles. No final loop contained an internal quiet stretch of 1 ms or longer.

## Material changes

Figures below are unweighted means of whole-file power centroids or band shares across the specified variations.

| Family | Finding and treatment |
|---|---|
| Pouch | The loops averaged 39.5% sub-bass. Three snaps had over 80% of their energy above 6 kHz and two had over 65% below 150 Hz. New bread-bag and clear plastic strokes average 3.74 kHz for movement and 4.15 kHz for snaps. Every file has under 1% sub-bass. |
| Chocolate, strawberry and matcha | Four crack and buckle pairs had 0.995 to 0.999 waveform correlation over their common length. Separate dark chocolate cuts reduced the maximum absolute correlation to 0.104. Crack sub-bass fell from 55.7% to 1.4%. Taps average 433 Hz with a 2 ms lead-in. |
| Sugar, icing and porcelain | Ice and softened shard layers average 3.00 kHz for sugar cracks. Dry cracker layers average 1.28 kHz for icing. Shortened porcelain drops last 124 to 134 ms and sit near ?29.5 dBFS RMS. |
| Silicone | Slowed gel and dry pressure layers reduced the loop centroid from 5.27 kHz to 753 Hz and crossings from 7,336 to 1,520 per second. Tape is a filtered secondary layer under gel. Peel energy above 6 kHz fell from 40.7% to about 0.01%. |
| Slime | Real slime transients replaced bright bubble-wrap attacks. Pop centroids fell from 9.80 to 1.38 kHz. Layered folds replaced the two sparse loops whose end levels were 17.59 and 10.6 dB above their starts. |
| Foam and waffle | Selected pressure passages from sponge_press and excluded sponge_sqz. Loop sub-bass fell from 74.3% to 1.0%. Both recovery sounds last about 1.04 s. Their former 8.78 dB RMS difference is now under 0.01 dB. |
| Workshop | A slowed liquid and slime blend lowered the pour centroid from 4.05 kHz to 815 Hz. The sprinkle pair now matches at ?28.5 dBFS RMS. Wood under ceramic lowered the tray centroid from 3.26 to 1.03 kHz. |

## Playback changes

| Module | Change |
|---|---|
| SpatialMixer | Replaced 52 alternating spikes with a dense 68 ms stereo return. The low-pass cutoff decays from 7.3 toward 1.2 kHz. Each channel has near-zero DC and a 0.85 energy norm. The send ramps to 0.04. A mono source reaches the stereo panner before the split. Only the far ear is delayed, up to 0.4 ms. Quality switches ramp the delays and send in place. |
| ContinuousLayer | A 25 ms first fade precedes 180 ms equal-power deck transitions. Earlier scheduling and separate movement start and stop thresholds reduce gaps and chatter. |
| MaterialProfiles | Reduced maximum pouch and silicone cutoffs to 8.2 and 3.2 kHz. Waffle releases use foam. |
| AudioBank | Late arrivals enter the current shuffle round. Empty buffers are skipped. |
| AsmrAudioEngine | Shell contact owns the initial tap. Bare contact uses a 120 ms section of the toy recording. A 160 ms guard prevents immediate wrapper snaps. Fluid slime ignores shell attenuation, matching the simulation. |
| ShellFoley | Coalesced neighbouring impacts. Sugar and icing buckles no longer retrigger the same crack bank. Shatters take priority over nearby cracks. Scatter is secondary. |
| TransientPlayer | Coalesces same-bank hits within 25 ms, retires long retriggers and uses an 18 ms attack for peels and breath. Preserves the eight-voice allocation limit with short retirement fades. |
| PhysicalFoley | Mono filtered noise is a fallback for missing recordings. The quieter recovery sweep starts at 3.2 kHz and stays out of loaded foam playback. |
| WorkshopFoley | Reduced overlapping pours and sprinkles. Softened the two placement accents and kept shared craft and order completion suppression. |
| MasterChain | Added mild low-mid warmth and reduced presence and air. The fast compressor feeds the same 2? oversampled soft limiter in both quality modes, avoiding live routing changes. |

## Verification and limits

The 72 four-second stereo simulations used five contacts, full volume, rapid movement, 6 toys ? 6 shell styles ? both wrapper states, plus forced shatter, bubble and workshop events. The wrapper cases also injected a snap to stress overlap beyond normal scheduling. Fluid slime skips shell contact in the game. Its shatter was injected for this stress test.

Node captured 4,950 scheduled sources from the game engine. A numerical renderer used decoded MP3 samples, gain and rate automation, biquads, panning, fractional ear delays and the generated impulse response. The linked compressor approximation used 1 ms peak blocks, 6 ms lookahead and 6 dB makeup. The 2? soft limiter and 4? peak check used Fourier interpolation. Maximum modeled peak was **0.3785** rounded up, or **0.630** with 16? drive and compression bypassed. The numerical test cannot establish device-specific behavior. Chrome's headless renderer failed to initialize here. Headphone listening and native browser playback remain unverified.

The build passed TypeScript, 63 tests including 20 audio tests, the RGC web build and the independent production check. The 1,374,226-byte bundle passed both leakage checks. Vite warned about the existing Three.js chunk size. The longest audio module is 202 lines. The source scan found neither forbidden synthesis call. Core remained unchanged.

## Reading the CSV

- FFmpeg decoded each version to mono float PCM at 48 kHz. True peak uses zero-padded 4? Fourier interpolation. Crest is the true-peak to whole-file RMS ratio in dB. Edge columns hold the five absolute sample values in time order. The loop level change is end minus start.
- Band percentages use squared FFT magnitudes with boundaries at 150, 800, 2,500 and 6,000 Hz. Centroids use power weighting. Peak centroid and peak zero crossings use 20 ms frames every 5 ms above one tenth of file RMS. Spectral frames use a Hann window. Crossings are per second.
- Lead-in ends at the first 1 ms frame above both ?55 dBFS and 36 dB below the loudest frame. Internal quiet uses ?55 dBFS. The 10th percentile above 6 kHz is a hiss proxy that includes intentional crinkle sound.
- Spike detection looks for opposite adjacent steps both above 0.15 and eight times the surrounding difference RMS. Flat tops require three samples above 0.45 in absolute level with consecutive differences under 0.00005. Overloads count absolute samples at or above 1. These are screening heuristics. RMS matching does not guarantee equal perceived loudness.
