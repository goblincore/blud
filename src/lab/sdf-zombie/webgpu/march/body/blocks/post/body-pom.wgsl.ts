// src/lab/sdf-zombie/webgpu/march/body/blocks/post/body-pom.wgsl.ts
//
// POM SPIKE (2026-12-03; march/pom-flag.ts, docs/dev-notes/2026-12-03-pom-spike/): parallax occlusion mapping of a
// body's baked DETAIL HEIGHT inside the body normal block, after the region is chosen and before its four taps.
// Off (the default), none of this text is in the shader.
//
// THE HEIGHT rides the alpha of a `pom-spike/<character>-body-nh.png` atlas copy: alpha 255 is flush with the march
// surface, 0 is cRange below it (the texel (W - 1, 0) header 'P', 'H', cRange in 0.01 mm). The march surface is the
// top of a thin shell; the detail's proudest point is flush with it and the rest is carved in. An atlas without the
// header (any shipped one) skips the block, so every other body shades as before.
//
// THE TRACE is in REST space, where the atlas lives: the view ray and the shading normal are rotated world -> rest
// with the hit prim's own rotation (the one the block's tangent frame inverts below), and walk from the rest hit
// point `nmapAnc`. Each step's point is turned into the region's cylinder coordinates (along the axis, round it, out
// from it), so the height is read exactly where the normal map is: the same u, the same band row.
//
// THE BASE SURFACE the depth is measured from is not a plane but the region's own CYLINDER through the hit, its radius
// sloped along the axis by the rest normal's tilt (a cone: a waist that narrows keeps its depth): depth(s) =
// R0 + k w(s) - r(s). A ray grazing the body therefore climbs back OUT of the shell after a chord of
// 2 sqrt(2 R0 c), and in 'carve' mode a ray that leaves the shell before it reaches the relief is DROPPED (discard):
// the outline is cut by the relief. 'flat' measures depth from the tangent plane (s cos) instead, so the ray can never
// leave: classic POM, the interior moves and the outline cannot.
//
// FADED where the cylinder model is wrong: a hit whose rest normal is not mostly radial (a shoulder top, a limb end:
// the bake's radial rays graze there too) carves less, to nothing below align 0.5.
//
// COST (per lit pixel with a region): one header tap, the four prim rows of the rest rotation, then up to POM_STEPS + 1
// bilinear alpha reads (four textureLoads each) until the ray meets the relief. The depth (t, the colour's w) is
// pushed to the relief, so the depth test, the fog and the upscaler see it; p, the lighting's position, is not
// (at most cRange / cos away).
import { ROW_PRIM_A, ROW_PRIM_B, ROW_PRIM_QUAT, ROW_REST_B } from '../../../layout';
import type { PomMode } from '../../../pom-flag';

/**
 * The hit prim's world -> rest rotation `<v>Q` (the body normal block's nmapQ, rebuilt from the same rows), and its
 * rest axis `<v>AxR`. `restA` is the expression for the prim's REST_A row (xyz).
 */
export function restRotation(v: string, restA: string, ind: string): string {
  return [
    `let ${v}Rb = textureLoad(data, vec2<i32>(hitBest, ${ROW_REST_B} + gBand), 0).xyz;`,
    `let ${v}Pa = textureLoad(data, vec2<i32>(hitBest, ${ROW_PRIM_A} + gBand), 0).xyz;`,
    `let ${v}Pb = textureLoad(data, vec2<i32>(hitBest, ${ROW_PRIM_B} + gBand), 0).xyz;`,
    `var ${v}Q = vec4<f32>(0.0, 0.0, 0.0, 1.0);`,
    `let ${v}O = textureLoad(data, vec2<i32>(hitBest, ${ROW_PRIM_QUAT} + gBand), 0);`,
    `if (abs(1.0 - ${v}O.w) > 1e-6) { ${v}Q = vec4<f32>(-${v}O.xyz, ${v}O.w); }`,
    `let ${v}AxP = ${v}Pb - ${v}Pa;`,
    `let ${v}AxR = ${v}Rb - ${restA};`,
    `if (length(${v}AxP) > 1e-6 && length(${v}AxR) > 1e-6) {`,
    `  ${v}Q = qMulQ(qFromToV(qRot(${v}Q, normalize(${v}AxP)), normalize(${v}AxR)), ${v}Q);`,
    `}`,
  ].map(l => ind + l).join('\n');
}

/** Linear steps of the trace (the crossing is then interpolated between the last two). */
export const POM_STEPS = 32;
/** The behind-the-outline probe: sphere steps and reach (m) past a shell exit. */
export const POM_PROBE_STEPS = 16;
export const POM_PROBE_REACH = '0.6';

