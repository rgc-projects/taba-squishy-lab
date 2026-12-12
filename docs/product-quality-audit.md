# 软软捏捏屋 2.0 · Full-stack quality audit

The automated gates passed on 12 December 2026. The strongest measured changes were the bear's trailing dent, faster shell breakthrough, and positive PVC clearance on all sampled molds. Visual and listening sign-off remain open.

## 1. Deformation and recovery

The old brush rebuilt the surface from rest on every drag tick. The old contact retained only the broad pressure field from the new finger location. With the finger held at the endpoint, the old dent stopped changing. The solver now loads immediately and limits upward motion exponentially using the previous depressed height, plasticity and recovery time. It retains the damped release mode, volume correction and direct stretch grabs.

In the fixed-step test, the finger presses the crown for 12 ticks, moves 1.6 units in 12 ticks, then stays at the endpoint. Values below are the fraction of the initial dent still present at the crown of the headless ellipsoid.

| Default toy | Before drag endpoint | After drag endpoint | After another 300 ms, finger still down |
|---|---:|---:|---:|
| Cloud bear | 27.2% | 80.2% | 57.1% |
| Taba paw | 30.6% | 39.2% | 30.6% |
| Custard pudding | 29.3% | 29.7% | 29.3% |

- The bear's foam multiplier previously stretched its 95% recovery time to 5.07 seconds. The default now targets 2.60 seconds. After 2.5 seconds of release, 5.6% of the remaining dent persists. Paw and pudding both overshoot and damp on release. Pudding has the slower, more pronounced oscillation.
- Repeated clay presses multiplied the previous radius. Limiting each new bulge against the original radius reduced the largest adjacent-vertex distance in a 24-stroke rapid re-grab and clay sequence. Paw fell from 3.86 to 0.34 units, pudding from 4.54 to 0.24, berry from 1.52 to 0.19, bear from 1.67 to 0.51, and waffle from 2.24 to 0.19. All sampled normals were finite and unit length within 1%. The sculpt floor remained at or above 0.025.
- Berry keeps its firmer jelly core and local crust resistance. Waffle retains its velvet finish and moderate recovery. Slime now respects a curved bowl floor during pokes and held strokes. The renderer uses the interpolated charm height instead of jumping between nearest cells. Its four finishes previously shared the same glossy override. Only jelly now gets that override.

## 2. Shell timing and readability

The old model penalized off-center contact twice and required a long hold even at full alignment. The new model normalizes contact against the closest plate, shares a per-plate force budget between fingers and adds load for opposed pinches. Local resistance drops to zero at buckle. The center of a fully buckled plate sinks 0.030 units instead of 0.022, with bounded tilt.

These timings use a fresh berry shell, 60 fixed ticks per second and 0.90 pressure unless specified. The old center timings follow directly from the original stress thresholds and rates including the initial tap.

| Gesture or first transition | Before | After |
|---|---:|---:|
| Quick knock, five ticks at full pressure | Intact | One tap, no cracks or shatters |
| Crack during casual hold | 0.433 s | 0.333 s |
| Buckle during firm hold | 0.933 s | 0.683 s |
| Shatter during continued hold | 1.417 s | 1.050 s |
| Short oscillating rub, first shatter | 1.183 s | 0.983 s |
| Opposed side pinch, first shatter | 1.700 s | 0.633 s |
| Minimum shatter interval at 60 Hz | 8 ticks | 7 ticks, or 0.117 s |

A 0.11-second cooldown rounds up to seven simulation ticks. Tests also cover 0.77 mapped touch pressure, 0.86 mouse pressure and full pressure.

All six recipes now have separate crevice colors. Dark chocolate uses tan over cocoa, strawberry uses cream over berry, matcha uses pale green over forest green, amber uses icy white over deep amber, icing uses caramel over biscuit brown, and galaxy uses cyan over violet. The shader widens the pixel-dependent seam term from 0.24 to 0.62 and gives glass an internal shadow. Icing's unlit base-to-crack palette contrast rises from 1.65 to 5.35 using linear sRGB relative luminance with a 0.05 offset. This is a palette measurement. Lighting, reflections and tone mapping will change the displayed contrast.

## 3. PVC film and shell clearance

The old roof only sampled the uncoated core. The GPU added up to 0.060 units of coating after the CPU had fitted the pouch. The lower shell could cross the bottom sheet, and long pulls could enter the heat-seal taper.

