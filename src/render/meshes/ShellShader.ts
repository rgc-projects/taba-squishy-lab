import * as T from 'three';
import { MAX_IMPACTS, PLATE_DIRS } from '../../core/systems/ShellSystem';

const varyings = `
  varying vec4 vRest;
  varying vec4 vPlate;
  varying vec3 vFault;
  varying float vLip;
`;

export function coatingMaterial(uniforms: Record<string, T.IUniform>) {
  const mat = new T.MeshPhysicalMaterial({ ior: 1.51, envMapIntensity: 1.12 });
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = varyings + `
      attribute vec4 aRest;
      attribute vec3 aLayer;
      attribute vec2 aFault;
      uniform vec3 uPlateState[${PLATE_DIRS.length}];
    ` + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vRest = aRest;
      int plateId = int(aLayer.x);
      int neighbor = int(aFault.y);
      vec3 cur = uPlateState[plateId];
      vec3 nbr = uPlateState[neighbor];
      vFault = vec3(aFault.x, nbr.x * (1. - nbr.z), nbr.y);
      vPlate = vec4(cur.x, aLayer.z, cur.y, cur.z);
      vLip = aLayer.y * (1. - .68 * vPlate.z * (1. - vPlate.w));
    `);
    shader.fragmentShader = varyings + `
      uniform vec3 uRimColor, uCrackColor, uCreviceColor, uFleckColor;
      uniform float uHasFlecks, uTranslucent, uLowQuality;
      uniform float uCoatProgress, uCoatHeight, uFrostRim;
      uniform vec3 uImpactPoint;
      uniform vec4 uImpacts[${MAX_IMPACTS}];
      uniform float uImpactGlow, uCrackWidth, uCenterY;

      float shellGrain(vec3 p) {
        vec3 h = fract(floor(p) * vec3(.1031, .11369, .13787));
        h += dot(h, h.yzx + 19.19);
        return fract((h.x + h.y) * h.z) - .5;
      }

      // Lightweight O(1) 2D value noise for jagged radial cracks on mobile (no 3x3 grid loops).
      float shellHash2(vec2 p) {
        vec3 h = fract(p.xyx * vec3(.1031, .11369, .13787));
        h += dot(h, h.yzx + 19.19);
        return fract((h.x + h.y) * h.z);
      }

      float shellNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3. - 2. * f);
        float a = shellHash2(i);
        float b = shellHash2(i + vec2(1., 0.));
        float c = shellHash2(i + vec2(0., 1.));
        float d = shellHash2(i + vec2(1., 1.));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      // Worley F2 - F1 vanishes at the boundary of two irregular cells.
      float shellVein(vec2 p) {
        vec2 cell = floor(p), f = fract(p);
        vec2 nearest = vec2(8.);
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
          vec2 offset = vec2(float(i), float(j));
          vec3 h = fract((cell + offset).xyx * vec3(.1031, .11369, .13787));
          h += dot(h, h.yzx + 19.19);
          vec2 d = offset + .14 + .72 * fract((h.xx + h.yz) * h.zy) - f;
          float r = dot(d, d);
          nearest = vec2(min(nearest.x, r), min(nearest.y, max(nearest.x, r)));
        }
        return sqrt(nearest.y) - sqrt(nearest.x);
      }

      float shellWeb(vec3 p, float stress, float aa) {
        if (stress < .55) return 0.;
        // Early-out outside active impact zones so unbroken/distant shell skips crack math completely.
        float anyReach = 0.;
        for (int i = 0; i < ${MAX_IMPACTS}; i++) {
          vec4 hit = uImpacts[i];
          if (hit.w <= 0.) continue;
          float maxR = .42 + .26 * hit.w;
          vec3 d0 = p - hit.xyz;
          if (dot(d0, d0) < maxR * maxR * 3.6) { anyReach = 1.; break; }
        }
        if (anyReach <= 0.) return 0.;

        vec2 uv = p.xz + p.y * vec2(.45, -.57);
        float w = mix(.0029, .00165, uTranslucent) * uCrackWidth;

        // Mobile / low-quality O(1) localized radial starburst + sparse broken cross-arcs (zero honeycomb).
        if (uLowQuality > .5) {
          float n1 = shellNoise(uv * 9.2);
          float n2 = shellNoise(uv * 20.5 + vec2(3.7, -2.1));
          float jag = (n1 - .5) * 1.18 + (n2 - .5) * .46;
          float web = 0.;
          for (int i = 0; i < ${MAX_IMPACTS}; i++) {
            vec4 hit = uImpacts[i];
            if (hit.w <= 0.) continue;
            vec3 delta = p - hit.xyz;
            vec3 axis = hit.xyz - vec3(0., uCenterY, 0.);
            axis *= inversesqrt(max(.0001, dot(axis, axis)));
            float depth = dot(delta, axis);
            vec3 tangent = delta - depth * axis;
            float reach = 1. - smoothstep(.11, .42 + .26 * hit.w, length(tangent + .53 * depth * axis));
            if (reach <= 0.) continue;
            vec2 ray = tangent.xz - tangent.y * axis.xz / max(.2, 1. + axis.y);
            float r = length(ray);
            float theta = atan(ray.y, ray.x + .00001);
            float seed = dot(hit.xyz, vec3(3.1, 7.3, 5.7));
            // Primary jagged starburst spokes + offset secondary forks (no uniform wheel or grid).
            float spoke1 = abs(sin(theta * 3. + seed + jag * 1.45)) * r * .26;
            float spoke2 = abs(sin(theta * 2. + seed * 2.1 - jag * 1.15 + r * 3.4)) * r * .33;
            float radial = 1. - smoothstep(w * .22, w * 1.05 + aa, min(spoke1, spoke2 + .0018 * (1. - reach)));
            // Sparse broken cross-fractures bridging between radial spokes near impact center.
            float ringFrac = abs(fract(r * 6.8 + (n1 - .5) * 1.9 + seed * .17) - .5);
            float arcMask = smoothstep(.045, .13, r) * smoothstep(.38, .68, n2 + .24 * sin(theta * 2. + seed));
            float crossCrack = (1. - smoothstep(w * .24, w * 1.05 + aa, ringFrac * .115)) * arcMask * .74;
            web = max(web, max(radial, crossCrack * reach) * reach * (.66 + .34 * hit.w));
          }
          return web;
        }

        // Desktop & Mobile unified crack web:
        // Use fine noise ONLY to organically kink the radial spokes and large plates (never draw a dense 15x micro-grid),
        // and attenuate sub-pixel hairlines by coverage instead of bloating them at lower mobile DPR.
        float fine = shellVein(uv * 11.5);
        float cells = shellVein(uv * 3.6 + .18 * fine);
        float branchW = w * .72;
        float branchCov = clamp(branchW / (branchW + aa), .22, 1.);
        float branch = (1. - smoothstep(branchW * .15, branchW + aa * .65, cells * .16)) * branchCov;
        float spokeCov = clamp(w / (w + aa * .75), .38, 1.);
        float web = 0.;
        for (int i = 0; i < ${MAX_IMPACTS}; i++) {
          vec4 hit = uImpacts[i];
          if (hit.w <= 0.) continue;
          vec3 delta = p - hit.xyz;
          vec3 axis = hit.xyz - vec3(0., uCenterY, 0.);
          axis *= inversesqrt(max(.0001, dot(axis, axis)));
          float depth = dot(delta, axis);
          vec3 tangent = delta - depth * axis;
          float reach = 1. - smoothstep(.09, .36 + .22 * hit.w, length(tangent + .53 * depth * axis));
          if (reach <= 0.) continue;
          vec2 ray = tangent.xz - tangent.y * axis.xz / max(.2, 1. + axis.y);
          // Give each star a fixed rotation. Taper secondary shards tightly near the impact core.
          float angle = atan(ray.y, ray.x + .00001) * 4. + dot(hit.xyz, vec3(3., 7., 5.));
          float spoke = abs(sin(angle + 1.03 * cells + .38 * fine)) * length(ray) * .26;
          float line = (1. - smoothstep(w * .2, w + aa * .7, spoke)) * spokeCov;
          float core = reach * reach;
          web = max(web, max(line * reach, .52 * branch * core) * (.65 + .35 * hit.w));
        }
        return web;
      }
      // Sub-shard Voronoi breakup used ONLY on the actively peeling plate (vPlate.w > 0.08)
      // so it visibly shatters into 5-7 small irregular pieces instead of vanishing as one solid chunk.
      vec2 peelSubShard(vec3 p) {
        vec2 q = (p.xz + p.y * vec2(.62, -.48)) * 4.4;
        vec2 cell = floor(q), f = fract(q);
        float d1 = 8., d2 = 8.;
        vec2 bestId = cell;
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
          vec2 off = vec2(float(i), float(j));
          vec2 id = cell + off;
          vec2 rnd = vec2(shellHash2(id), shellHash2(id + vec2(17.3, 9.1)));
          vec2 d = off + .16 + .68 * rnd - f;
          float r = dot(d, d);
          if (r < d1) { d2 = d1; d1 = r; bestId = id; }
          else if (r < d2) { d2 = r; }
        }
        return vec2(sqrt(d2) - sqrt(d1), shellHash2(bestId + vec2(3.7, 11.4)));
      }

      float shellFlecks(vec3 p) {
        vec3 cell = fract(floor(p) * vec3(.1031, .11369, .13787));
        cell += dot(cell, cell.yzx + 19.19);
        vec3 seed = fract((cell.xxy + cell.yzz) * cell.zyx);
        vec3 q = fract(p) - .25 - seed * .5;
        float grain = length(q * vec3(1., 1.4, .82));
        // The crystal's gold flecks taper into little six-pointed stars.
        if (uTranslucent > .5) {
          vec3 rays = abs(q);
          float longest = max(max(rays.x, rays.y), rays.z);
          grain = 1.32 * (rays.x + rays.y + rays.z) - .83 * longest;
        }
        float aa = min(.08, fwidth(grain) * .65);
        return 1. - smoothstep(.105 - aa, .14 + aa, grain);
      }
    ` + shader.fragmentShader
      .replace('#include <normal_fragment_begin>', `
        #include <normal_fragment_begin>
        vec3 cutNormal = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
        float icing = step(.5, roughness);
        float grain = 0.;
        if (vPlate.y > .5) {
          normal = nonPerturbedNormal = cutNormal;
          // vRest is identical on the upper and lower lip. Include depth so
          // pores run across the break, not as vertical streaks down its sides.
          vec3 crumb = vRest.xyz + vLip * vec3(.028, .057, -.023);
          grain = shellGrain(crumb * 167.) + .45 * shellGrain(crumb * 74.);
          if (uTranslucent < .5) {
            roughnessFactor = .78 + .075 * grain + .06 * icing;
            vec3 fresh = mix(uCrackColor, vec3(1., .91, .78), icing);
            diffuseColor.rgb = mix(diffuse, fresh, .18 + .08 * icing) * (1. + .32 * grain);
          }
        }
      `)
      .replace('#include <lights_physical_fragment>', `
        #include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          if (vPlate.y > .5 && uTranslucent < .5) material.clearcoat = 0.;
        #endif
      `)
      .replace('#include <opaque_fragment>', `
        float rim = pow(1. - saturate(abs(dot(normal, normalize(vViewPosition)))), 2.4);
        float pixel = max(.0002, fwidth(vFault.x));
        float aa = min(.006, .46 * length(fwidth(vRest.xyz)));
        float sink = vPlate.z * (1. - smoothstep(.0, .48, vPlate.w));
        vec3 caustic = mix(uRimColor, uCrackColor, .33);
        if (vPlate.y > .5) {
          float lip = smoothstep(.76, .98, vLip + .11 * grain);
          float socket = 1. - smoothstep(.04, .61, vLip);
          if (uTranslucent < .5) {
            // Porous, softly lit cross section bounded by a chipped upper lip.
            vec3 biscuit = mix(uCrackColor, vec3(1., .91, .77), .19 + .81 * icing);
            outgoingLight += biscuit * (.064 + lip * (.28 + grain * .18));
            outgoingLight = mix(outgoingLight, uCreviceColor, .6 * socket + .25 * sink);
          } else {
            // The back reflection is offset from the white-hot front edge.
            float depth = abs(vLip - .23 - .08 * grain - .09 * rim);
            float band = 1. - smoothstep(.03, .13, depth);
            outgoingLight += caustic * (1.6 * lip + .51 * rim + .39 * socket) * (1. + grain * .32);
            outgoingLight = mix(outgoingLight, uCreviceColor, .13 + .81 * band);
            diffuseColor.a = .91;
          }
        } else {
          if (uTranslucent > .5) {
            // A longer light path through the curved sides deepens the candy tint.
            outgoingLight *= mix(vec3(1.), diffuse, .24 + .4 * rim);
          } else if (icing > .5) {
            outgoingLight *= 1. + .078 * shellGrain(vRest.xyz * 143.);
          }
          outgoingLight += uRimColor * rim * (.42 + .46 * uTranslucent - .3 * icing + .65 * vPlate.w);
          if (uHasFlecks > .5) {
            float fleck = shellFlecks(vRest.xyz * 9.5);
            outgoingLight = mix(outgoingLight, uFleckColor * (1. + uTranslucent), fleck * .92);
          }
          float stress = smoothstep(.42, .92, max(vPlate.x, vFault.y));
          float width = (.00275 - .0012 * uTranslucent - .0005 * icing) * uCrackWidth;
          float d = abs(vFault.x);
          float line = stress * (1. - smoothstep(width * .27, width + pixel * .8, d));
          float web = shellWeb(vRest.xyz, vPlate.x, aa);
          float shoulder = 1. - smoothstep(width * .32, width * 2.25 + pixel, d);
          float ao = sink * (1. - smoothstep(.001, .021 + pixel, vRest.w));
          ao = max(ao, .36 * vFault.z * (1. - smoothstep(.0, .012, vRest.w)));
          float shadow = max(.48 * web, stress * shoulder * (.64 + .14 * uTranslucent));
          outgoingLight = mix(outgoingLight, uCreviceColor, max(shadow, min(.94, 1.21 * ao)));
          float flash = uImpactGlow * (1. - smoothstep(.06, .52, distance(vRest.xyz, uImpactPoint)));
          outgoingLight += uRimColor * flash * (.14 + .16 * uTranslucent) * (1. - .6 * icing);
          vec3 fracture = mix(uCrackColor * .66, uCrackColor * .42, icing);
          fracture = mix(fracture, caustic * (2.35 + .78 * rim), uTranslucent);
          fracture += uRimColor * flash * (.37 - .32 * icing);
          float seam = max(line * (1. - .94 * max(sink, vFault.z)), web * (1. - .52 * ao));
          outgoingLight = mix(outgoingLight, fracture, seam);
          diffuseColor.a = mix(diffuseColor.a, 1., max(max(seam, shadow), max(ao, rim)));
        }
        if (vPlate.w > .08) {
          vec2 sub = peelSubShard(vRest.xyz);
          float crumble = smoothstep(.18, .96, vPlate.w);
          if (sub.y < crumble) discard;
          float splitEdge = 1. - smoothstep(.02, .11, sub.x);
          float nextSplit = smoothstep(crumble - .04, crumble + .18, sub.y);
          float glow = splitEdge * (1. - nextSplit * .65) * smoothstep(.08, .28, vPlate.w);
          outgoingLight = mix(outgoingLight, mix(uCrackColor, uCreviceColor, .25), glow * .85);
        }
        if (uCoatProgress < .999) {
          float drip = .055 * sin(vRest.x * 11. + vRest.z * 3.) + .042 * cos(vRest.z * 9.5 - vRest.x * 4.);
          float frontier = mix(uCoatHeight + .18, -.16, uCoatProgress) + drip;
          if (vRest.y < frontier) discard;
          float rimBand = exp(-max(0., vRest.y - frontier) * 28.);
          vec3 coatGlow = mix(uRimColor * 1.45 + vec3(.35), vec3(.66, .92, 1.15), uFrostRim);
          outgoingLight += coatGlow * rimBand * (1. - uCoatProgress * .45);
        }
        #include <opaque_fragment>
      `);
  };
  return mat;
}

export function shardMaterial(uniforms: Record<string, T.IUniform>) {
  const mat = new T.MeshPhysicalMaterial({ flatShading: true, envMapIntensity: 1.32, ior: 1.51 });
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `attribute float aBreak; varying float vBreak;\n` + shader.vertexShader
      .replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vBreak = aBreak;
        // Skew individual corners, keeping bevel pairs together at each corner.
        float facet = atan(position.z, position.x + .0001);
        float seed = instanceColor.r * 46.;
        transformed.xz *= 1. + .19 * sin(seed + 3. * facet);
        transformed.y += .043 * sin(seed * 2.) * position.x;
      `);
    shader.fragmentShader = `
      varying float vBreak;
      uniform vec3 uRimColor, uCrackColor;
      uniform float uTranslucent;
    ` + shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        float broken = smoothstep(.12, .91, vBreak);
        float matte = broken * (1. - uTranslucent);
        roughnessFactor = mix(roughnessFactor, .77, matte);
        vec3 interior = mix(uCrackColor, uRimColor, step(.5, roughness));
        diffuseColor.rgb = mix(diffuseColor.rgb, interior, .19 * matte);
      `)
      .replace('#include <lights_physical_fragment>', `
        #include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat *= 1. - matte;
        #endif
      `)
      .replace('#include <opaque_fragment>', `
        float glint = pow(1. - saturate(abs(dot(normal, normalize(vViewPosition)))), 2.);
        outgoingLight += uRimColor * broken * uTranslucent * (.15 + 1.55 * glint);
        diffuseColor.a = mix(diffuseColor.a, 1., broken * .55);
        #include <opaque_fragment>
      `);
  };
  return mat;
}
