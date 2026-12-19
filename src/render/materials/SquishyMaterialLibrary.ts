import * as T from 'three';
import type { DiyRecipe, ToyMaterialPreset } from '../../core/types';

function uniforms() {
  return {
    uTime: { value: 0 },
    uSssColor: { value: new T.Color() },
    uSssStrength: { value: .26 },
    uRimStrength: { value: .35 },
    uFlockStrength: { value: 0 },
    uGlitterStrength: { value: 0 },
    uPourProgress: { value: 1 },
    uPourHeight: { value: 2 },
    ...(import.meta.env.DEV ? { uStressHeatmap: { value: 0 } } : {}),
  };
}

const varyings = `
varying float vStress;
varying vec2 vDetail;
varying vec3 vSculpt;
`;

const fragment = varyings + `
uniform vec3 uSssColor;
uniform float uTime, uSssStrength, uRimStrength, uFlockStrength;
uniform float uGlitterStrength, uPourProgress, uPourHeight;
${import.meta.env.DEV ? 'uniform float uStressHeatmap;' : ''}

float speck(vec3 cell) {
  vec3 p = fract(cell * vec3(.1031, .1030, .0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
`;

const pigment = `
#include <color_fragment>
#ifdef USE_MAP
  vec4 decal = texture2D(map, vMapUv);
  vec2 edge = abs(vMapUv - .5);
  float maskUV = 1. - smoothstep(.47, .5, max(edge.x, edge.y));
  diffuseColor.rgb = mix(diffuseColor.rgb, decal.rgb, decal.a * vDetail.x * maskUV);
#endif
float frost = smoothstep(.12, .96, vStress);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1., .98, .96), .29 * frost);

float wave = .035 * sin(vSculpt.x * 7. + uTime * 6.) + .024 * sin(9. * vSculpt.z - 7. * uTime);
float level = mix(-.12, uPourHeight + .14, uPourProgress) + wave - vSculpt.y;
float dry = uPourProgress < 1. ? 1. - smoothstep(-.018, .018, level) : 0.;
float meniscus = uPourProgress < 1. ? exp(-abs(level) * 42.) : 0.;
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.91,.81,.74), dry * .84);
`;

const finish = `
vec3 eyeDir = normalize(vViewPosition);
float grazing = 1. - saturate(dot(normal, eyeDir));
float scatter = 0.;
#if NUM_DIR_LIGHTS > 0
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
    scatter += pow(saturate(.5 - .5 * dot(eyeDir, directionalLights[i].direction)), 2.)
      * saturate(.58 - .42 * dot(normal, directionalLights[i].direction))
      * dot(directionalLights[i].color, vec3(.299,.587,.114));
  }
  #pragma unroll_loop_end
#endif
float thin = .15 + .85 * pow(grazing, 1.35);
outgoingLight += uSssColor * uSssStrength * thin * scatter;
float fuzz = speck(floor(vSculpt * 390.));
float rim = mix(pow(grazing, 3.4), pow(grazing, 1.28) * (.6 + fuzz), uFlockStrength);
outgoingLight += mix(vec3(1.), uSssColor, .51) * rim * uRimStrength;
outgoingLight *= 1. + uFlockStrength * (fuzz - .5) * .135;

if (uGlitterStrength > 0.) {
  vec3 grid = vSculpt * 38.;
  float phase = speck(floor(grid));
  float glint = pow(max(0., cos(phase * 109. + dot(eyeDir, vec3(17.,8.,21.))
    + dot(normal, vec3(8.,13.,2.)) + uTime * 2.)), 10.);
  vec3 rainbow = .56 + .44 * cos(vec3(0., 2.1, 4.2) + phase * 38. + grazing * 7.);
  float fleck = (1. - smoothstep(.09, .29, length(fract(grid) - .5))) * step(.68, phase);
  outgoingLight += rainbow * fleck * glint * 5. * uGlitterStrength;
}
outgoingLight += meniscus * (uSssColor + vec3(.63)) * (1. + .32 * sin(uTime * 14. + vSculpt.x * 18.));
${import.meta.env.DEV ? `if (uStressHeatmap > .5) {
  vec3 gold = vec3(1., .51, .016);
  vec3 low = mix(vec3(.004, .5, .44), gold, smoothstep(.0, .52, vStress));
  outgoingLight = mix(low, vec3(1., .003, .32), smoothstep(.52, 1., vStress)) * (1. - .28 * grazing);
}` : ''}
#include <opaque_fragment>
`;