/** The block, spliced right inside the body normal block's `if (region found)`. Empty when off. */
export function pomBlock(mode: PomMode): string {
  if (mode === 'off' || mode === 'wound') return '';
  const flat = mode === 'flat';
  return /* wgsl */ `
        // POM SPIKE (body-pom.wgsl.ts, ?pom${flat ? '=flat' : ''}): trace the baked detail height along the ray in the
        // region's cylinder coordinates; move the region point (and t) to where it meets the relief.
        let pomDim = vec2<f32>(textureDimensions(bodyNormTex, 0));
        let pomHdr = textureLoad(bodyNormTex, vec2<i32>(i32(pomDim.x) - 1, 0), 0) * 255.0;
        if (round(pomHdr.x) == 80.0 && round(pomHdr.y) == 72.0 && nmapMask > 0.5) {
          let pomRange = (round(pomHdr.z) * 256.0 + round(pomHdr.w)) * 1e-5;
${restRotation('pom', 'nmapRa.xyz', '          ')}
          let pomRd = normalize(qRot(pomQ, rd));
          let pomNr = normalize(qRot(pomQ, n));
          let pomL = length(nmapBA);
          let pomA = nmapBA / pomL;
          let pomAlign = dot(pomNr, nmapBRad / nmapBestD);
          let pomCos = -dot(pomRd, pomNr);
          if (pomAlign > 0.5 && pomCos > 0.0 && pomRange > 0.0) {
            let pomFade = smoothstep(0.5, 0.8, pomAlign) * min(nmapStr, 1.0);
            // dR/dw: the cone through the hit whose surface the rest normal is.
            let pomK = clamp(-dot(pomNr, pomA) / pomAlign, -2.0, 2.0);
            let pomC0 = nmapAnc - nmapBRad;
            let pomF = normalize(vec3<f32>(0.0, 0.0, 1.0) - pomA * pomA.z);
            let pomS = cross(pomF, pomA);
            let pomWi = i32(pomDim.x);
            let pomLo = i32(nmapBRow0);
            let pomHi = i32(nmapBRow0 + nmapBRows) - 1;
            // Far enough to reach the deepest carve head on, and at a graze no further than the shell's chord.
            let pomLen = min(pomRange / max(pomCos, 0.02), 2.0 * sqrt(2.0 * nmapBestD * pomRange) + pomRange);
            let pomDs = pomLen / ${POM_STEPS}.0;
            var pomPrevS = 0.0;
            var pomPrevG = 0.0;
            var pomHitS = pomLen;
            var pomExit = false;
            for (var pomI = 0; pomI <= ${POM_STEPS}; pomI++) {
              let pomSs = f32(pomI) * pomDs;
              let pomQp = nmapAnc + pomRd * pomSs - pomC0;
              let pomWa = dot(pomQp, pomA);
              let pomRv = pomQp - pomA * pomWa;
              let pomDepth = ${flat ? 'pomSs * pomCos' : 'nmapBestD + pomK * pomWa - length(pomRv)'};
              ${flat ? '' : 'if (pomI > 0 && pomDepth < 0.0) { pomExit = true; break; }'}
              let pomU = atan2(dot(pomRv, pomS), dot(pomRv, pomF)) * 0.15915494 + 0.5;
              let pomP = vec2<f32>(pomU * pomDim.x - 0.5, nmapBRow0 + (nmapBT + pomWa / pomL) * nmapBRows - 0.5);
              let pomIp = floor(pomP);
              let pomFr = pomP - pomIp;
              let pomX0 = ((i32(pomIp.x) % pomWi) + pomWi) % pomWi;
              let pomX1 = (pomX0 + 1) % pomWi;
              let pomY0 = clamp(i32(pomIp.y), pomLo, pomHi);
              let pomY1 = clamp(i32(pomIp.y) + 1, pomLo, pomHi);
              let pomAl = mix(
                mix(textureLoad(bodyNormTex, vec2<i32>(pomX0, pomY0), 0).w, textureLoad(bodyNormTex, vec2<i32>(pomX1, pomY0), 0).w, pomFr.x),
                mix(textureLoad(bodyNormTex, vec2<i32>(pomX0, pomY1), 0).w, textureLoad(bodyNormTex, vec2<i32>(pomX1, pomY1), 0).w, pomFr.x),
                pomFr.y);
              let pomG = pomDepth - (1.0 - pomAl) * pomRange * pomFade;
              if (pomG >= 0.0) {
                pomHitS = select(pomPrevS + pomDs * (-pomPrevG) / max(pomG - pomPrevG, 1e-6), 0.0, pomI == 0);
                break;
              }
              pomPrevS = pomSs;
              pomPrevG = pomG;
            }
${flat ? '' : `            // THE OUTLINE: the ray climbed out of the shell before it met the relief. A post-hit block cannot show
            // what lies further along the ray, so a drop is only right where NOTHING does: an OUTER outline. Probe
            // on from the exit with the walk's own field (${POM_PROBE_STEPS} sphere steps, ${POM_PROBE_REACH} m); a ray that meets flesh again (an
            // arm's edge over the torso) keeps the un-displaced hit instead (no parallax there, and no hole).
            if (pomExit) {
              var pomTt = pomLen;
              var pomBehind = false;
              for (var pomJ = 0; pomJ < ${POM_PROBE_STEPS}; pomJ++) {
                let pomDr = mapBody(camPos + rd * (t + pomTt), data, vec4<f32>(0.0), woundCfg, woundCfg2, volumeTex, volumeMin, volumeInvExtent, volumeWarp, volumeClip, segVolumeAtlas, segVolumeMeta, perfCfg, inst, instCfg).x;
                if (pomDr < 0.002) { pomBehind = true; break; }
                pomTt = pomTt + pomDr;
                if (pomTt > ${POM_PROBE_REACH}) { break; }
              }
              if (!pomBehind) { discard; return vec4<f32>(0.0, 0.0, 0.0, 0.0); }
              pomHitS = 0.0;
            }
`}            let pomX = nmapAnc + pomRd * pomHitS - pomC0;
            let pomWx = dot(pomX, pomA);
            nmapBRad = pomX - pomA * pomWx;
            nmapBestD = max(length(nmapBRad), 1e-4);
            nmapBT = clamp(nmapBT + pomWx / pomL, 0.0, 1.0);
            t = t + pomHitS;
          }
        }`;
}
