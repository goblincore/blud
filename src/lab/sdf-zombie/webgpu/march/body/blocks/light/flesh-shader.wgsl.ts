// src/lab/sdf-zombie/webgpu/march/body/blocks/light/flesh-shader.wgsl.ts
//
// THE PLAIN FLESH SHADER (?fleshshader, flesh-net-flag.ts; a prototype, 2026-11-29). The flesh net's wound look
// written by hand, with no network, to answer whether the network earns its cost. It reads what the network reads
// (the blood layer and the wound features of flesh-net.wgsl.ts) and follows the material the network was taught from
// (docs/dev-notes/2026-11-28-flesh-reference-still/make_net_pairs.py, material()). Two pieces, both empty with the
// switch off:
//
//   FLESH_SHADER_SURFACE  end of the post-hit chain, after the features: the ALBEDO is changed (bruise ring, muscle
//                         grain, fat seams, blood stain, the blood itself) and the wet coat is measured
//   FLESH_SHADER_COMPOSE  in the compose, after the lit sum: the cavity's shadow over all of it, blood's own lighting,
//                         then the coat's highlight and its reflection of the surround
//
// Unlike the network it works ON the albedo the chain has built, so every layer under it survives without special
// handling: a face sheet, paint, mottle, grain, soot. And the wound's wetness no longer rides the skin's: the coat's
// highlight is its own term, so skin can be matte (a flesh look, flesh-look.ts) while a wound stays wet.
//
// THE CORPSE SKIN (?fleshshader=corpse, 2026-11-30). What the owner liked most in the network was not the wounds but
// the skin: paler, greyer, matte, "a more corpse like appearance". The 'pale' flesh look gets there by handing every
// body one skin colour. This does it in the shader, FROM each body's own colour, so a green goblin becomes a dead
// green goblin: the skin's colour is pulled toward its own grey, tinted sallow, blotched livid on the network's own
// mottle pattern, and its highlight, rim and scatter are mostly taken away. Open flesh and blood are left alone.
// With it compiled in, march debug mode 55 is the plain shader without it.
import { FLESH_NET_FEATURES, NET_INPUT_ARRAY, NET_MATERIAL_INPUTS } from './flesh-net.wgsl';
import { FLESH_NET, FLESH_SHADER, FLESH_SHADER_CORPSE, LIVE_FLESH } from '../../../flesh-net-flag';

/** The values the look is tuned with. Colours are linear. */
export const FLESH_SHADER_TUNE = {
  /** What a bruise does to the skin's colour (a multiply), and how much of it at the ring's darkest. */
  bruiseTint: [0.27, 0.1, 0.23],
  bruiseAmt: 0.65,
  /** The flush of the skin just outside the bruise (a multiply). */
  flushTint: [0.83, 0.38, 0.51],
  flushAmt: 0.35,
  /** Muscle between its fibres and on them (a multiply over the game's own muscle colour). */
  grainLo: 0.6,
  grainHi: 1.5,
  /** The seams between fat lobules (a multiply). */
  seamTint: [0.72, 0.36, 0.3],
  /** How dark the floor of a deep crater goes (a multiply at 4 cm), and where the darkening starts (4 cm = 1). */
  cavityFloor: 0.5,
  cavityFrom: 0.45,
  /** A thin film of blood over whatever is under it, how much of it at the stain's fullest, and how much of that
   *  is left on open fat and muscle (the material's own tissue colours already carry their blood). */
  stainColor: [0.15, 0.006, 0.008],
  stainAmt: 0.8,
  stainInWound: 0.15,
  /** Blood, thin and pooled. */
  bloodThin: [0.22, 0.004, 0.004],
  bloodDeep: [0.09, 0.001, 0.001],
  /** The coat's two highlights (a soft one and a pinpoint) and its reflection of the surround. */
  coatSoft: 0.35,
  coatSharp: 3.0,
  coatAmbient: 0.2,
  /** THE CORPSE SKIN. How far the skin's colour goes toward its own grey, the sallow cast over that (a multiply), the
   *  livid blotches (a multiply, and how much of it at a blotch's middle), and how much of the skin's highlight, rim
   *  and scatter is taken away. */
  corpseGrey: 0.6,
  corpseTint: [0.95, 0.82, 0.73],
  corpseLivid: [0.7, 0.71, 0.92],
  corpseLividAmt: 0.45,
  corpseMatte: 0.7,
  /** Open fat and open muscle under the corpse skin (multiplies over the game's own tissue colours). */
  corpseFat: [0.68, 0.4, 0.15],
  corpseMuscle: [0.5, 0.3, 0.15],
} as const;

