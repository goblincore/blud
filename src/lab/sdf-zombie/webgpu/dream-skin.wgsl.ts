// src/lab/sdf-zombie/webgpu/dream-skin.wgsl.ts
//
// Map studio and archived zombie skins onto posed skulls and rest-space bodies.

const query = new URLSearchParams(import.meta.env?.DEV ? globalThis.location?.search : '');
const look = query.get('dreamSkins');
export const grinSkin = look === 'grin';
export const teethSkin = look === 'teeth';
export const teethPair = teethSkin && query.get('dreamPair') === '1' && query.get('dreamLook') === 'hollow-teeth'
  && query.get('room') === '1' && query.get('dreamSolo') !== '1';
export const dreamSkins = teethSkin || grinSkin || look === '1' || look === 'photo';
export const photoSkin = look === 'photo';
const variant = query.get('dreamVariant');

// The atlas is shared by all crowd instances. A spawn's map origin is stable
// through culling and crowd repacking, unlike a draw slot or a world position.
const column = variant === 'pale' ? '0.0' : variant === 'red' ? '1.0'
  : 'f32(i32(round(dot(gInstNmapOrigin.xz, vec2f(1.0, 3.0)))) & 1)';

// Pale's four material tiles share one rest-space field across joints. Fade
// the chest marking into the sides and rotate the grin with the skull.
const pale = /* wgsl */ `
  if (faceCfg.x == 4.0 && hitBest >= 0 && bodyNormCfg.x > 0.0 && !isBone && !isOrgan) {
    let rest = anchor - gInstNmapOrigin;
    let skinWeight = (1.0 - painted) * (1.0 - cutFace) * (1.0 - clamp(wm, 0.0, 1.0));
    let across = vec2f(rest.x + 0.55*rest.z, rest.y + 0.23*rest.z);
    let along = vec2f(rest.z - 0.64*rest.x, rest.y - 0.33*rest.x);
    let a = 0.01 + 0.48 * abs(fract(across * 1.05 + 0.24)*2.0 - 1.0);
    let b = 0.01 + 0.48 * abs(fract(along * 1.48 + 0.16)*2.0 - 1.0);
    let ivory = texel(faceTex, vec2f(0.5, 0.5) + a).rgb;
    let mottled = texel(faceTex, vec2f(0.5, 0.0) + b).rgb;
    var dye = mix(ivory, mottled, 0.37 + 0.22*smoothstep(0.98, 1.44, rest.y));
    let chestUV = clamp(vec2f(0.5+rest.x/0.36, (1.47-rest.y)/0.59), vec2f(0.01), vec2f(0.99));
    let chest = texel(faceTex, 0.5 * vec2f(chestUV.x, 1.0-chestUV.y)).rgb;
    let front = smoothstep(0.0, 0.085, rest.z-0.02) * (1.0-smoothstep(0.12, 0.181, abs(rest.x)));
    dye = mix(dye, chest, front*smoothstep(0.90,1.01,rest.y));
    let d = p - faceCentre;
    let q = -faceQuat.xyz;
    let head = (d + 2.0 * cross(q, cross(q,d) + faceQuat.w*d)) / max(faceAxes, vec3f(0.0001));
    let hood = smoothstep(1.355,1.485,rest.y) * (1.0-smoothstep(0.112,0.161,abs(rest.x)));
    if (hood > 0.0) {
      let local = vec2f(head.x*faceCfg.z, -head.y);
      let uv = clamp(vec2f(0.49,0.48) + local * vec2f(0.35,0.34), vec2f(0.01), vec2f(0.99));
      let smile = texel(faceTex, vec2f(0.0,1.0) + uv*vec2f(0.5,-0.5)).rgb;
      let scalp = texel(faceTex, vec2f(0.5*uv.x, 0.98-0.12*uv.y)).rgb;
      dye = mix(dye, mix(scalp, smile, smoothstep(0.08,0.46,head.z*faceCfg.z)), hood);
      faceCover = skinWeight * hood;
      faceSheetCover = faceCover;
    }
    albedo = mix(albedo, pow(dye,vec3f(2.2)) * mix(0.76,1.65,hood), skinWeight);
  }`;