The coating now supplies its actual extruded and tilted positions to both the film and GPU. The floor constraint also applies to the coating. The envelope includes the toy and shell, keeps the supporting grid cells fully open and limits the combined ripple displacement to 0.033 units. The draw orders are 3 for shell, 4 for shards and 5 for PVC. The shader pairs cool seal shadows with brighter ribs while reducing the base tint. A stationary contact no longer repeatedly restarts a fold.

| Minimum vertical clearance, scene units | Before | After |
|---|---:|---:|
| Bare top | −0.179 | +0.039 |
| Coated top | −0.333 | +0.031 |
| Coated bottom | −0.049 | +0.011 |

The test interpolates the two actual indexed triangles in each film cell. Five detailed molds × eight poses × seven coating conditions yield 280 snapshots. Poses cover rest, smash, pinch, five fingers, three axis pulls and a diagonal pull. The axis tests enforce 2.2–2.6 times original span. The old run found 19 bare vertex violations and failures on every coated mold. The final run found zero vertex violations. The separate slime test samples the rim, live surface and crust every fifth tick through an 80-tick press. Its bag now surrounds the bowl and its crust follows the grid, giving both previously ineffective options visible geometry and matching sound events.

The clearance figures cover sampled vertices against both skins. They do not establish continuous collision freedom for every triangle interior, loose shard, add-in or possible gesture.

## 4. Motion, VFX and capture

- Moving input sampling ahead of physics removes a one-render-frame delay between drag motion and the strain events used by sound. Mirrored pinches use a separate ID range. Real pointers 1 and 101 can now coexist with both mirrors.
- The existing 96-slot burst pool could carry a burst into the next toy. A switch now clears it immediately. Repeated full shell clears produced 168 flakes within the 196-slot shard pool. The tests also check 28 pour particles, 42 sprinkles, 14 pop particles and complete burst expiry.
- The packaged slime bowl initially projected to 1.034 in normalized screen coordinates, beyond the portrait boundary of 1. The minimum horizontal field of view now accommodates it. The square showcase camera fits the live film vertices at the current orbit. The test covers 108 scene configurations at 390 × 844 and 18 thumbnail captures, with the projected film inside 0.96 in each square crop. It checks viewport restoration, saved thumbnail plumbing, both quality settings and scene disposal.

## 5. Audio and synchronization

Muting or changing toys previously retired movement loops while transients could continue or be scheduled during mute. The engine now fades active and queued voices, stops fallback noise and resets contact timers. Recoating also retires shell sounds. Adjacent chocolate buckles at the new pace could consume the eight-voice budget and leave only one scatter sound. The crunch grouping window increased from 81 to 130 ms and the pressure test again observes at least two scatter voices. A stationary bag stops emitting movement events.

FFmpeg decoded all 63 MP3s to mono 192 kHz float PCM. Peak amplitude was 0.477 across 7,168,080 samples, with zero samples at or above full scale. Whole-file RMS was −27.4 dBFS for bag loops, −25.2 for silicone and slime, and −25.5 for foam. Chocolate cracks measured −24.5 to −24.4 dBFS, sugar and icing −26.5. These measurements supported retaining the recordings and existing master gain. The mock Web Audio tests cover quality changes, muted scheduling, simultaneous contacts, switching, shell categories, missing clips, spatial routing, limiter connections and disposal.

## Verification and limits

- `npm run check` passed TypeScript, 88 tests in eight files and the RGC web build. Baseline was 63 tests. The independent `node scripts/check-prod-bundle.mjs` gate passed. The full distribution is 1,376,764 bytes. Vite still warns about the 516.41 kB Three.js chunk.
- Scans found zero forbidden synthesis calls, zero DOM or Three.js references in core, and zero length violations across 50 source files. The longest source is 379 lines and the longest audio module is 209. The old production output contained a debug setter and heatmap shader despite passing its gate. They are excluded now, and the checker rejects both.
- The 13,824-case matrix covers six toys, four finishes, six styles, both shell states, both bag states, four tools, both hold states and three profiles. It checks one simulation step and material configuration per combination in Craft Mode. Longer gesture, geometry, event and capture tests are separate.
- The in-app browser was unavailable, Computer Use did not approve Chrome access and execution policy blocked the isolated Edge test. The portrait test substitutes GPU submission, environment baking, DOM canvas and JPEG encoding. The sound tests substitute Web Audio nodes. Final pixels, real touchscreen feel, actual audio latency, mixed-output clipping, subjective headphone balance and long-session GPU or audio memory use remain unverified.
