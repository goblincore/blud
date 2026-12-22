// src/lab/sdf-zombie/webgpu/dream-skin.wgsl.ts
//
// Project a two-character painting onto posed skulls and rest-space zombie skin.

const query = new URLSearchParams(import.meta.env?.DEV ? globalThis.location?.search : '');
const look = query.get('dreamSkins');
export const dreamSkins = look === '1' || look === 'photo';
export const photoSkin = look === 'photo';
const variant = query.get('dreamVariant');

// The atlas is shared by all crowd instances. A spawn's map origin is stable
// through culling and crowd repacking, unlike a draw slot or a world position.
const column = variant === 'pale' ? '0.0' : variant === 'red' ? '1.0'
  : 'f32(i32(round(dot(gInstNmapOrigin.xz, vec2f(1.0, 3.0)))) & 1)';

// The source is a 1536 x 1024 pair of front elevations, sampled in top-down
// pixel coordinates. Wrap the sides onto featureless fabric and scalp.
export const DREAM_SKIN = !dreamSkins ? '' : /* wgsl */ `
  var bakedSkin = vec4f(0.0);
  if (faceCfg.x == 4.0 && hitBest >= 0 && bodyNormCfg.x > 0.0 && !isBone && !isOrgan) {
    let skinRest = anchor - gInstNmapOrigin;
    let skinTorso = hitBest >= i32(bodyNormAxis.z) && hitBest < i32(bodyNormAxis.w);
    let skinDelta = p - faceCentre;
    let skinQ = -faceQuat.xyz;
    let skinHead = (skinDelta + 2.0 * cross(skinQ, cross(skinQ, skinDelta) + faceQuat.w * skinDelta))
                   / max(faceAxes, vec3f(0.0001));
    let skinIndex = ${column};
    var skinPixel = vec2f(0);
    var skinGain = 1.0;
    let dark = skinIndex > 0.5;
    var photoAt = vec2f(0);
    var photoWeight = 0.0;
    let skinWeight = (1.0 - painted) * (1.0 - cutFace) * (1.0 - clamp(wm, 0.0, 1.0));
    if (!skinTorso && length(skinHead) < 1.52 && skinRest.y > 1.40 && abs(skinRest.x) < 0.125) {
      let lateral = skinHead.x * faceCfg.z;
      let front = smoothstep(0.12, 0.52, skinHead.z * faceCfg.z);
      let sy = clamp(192.0 - 123.0 * skinHead.y, 25.0, 321.0);
      let width = 90.0 - 28.0 * smoothstep(218.0, 308.0, sy) - 50.0 * (1.0 - smoothstep(24.0, 108.0, sy));
      let sx = clamp(lateral * 93.0, -width, width);
      skinPixel = mix(vec2f(lateral * 48.0, 95.0 - 44.0 * skinHead.y), vec2f(sx, sy), front);
      let hy = clamp(0.52 - 0.415 * skinHead.y, 0.055, 0.95);
      let span = 58.0 - 28.0 * smoothstep(0.72, 0.98, hy) - 30.0 * (1.0 - smoothstep(0.0, 0.25, hy));
      let hx = clamp(lateral * 60.0, -span, span);
      photoAt = select(vec2f(492.0 + hx + 12.0 * hy, 215.0 + hy * 188.0),
                       vec2f(628.0 + hx, 68.0 + hy * 159.0), dark);
      // Keep some high-resolution bone structure underneath the captured light.
      photoWeight = front * 0.76;
      faceCover = skinWeight;
      faceSheetCover = skinWeight;
    } else if (skinTorso) {
      let ny = clamp((1.47 - skinRest.y) / 0.59, 0.0, 1.0);
      let front = smoothstep(0.0, 0.085, skinRest.z - 0.02);
      let x = clamp(skinRest.x * 914.0, -157.0, 157.0);
      skinPixel = mix(vec2f(x * 0.83, 881.0 - 128.0 * ny), vec2f(x, 361.0 + 608.0 * ny), front);
      let tx = clamp(skinRest.x * 498.0, -77.0, 77.0);
      photoAt = select(vec2f(507.0 + tx, 395.0 + 380.0 * ny),
                       vec2f(636.0 + tx * 0.66 + 20.0 * ny, 238.0 + 230.0 * ny), dark);
      photoWeight = front * 0.85;
      skinGain = 0.9;
    } else if (skinRest.y > 1.10 || abs(skinRest.x) > 0.19) {
      let arm = clamp((1.42 - skinRest.y) / 0.61, 0.0, 1.0);
      let side = select(-1.0, 1.0, skinRest.x > 0.0);
      skinPixel = vec2f(side * (213.0 + arm * 100.0) + 338.0 * (skinRest.z - 0.04), 436.0 + 510.0 * arm);
      let armX = 122.0 + 132.0 * arm;
      photoAt = select(vec2f(501.0 + side * armX, 399.0 + 217.0 * arm),
                       vec2f(603.0 + side * 108.0 + arm * (130.0 + 115.0 * side), 250.0 + 184.0 * arm), dark);
      photoAt.x += clamp(210.0 * (skinRest.z - 0.04), -19.0, 19.0);
      // Foreshortening in the source makes a direct arm projection streak.
      photoWeight = 0.25;
    } else {
      // The studio sheet ends at the belt. Reuse the bare arm on each side,
      // lining the elbow up with the knee and the wrist with the ankle.
      // Stay inside the arm contours to keep cloth and backdrop off the legs.
      let side = select(-1.0, 1.0, skinRest.x > 0.0);
      let leg = clamp((1.06 - skinRest.y) / 0.96, 0.0, 1.0);
      let across = clamp((abs(skinRest.x) - 0.10) * 330.0 + skinRest.z * 68.0, -27.0, 27.0);
      skinPixel = vec2f(side * (224.0 + 100.0 * leg + across), 451.0 + 460.0 * leg);
    }
    // The bottom band contains unretouched gameplay samples. Keep the
    // in-scene value pattern while turning back to the sheet at grazing angles.
    if (faceCfg.y > 0.5 && photoWeight > 0.0) {
      let uvPhoto = vec2f((photoAt.x + 450.0 * skinIndex) / 1536.0, 1.0 - (1024.0 + photoAt.y) / 2176.0);
      let photo = texel(faceTex, uvPhoto).rgb;
      bakedSkin = vec4f(photo * photo, skinWeight * photoWeight);
    }
    let skinUv = vec2f((384.0 + 768.0 * skinIndex + skinPixel.x) / 1536.0, 1.0 - skinPixel.y / 2176.0);
    let dye = texel(faceTex, skinUv).rgb;
    let skinPaint = pow(dye, vec3f(2.2)) * skinGain;
    albedo = mix(albedo, mix(skinPaint, bakedSkin.rgb, bakedSkin.a), skinWeight);
  }`;

// Limit double lighting while letting a baked highlight recede in darkness.
export const DREAM_SKIN_LIGHT = !dreamSkins ? '' : /* wgsl */ `
  if (bakedSkin.a > 0.0) {
    let keyPower = dot(amb + flashDirect + listDiff + lvl * keyI * keyC, vec3f(0.2126, 0.7152, 0.0722));
    let response = 0.19 + 0.81 * smoothstep(0.0, 0.68, keyPower);
    let preserve = bakedSkin.a * 0.90 * (1.0 - clamp(gore + gInstMelt.x, 0.0, 1.0));
    fleshLit = mix(fleshLit, bakedSkin.rgb * response, preserve);
  }`;