// Hollow · teeth. Four 627px material tiles followed by the losslessly
// packed 264×628 capture. Depth and angle data sit below the capture.
const hollow = /* wgsl */ `
  if (faceCfg.x == 4.0 && hitBest >= 0 && bodyNormCfg.x > 0.0 && !isBone && !isOrgan) {
    let rest = anchor - gInstNmapOrigin;
    let skinWeight = (1.0 - painted) * (1.0 - cutFace) * (1.0 - clamp(wm, 0.0, 1.0));
    let pixel = vec2f(1.0,-1.0) / vec2f(textureDimensions(faceTex, 0));
    let tile = pixel * 627.0;
    let top = vec2f(0.0, 1.0);
    let across = vec2f(rest.x + 0.55*rest.z, rest.y + 0.23*rest.z);
    let along = vec2f(rest.z - 0.64*rest.x, rest.y - 0.33*rest.x);
    let a = 0.01 + 0.98 * abs(fract(across * 1.05 + 0.24)*2.0 - 1.0);
    let b = 0.01 + 0.98 * abs(fract(along * 1.48 + 0.16)*2.0 - 1.0);
    let limbUV = top + tile * vec2f(1.0,0.0);
    var dye = mix(texel(faceTex, limbUV + tile*a).rgb, texel(faceTex, limbUV + tile*b).rgb, 0.32);
    let chestUV = clamp(vec2f(0.5+rest.x/0.36, (1.47-rest.y)/0.59), vec2f(0.01), vec2f(0.99));
    let chest = texel(faceTex, top + tile * (vec2f(0.0,1.0) + chestUV)).rgb;
    let back = texel(faceTex, top + tile * (vec2f(1.0,1.0) + chestUV)).rgb;
    let torso = smoothstep(0.87,1.04,rest.y) * (1.0-smoothstep(0.117,0.184,abs(rest.x)));
    dye = mix(dye, mix(back, chest, smoothstep(-0.056,0.084,rest.z)), torso);
    // Project the continuous bind-pose surface into the original camera.
    // Blend into skull coordinates through the neck so a head turn doesn't
    // drag the painted collar. The capture and material atlas share a sampler.
    let hood = smoothstep(1.355,1.485,rest.y) * (1.0-smoothstep(0.112,0.161,abs(rest.x)));
    var source = rest;
    var cheek = 0.0;
    if (hood > 0.0) {
      let d = p - faceCentre;
      let q = -faceQuat.xyz;
      let local = (d + 2.0 * cross(q,cross(q,d) + faceQuat.w*d)) * vec3f(faceCfg.z,1.0,faceCfg.z);
      let head = local / max(faceAxes,vec3f(0.0001));
      // Extend just the zygomatic ridge around the cheek. Keep the eye
      // sockets and mouth in their original positions.
      let ridge = vec2f((abs(head.x)-0.71)/0.39,(head.y+0.19+0.38*(0.70-abs(head.x)))/0.24);
      cheek = (1.0-smoothstep(0.32,1.05,length(ridge))) * smoothstep(0.06,0.37,head.z) * hood;
      let scalpUV = clamp(vec2f(0.5+0.38*head.x+0.1*head.z,0.50-0.38*head.y),vec2f(0.01),vec2f(0.99));
      dye = mix(dye,texel(faceTex,top + tile*scalpUV).rgb,hood);
      source = mix(rest,local+vec3f(0.0,1.61945666,0.10612046),hood*smoothstep(1.425,1.515,rest.y));
      faceCover = skinWeight * hood;
      faceSheetCover = faceCover;
    }
    // Hollow's saved VP rebased at the spawn. Crop origin (254,84) in 640×480.
    let w = 2.80228197 - dot(source.yz,vec2f(0.27635565,0.96105544));
    let clip = vec2f(1.35303582*source.x,-1.58727062+dot(source.yz,vec2f(1.73378991,-0.49855879)));
    let photo = vec2f(66.0,156.0) + vec2f(320.0,-240.0)*clip/w;
    let uv = clamp(vec2f(mix(photo.x,66.0,0.10*cheek),photo.y),vec2f(0.0),vec2f(131.99,313.99));
    let capture = texel(faceTex,top + pixel*(vec2f(1254.0,0.0)+2.0*uv));
    let info = texel(faceTex,top + pixel*(vec2f(1254.5,628.5)+floor(uv)));
    let savedW = dot(info.rg,vec2f(0.255,65.28));
    // Fade out grazing samples before they smear, and reject points behind
    // the recorded surface (including the back of the head and crossed limbs).
    let coverage = capture.a * max(cheek,smoothstep(0.20,0.63,info.b)) *
                   (1.0 - smoothstep(0.012,0.048,abs(w-savedW)-0.035*cheek));
    let fill = pow(dye*vec3f(1.0,1.07,1.105),vec3f(2.2));
    // Keep the photographed tendon ridges. Use more of the chest tile
    // only where they break off at the shoulder caps and under the jaw.
    let collarY = source.y - 0.13*abs(source.x);
    let collar = smoothstep(1.275,1.372,collarY) * (1.0-smoothstep(1.45,1.522,collarY))
               * (1.0-smoothstep(0.174,0.250,abs(source.x)));
    let clavicleUV = clamp(vec2f(0.5+source.x/0.51,(1.515-collarY)/0.67),vec2f(0.015),vec2f(0.985));
    let clavicle = texel(faceTex,top + tile*(vec2f(0.0,1.0)+clavicleUV)).rgb;
    let join = max(smoothstep(0.104,0.19,abs(source.x)),smoothstep(1.41,1.48,collarY));
    let photoSkin = capture.rgb + cheek*vec3f(0.125,0.093,0.074);
    let sinew = mix(photoSkin,clavicle,mix(0.16,0.67,join)) * vec3f(1.16,0.74,0.78);
    let pigment = mix(fill,mix(photoSkin,sinew,collar),coverage);
    bakedSkin = vec4f(pigment,mix(0.47,1.0,coverage)*skinWeight);
    albedo = mix(albedo,pigment*0.56,skinWeight);
  }`;