export class SquishyMaterialLibrary {
  readonly material = new T.MeshPhysicalMaterial({ vertexColors: true });
  readonly uniforms = uniforms();
  private pourLocked: number | null = null;

  constructor() {
    const mat = this.material;
    mat.customProgramCacheKey = () => 'studio-sculpt-2';
    mat.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = varyings + 'attribute float aStress; attribute vec2 aDetail;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', `
          #include <begin_vertex>
          vSculpt = position;
          vStress = aStress;
          vDetail = aDetail;
        `);
      shader.fragmentShader = fragment + shader.fragmentShader
        .replace('#include <map_fragment>', '')
        .replace('#include <color_fragment>', pigment)
        .replace('#include <roughnessmap_fragment>', `
          #include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, .108, vDetail.y * .78);
          roughnessFactor = clamp(roughnessFactor + .19 * frost + .28 * dry - .31 * meniscus, .05, 1.);
        `)
        .replace('#include <opaque_fragment>', finish);
    };
    mat.userData.studio = this.uniforms;
  }

  setPourTarget(progress: number | null) {
    this.pourLocked = progress === null ? null : T.MathUtils.clamp(progress, 0, 1);
    this.uniforms.uPourProgress.value = this.pourLocked ?? 1;
  }

  startAutoPour() {
    // A manual hold also emits pour_fx for the particles and foley.
    if (this.pourLocked === null) this.uniforms.uPourProgress.value = 0;
  }

  update(time: number, dt: number, height: number) {
    const u = this.uniforms;
    u.uTime.value = time;
    u.uPourHeight.value = height;
    u.uPourProgress.value = this.pourLocked ?? Math.min(1, u.uPourProgress.value + dt / 1.06);
  }

  dispose() { this.material.dispose(); }
}

export function applyToyMaterial(mat: T.MeshPhysicalMaterial, preset: ToyMaterialPreset,
  recipe: DiyRecipe, customMap: T.Texture | null, highQuality = true) {
  const u: ReturnType<typeof uniforms> = mat.userData.studio;
  const flock = recipe.finish === 'velvet_flocking', foam = recipe.finish === 'memory_foam';
  const prevMap = !!mat.map, prevTrans = mat.transparent;
  const prevTransmission = mat.transmission > 0, prevSheen = mat.sheen > 0, prevCoat = mat.clearcoat > 0;
  // Vertex pigments already contain the linear palette, including the base.
  mat.color.set(0xffffff);
  mat.vertexColors = true;
  mat.map = customMap;
  mat.roughness = preset.roughness;
  mat.clearcoat = preset.clearcoat;
  mat.clearcoatRoughness = .045 + preset.roughness * .24;
  mat.transmission = highQuality ? preset.transmission : 0;
  mat.ior = preset.ior;
  const translucency = !highQuality && preset.transmission > .2 ? .14 * preset.transmission : 0;
  mat.opacity = preset.opacity * (1 - translucency);
  mat.transparent = mat.opacity < 1;
  mat.sheen = preset.sheen;
  mat.sheenRoughness = flock ? .93 : .54;
  mat.sheenColor.set(preset.sssColor);
  mat.thickness = .46 + preset.transmission * .68;
  mat.attenuationColor.set(preset.baseColor).lerp(new T.Color(preset.sssColor), .56);
  mat.attenuationDistance = 2.15;
  u.uSssColor.value.set(preset.sssColor);
  u.uSssStrength.value = foam || flock ? .044 : .18 + .18 * preset.transmission;
  u.uRimStrength.value = flock ? .39 : foam ? .16 : .47;
  u.uFlockStrength.value = flock ? 1 : foam ? .26 : 0;
  u.uGlitterStrength.value = recipe.addin === 'holo_glitter' ? 1 : 0;
  if (prevMap !== !!mat.map || prevTrans !== mat.transparent || prevTransmission !== (mat.transmission > 0)
    || prevSheen !== (mat.sheen > 0) || prevCoat !== (mat.clearcoat > 0)) {
    mat.needsUpdate = true;
  }
}