const T = FLESH_SHADER_TUNE;
const f = (x: number): string => (Number.isInteger(x) ? x.toFixed(1) : String(x));
const v3 = (c: readonly number[]): string => `vec3<f32>(${c.map(f).join(', ')})`;
const mode = (m: number): string => `(debugCfg.x > ${(m - 0.5).toFixed(1)} && debugCfg.x < ${(m + 0.5).toFixed(1)})`;

// Alone, the plain shader is the frame and mode 46 is the old shading. With the network compiled in too, the network
// is the frame and the plain shader is mode 50.
const ON = !LIVE_FLESH && FLESH_NET ? (FLESH_SHADER_CORPSE ? `(${mode(50)} || ${mode(55)})` : mode(50)) : `!${mode(46)}`;

const CORPSE_SKIN = !FLESH_SHADER_CORPSE ? '' : /* wgsl */ `
    // THE CORPSE SKIN: whole skin only (not the open flesh, not char), from the body's own colour.
    if (${LIVE_FLESH ? 'fleshMode > 1.5 && ' : ''}!${mode(55)}) {
      fshSkin = (1.0 - max(smoothstep(0.01, 0.05, fshDrn), smoothstep(0.33, 0.42, wm))) * (1.0 - cm);
      let fshGrey = dot(fshA, vec3<f32>(0.2126, 0.7152, 0.0722));
      var fshDead = mix(fshA, vec3<f32>(fshGrey), ${f(T.corpseGrey)}) * ${v3(T.corpseTint)};
      fshDead = fshDead * mix(vec3<f32>(1.0), ${v3(T.corpseLivid)}, smoothstep(0.45, 0.8, nfMottle * 0.5 + 0.5) * ${f(T.corpseLividAmt)});
      fshA = mix(fshA, fshDead, fshSkin);
      // OPEN FLESH, toward the network's: its fat is darker and more orange, its muscle darker and redder (measured
      // against the network's frames, fit_look.py). Giving open flesh MORE light was tried and was wrong.
      fshA = fshA * mix(vec3<f32>(1.0), ${v3(T.corpseFat)}, fshFat * (1.0 - fshMus)) * mix(vec3<f32>(1.0), ${v3(T.corpseMuscle)}, fshMus);
      fshSkin = fshSkin * nfGate;
    }`;