// The source is a 1536 x 1024 pair of front elevations, sampled in top-down
// pixel coordinates. Wrap the sides onto featureless fabric and scalp.
const studio = /* wgsl */ `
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
    let dye = texel(faceTex, skinUv${teethPair ? ' * vec2f(1.0, 2176.0/3430.0)' : ''}).rgb;
    let skinPaint = pow(dye, vec3f(2.2)) * skinGain;
    albedo = mix(albedo, mix(skinPaint, bakedSkin.rgb, bakedSkin.a), skinWeight);
  }`;

// The Ring pair spawns on opposite sides of x = -4.8. Match the first
// spawn's archived projection even if the actors subsequently cross paths.
const pair = teethPair ? `if (gInstNmapOrigin.x < -4.8) {${studio}} else {${hollow}}` : '';
export const DREAM_SKIN = !dreamSkins ? '' : grinSkin ? pale
  : 'var bakedSkin = vec4f(0.0);' + (pair || (teethSkin ? hollow : studio));

// Limit double lighting while letting a baked highlight recede in darkness.
// For paired relighting targets keep the material but skip the final photo
// overlay. Otherwise Hollow restores up to 98% of the front light in every view.
export const DREAM_SKIN_LIGHT = !dreamSkins || grinSkin || query.get('dreamRelightData') === '1' ? '' : /* wgsl */ `
  if (bakedSkin.a > 0.0) {
    let keyPower = dot(amb + flashDirect + listDiff + lvl * keyI * keyC, vec3f(0.2126, 0.7152, 0.0722));
    let response = ${teethSkin ? '0.42 + 0.58 * smoothstep(0.0, 0.25, keyPower)' : '0.19 + 0.81 * smoothstep(0.0, 0.68, keyPower)'};
    let preserve = bakedSkin.a * ${teethSkin ? '0.98' : '0.90'} * (1.0 - clamp(gore + gInstMelt.x, 0.0, 1.0));
    fleshLit = mix(fleshLit, bakedSkin.rgb * response, preserve);
  }`;