// Keep the expensive wound-list scan and material noise inside a uniform
// branch. Original bypasses both materials and their shared inputs.
const coatNormal = LIVE_FLESH ? 'fshNormal' : 'nfNc';
const surfaceState = /* wgsl */ `
  // THE PLAIN FLESH SHADER (flesh-shader.wgsl.ts): the wound look on the albedo, by hand.
  let fshOn = ${ON};
  var fshCoat = 0.0;
  var fshBld = 0.0;
  var fshOcc = 1.0;${FLESH_SHADER_CORPSE ? '\n  var fshSkin = 0.0;' : ''}
`;
const surfaceMaterial = /* wgsl */ `  if (fshOn && nfGate > 0.0) {
    // Layers by how deep the crater has dug: torn raw skin at its lip, a band of fat, then muscle.
    let fshDrn = nfDepth + nfGrain * 0.03 + nfFine * 0.02;
    let fshRaw = max(smoothstep(0.01, 0.05, fshDrn), smoothstep(0.33, 0.42, wm + nfFine * 0.04) * 0.8);
    let fshFat = smoothstep(0.06, 0.15, fshDrn);
    let fshMus = smoothstep(0.24, 0.4, fshDrn);
    fshBld = smoothstep(0.12, 0.3, nfThick) * nfGate;
    var fshA = albedo;${CORPSE_SKIN}
    // A BRUISE RING round the crater, outside the torn lip, and a flush outside that.
    fshA = fshA * mix(vec3<f32>(1.0), ${v3(T.flushTint)}, smoothstep(0.0, 0.15, wm) * (1.0 - fshRaw) * ${f(T.flushAmt)});
    fshA = fshA * mix(vec3<f32>(1.0), ${v3(T.bruiseTint)}, smoothstep(0.03, 0.3, wm) * (1.0 - fshRaw) * ${f(T.bruiseAmt)});
    // FAT is lobed (nfLob is 1 on the seams); MUSCLE has a grain along the body's height.
    fshA = fshA * mix(vec3<f32>(1.0), ${v3(T.seamTint)}, smoothstep(0.8, 0.97, nfLob) * fshFat * (1.0 - fshMus));
    fshA = fshA * mix(1.0, mix(${f(T.grainLo)}, ${f(T.grainHi)}, smoothstep(0.3, 0.75, nfGrain * 0.5 + 0.5)), fshMus);
    // BLOOD: a thin film over whatever is under it, then the liquid itself, darker where it is thick.
    fshA = mix(fshA, ${v3(T.stainColor)}, nfStain * mix(1.0, ${f(T.stainInWound)}, fshFat) * ${f(T.stainAmt)});
    fshA = mix(fshA, mix(${v3(T.bloodThin)}, ${v3(T.bloodDeep)}, smoothstep(0.25, 0.8, nfThick)), fshBld);
    albedo = mix(albedo, fshA, nfGate);
    // THE WET COAT: none on whole skin, more on raw skin, fat and muscle, all of it on blood. Char is dry.
    fshCoat = mix(mix(mix(max(0.5 * fshRaw, 0.5 * nfStain), 0.6, fshFat), 0.9, fshMus), 1.0, fshBld)
            * (1.0 - 0.9 * cm * (1.0 - fshBld)) * nfGate;
    // A DARK CAVITY: little light of any kind reaches the floor of a deep crater (the compose shades the whole sum).
    fshOcc = mix(1.0, ${f(T.cavityFloor)}, smoothstep(${f(T.cavityFrom)}, 1.0, nfDepth) * (1.0 - fshBld) * nfGate);
  }
`;
export const FLESH_SHADER_SURFACE = !FLESH_SHADER ? '' : !LIVE_FLESH
  ? surfaceState + surfaceMaterial
  : /* wgsl */ `${surfaceState}
  var fshNormal = n;
  var netBase = n;
  var netGate = 0.0;
  ${NET_INPUT_ARRAY}
  if (fleshMode > 0.5 && fshOn) {${FLESH_NET_FEATURES}
    fshNormal = nfNc;
    if (fleshMode > 2.5 && !${mode(50)} && !${mode(55)}) {
      netGate = nfGate;
      netBase = nfNb;${NET_MATERIAL_INPUTS}
    } else {
${surfaceMaterial}    }
  }
`;

// Static comparisons also use these inputs when only the neural shader is enabled.
export const FLESH_POST_HIT = (LIVE_FLESH ? '' : FLESH_NET_FEATURES) + FLESH_SHADER_SURFACE;

export const FLESH_SHADER_COMPOSE = !FLESH_SHADER ? '' : /* wgsl */ `
  // THE PLAIN FLESH SHADER's wet coat (flesh-shader.wgsl.ts), on the liquid's own normal (nfNc): a soft highlight and
  // a pinpoint from the dominant light, and the surround reflected more at a grazing angle. Its own term, so it does
  // not ride the skin's wetness.${!FLESH_SHADER_CORPSE ? '' : `
  // THE CORPSE SKIN is matte: most of the skin's highlight, rim and scatter go, its diffuse stays.
  if (fshSkin > 0.0) {
    fleshLit = mix(fleshLit, albedo * (amb + flashDirect + diff * wShadow * lvl * keyI * keyC + listDiff) * ao, fshSkin * ${f(T.corpseMatte)});
  }`}
  if (fshCoat > 0.0) {
    // Under blood the skin's own highlight, rim and scatter are covered: what is left of the sum above is its diffuse.
    fleshLit = mix(fleshLit, albedo * (amb + flashDirect + diff * wShadow * lvl * keyI * keyC + listDiff) * ao, fshBld) * fshOcc;
    let fshCh = max(dot(${coatNormal}, normalize(L + V)), 0.0);
    let fshSpec = pow(fshCh, 64.0) * ${f(T.coatSoft)} + pow(fshCh, 1200.0) * ${f(T.coatSharp)};
    let fshFr = 0.04 + 0.96 * pow(1.0 - max(dot(${coatNormal}, V), 0.0), 5.0);
    fleshLit = fleshLit + fshCoat * fshOcc * (keyC * (fshSpec * keyI * wShadow * lvl) + amb * (fshFr * ao * ${f(T.coatAmbient)}));
  }`;
