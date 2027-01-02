// src/lab/sdf-zombie/webgpu/march/body/blocks/light/compose.wgsl.ts
//
// Task-3 split of the march body (2026-09-19): metal tint, muzzle flash, lit compose, face flat-lit, highlight shoulder.
// MOVE-ONLY: spliced back into its parent string by interpolation, so the
// joined WGSL is byte-identical. See docs/dev-notes/2026-09-18-march-split/.

import { CROWN_MODE, CROWN_STAIN } from '../../../crown-flag';
import { SAW_WALLS } from '../../../saw-walls';
import { FLESH_NET, FLESH_SHADER, LIVE_FLESH } from '../../../flesh-net-flag';
import { BEAM_WHITE_CLIP, BEAM_WHITE_LUM } from '../../../../light-shade';
import { SKIN_POST, SKIN_PRE } from './skin-detail-proto';
import { SPLIT_GLISTEN_BLOCK } from './split-glisten.wgsl';
import { FLESH_NET_COMPOSE } from './flesh-net.wgsl';
import { FLESH_SHADER_COMPOSE } from './flesh-shader.wgsl';
import { ROW_PRIM_A, ROW_PRIM_CLIP, ROW_PRIM_QUAT, ROW_PRIM_SCALE, ROW_PRIM_SHELL, ROW_PRIM_STRAND } from '../../../layout';

/** A WGSL f32 literal (always a decimal point). */
const f = (x: number): string => (Number.isInteger(x) ? x.toFixed(1) : String(x));

/** Over what view distance (m) a crown's highlights turn from white wet glints to blood. */
const CROWN_FAR = [0.8, 1.8] as const;

// The torch can bleach the skin between flaps even after the albedo stain.
// Filter the full light sum under a crown, before highlight compression.
// Only the hit part takes blood (z). A neighbouring surface can fall in the
// short contact shadow (x). Saw walls and the other flesh materials keep their lighting.
const crownContact = CROWN_MODE === 'off' || (!LIVE_FLESH && (FLESH_NET || FLESH_SHADER)) ? '' : `
  let crownDist = ${SAW_WALLS ? 'crwAtC' : 'crwAt'}.xz;
  if (${LIVE_FLESH ? 'fleshMode < 0.5 && ' : ''}!crwHit && crownDist.x < ${f(CROWN_STAIN)}) {
    let contact = 1.0 - smoothstep(0.004, 0.023, crownDist.x);
    let soaked = 1.0 - smoothstep(0.006, ${f(CROWN_STAIN)}, crownDist.y);
    let throughBlood = mix(vec3<f32>(1.0), vec3<f32>(0.85, 0.10, 0.08), soaked);
    fleshLit = fleshLit * throughBlood * (1.0 - 0.65 * contact);
  } else if (${LIVE_FLESH ? 'fleshMode < 0.5 && ' : ''}crwHit && crownDist.x < ${f(CROWN_STAIN)}) {
    // From a step back the march stops short of the flaps, and the soaked skin between them counts as flap too
    // (?crowndebug). Its wet highlights then cover the ring and bleach it, so they redden with distance.
    fleshLit = fleshLit * mix(vec3<f32>(1.0), vec3<f32>(0.82, 0.19, 0.17), smoothstep(${f(CROWN_FAR[0])}, ${f(CROWN_FAR[1])}, t));
  }`;

export const COMPOSE_BLOCK = /* wgsl */ `  // HIGHLIGHT SHOULDER (spotCfg2.y). A body standing in the beam used to run
  // past 1.0 on every channel and hard-clip, which does not just look blown —
  // it DELETES the wounds: crater, lip, char and clean skin all clamp to the
  // same white, so a shot enemy reads identical to an unshot one exactly when
  // you are close enough to aim. The shoulder compresses [knee, inf) into
  // [knee, 1) monotonically, so those differences survive as differences.
  //
  // Gated on the beam existing at all, so the lab and every stock preset keep
  // their old arithmetic bit-for-bit. The shared light list (lightListCfg.x)
  // counts as a beam: list-lit bodies get the shoulder too.
  //
  // METAL (hard-surface task 2), at metal 1:
  //  - the whole diffuse FAMILY (ambient bounce + key diffuse) scales to a
  //    0.45 floor — bounce IS diffuse, and leaving it full would keep the
  //    plate reading as paint. NOT zero: with no environment map the lab
  //    has one key, and a true-zero diffuse goes black wherever the
  //    highlight is not. Rendered curve, 2026-09-03 (12-frame turntable,
  //    front and plate-bearing yaws): 0.25 went BLACK at the front yaw;
  //    0.35 kept the slab forms but the front still read near-black; 0.45
  //    keeps the greave's specular gradient AND a readable front face. 0.45
  //    ships; the owner can pull it darker now that the word exists.
  //  - the specular AND the fresnel rim are tinted by the prim's own
  //    albedo instead of shining the light's colour — the single change
  //    that makes steel differ from white plastic under the same light.
  //    The tint is the albedo's HUE with its luminance renormalised to
  //    steel's F0: multiplying by the RAW albedo (this line's first
  //    version) rendered the minotaur's plates BLACK — 0.17 linear
  //    luminance times the highlight is no highlight (frame-00 A/B,
  //    2026-09-03). Polished steel reflects ~56% at normal incidence
  //    however dark its paint reads (iron F0 = 0.56, standard metals
  //    table), so the scale renormalises luminance, and the min() caps the
  //    blow-up on near-black paint (dark chrome should stay dark).
  //  - wet, scatter and the wound terms are untouched: scope discipline,
  //    and the floor above keeps the plate readable without them.
  // At metal 0 both factors are exactly 1.0 — bit-identical to the old sum
  // (multiplication by 1.0 is exact), so every non-metal character shades
  // byte-for-byte as before.
  // (Task 3's merge removed a STALE duplicate of this block left by task 2's
  // tuning pass — it claimed the 0.25 floor this curve superseded.)
  //
  // THE mix() IS LEAD, NOT TRIM (regression fixed 2026-09-04). The sentence
  // above was the INTENT; for one merge the tint below did not implement it.
  // It shipped as the bare min(), and primAlbedo is vec3(0) on every
  // UNPAINTED pixel — flesh never enters the 'PC.w > 0.0' branch that fills
  // it. So metalTintLum sat on its 1e-3 floor, the tint evaluated to vec3(0),
  // and it multiplied the ENTIRE specular + fresnel line to nothing: every
  // zombie lost its highlight and its rim at once, in the lab and in the
  // game. The diagnostic tell is that the specular slider went dead — surfCfg.x
  // lives inside those parentheses, so nothing it does survives a zero
  // common factor.
  //
  // Gate it the same way the diffuse floor beside it is gated. A PAINTED
  // non-metal wants the untinted white highlight too (polished plastic, not
  // coloured chrome), which 'metal' - not 'painted' - is exactly the flag for.
  let metalTintLum = max(dot(primAlbedo, vec3<f32>(0.2126, 0.7152, 0.0722)), 1e-3);
  let metalTint = mix(vec3<f32>(1.0), min(primAlbedo * (0.56 / metalTintLum), vec3<f32>(1.5)), metal);
  // DIRECT MUZZLE FLASH (owner, 2026-09-09: "the soldier's flash should light
  // them up briefly"). The nearest burning muzzle — this body's own or a
  // neighbour's, the game picks the strongest by I/d² — as a warm point
  // light with a 0.2 m floor on the distance so a muzzle against the flesh
  // does not blow it out. bodyFlash.w = 0 skips it: bit-identical.
  var flashDirect = vec3<f32>(0.0, 0.0, 0.0);
  if (gInstFlash.w > 0.0) {
    let fv = gInstFlash.xyz - p;
    let fd2 = max(dot(fv, fv), 0.04);
    let fl = fv * inverseSqrt(fd2);
    flashDirect = vec3<f32>(1.0, 0.72, 0.45) * (gInstFlash.w * max(dot(n, fl), 0.0) / fd2);
  }
  var fleshLit = albedo * (amb + flashDirect + diff * wShadow * lvl * keyI * keyC) * ao * mix(1.0, 0.45, metal)
               // * woundGlint: MEAT DETAIL (soldierWound block) — the wet highlight broken into glints,
               // soldier and torn (flail) wounds only; applied at the consumer so the hoisted wet statement stays pinned.
               + metalTint * keyC * (shine * wShadow * lvl * mix(surfCfg.x, 1.5, gloss) + fres * mix(1.0, 2.5, gloss)) * wet * mix(1.0, woundGlint, max(soldierWound, tornWound))
               + scatter;
  // CLOTH SHEEN: fabric's grazing-angle sheen (fibres catching light edge-on), in the cloth's own colour lifted
  // toward grey, lit like the diffuse. Instead of skin's wet rim, which the matte wet above has mostly removed.
  if (cloth > 0.0) {
    let sheen = pow(1.0 - max(dot(n, V), 0.0), 3.0) * 0.4;
    fleshLit = fleshLit + cloth * (1.0 - clothInside) * sheen * (albedo * 0.7 + vec3<f32>(0.035)) * (amb + diff * wShadow * lvl * keyI * keyC) * ao;
  }
  // SHARED LIGHT LIST: the other 3 lights and every light's back rim (spec §5). Through AO, not
  // the wound/level shadow (those belong to the dominant). Zero when the list is off.
  fleshLit = fleshLit + (listDiff * albedo + listSpec) * ao + listRim;${SPLIT_GLISTEN_BLOCK}${FLESH_NET_COMPOSE}${FLESH_SHADER_COMPOSE}
  // LIGHTNING SIDE RIM (owner, 2026-09-26: "a strong rim light on one side, like a coldish powerful
  // light from the side"). spotCfg2.w is the rim's strength, set by the game only while a window
  // light is live (lightDir then points at the window): a hard grazing edge on the side facing the
  // flash, in the key colour. 0 (everything else, the lab) adds nothing.
  // Harder and colder than the key (owner, 2026-09-26), plus a soft cold fill on the side facing
  // the camera, through the albedo, so the wounds on a zombie's front still read in the flash.
  if (spotCfg2.w > 0.0) {
    let sideLit = max(dot(n, normalize(lightDir)), 0.0);
    let edge = pow(1.0 - max(dot(n, V), 0.0), 4.0);
    let rimC = mix(keyC, vec3<f32>(0.55, 0.75, 1.3), 0.6);
    fleshLit = fleshLit + rimC * (spotCfg2.w * edge * sideLit)
                        + albedo * vec3<f32>(0.7, 0.82, 1.0) * (spotCfg2.w * 0.025 * max(dot(n, V), 0.0));
  }
  // FLAT-LIT decal: where the baked face covers the surface, relight it with
  // a fixed favourable diffuse and no AO/spec/fresnel — the image carries its
  // own shading, and real shading on top drew hard shadow lines from the
  // fringe and killed the mouth on the down-sloping jaw. 0.85 keeps a whisper
  // of real light so the head still turns.
  //
  // The DIFFUSE CONSTANT was 0.52 and is 0.30 (2026-09-04). At 0.52 the decal
  // rendered effectively UNLIT: measured on the soldier, face #cc9f69 --
  // almost exactly his raw atlas skin -- against a correctly-lit body at
  // #954821, a 1.83x mismatch that read as a pale card stuck on the head.
  // 0.30 brings it to 1.22x, about right for a face catching light. The 0.85
  // MIX is deliberately untouched: that is what keeps the fringe shadow off
  // the mouth, which is the failure this comment records. Swept for
  // regressions -- the zombie sits at 1.18x face/torso, contrast sd 41.4.
  fleshLit = mix(fleshLit,
                 albedo * (amb + 0.30 * lightCfg.x * keyColor),
                 faceFlat * 0.85);${crownContact}
  // SHROUD (cultist hood, 2026-10-27; PrimDef.shroud). The owner wanted "a loose hood that shrouds the face in
  // darkness". The main light is the player's torch, from the camera, so the hood can never shadow the face it holds;
  // this is that shadow, authored. A prim of a hooded body carries the hood's index in its strand lanes (pack.ts,
  // x = -(index + 1), y = strength; a real strand count is never negative). Depth is measured behind the hood's
  // opening plane: the brim itself stays lit and the face 6-10 cm back is fully dark. Points outside the hood's ellipsoid
  // (the chest, the capelet) are untouched; on the hood itself only the lining darkens. Glow is added after
  // fleshLit, so the eyes still burn in the dark. One texel per hit pixel; five more only on a hooded body.
  if (hitBest >= 0) {
    let SR = textureLoad(data, vec2<i32>(hitBest, ${ROW_PRIM_STRAND} + gBand), 0);
    if (SR.x < -0.5) {
      let h = i32(-SR.x) - 1;
      let HA = textureLoad(data, vec2<i32>(h, ${ROW_PRIM_A} + gBand), 0);
      let HS = textureLoad(data, vec2<i32>(h, ${ROW_PRIM_SCALE} + gBand), 0);
      let HQ = textureLoad(data, vec2<i32>(h, ${ROW_PRIM_QUAT} + gBand), 0);
      let HSh = textureLoad(data, vec2<i32>(h, ${ROW_PRIM_SHELL} + gBand), 0);
      let HC = textureLoad(data, vec2<i32>(h, ${ROW_PRIM_CLIP} + gBand), 0);
      var hv = p - HA.xyz;
      if (abs(1.0 - HQ.w) > 1e-6) { let hu = -HQ.xyz; let ht = 2.0 * cross(hu, hv); hv = hv + ht * HQ.w + cross(hu, ht); }
      let he = length(hv / (HA.w * HS.xyz));
      // The lining is dark wherever it faces inward, right up to the hem: any ramp in from the edge read as the
      // WALL of the hood (a lit band 3 cm wide, "a thick egg", owner 2026-10-27), and at a 3/4 view the far side's
      // lining showed as a pale crescent. The hem's rolled bead stays lit, so the edge reads as one thin sheet.
      // What the hood holds darkens over 6 cm behind the opening.
      let depth = HSh.z - dot(p, HC.xyz);
      let shroud = SR.y * select(smoothstep(-0.04, 0.04, depth) * (1.0 - smoothstep(0.92, 1.0, he)),
                                 clothInside, hitBest == h);
      fleshLit = fleshLit * (1.0 - shroud);
    }
  }${SKIN_PRE}
  if ((spotCfg.x > 0.0 || lightListCfg.x > 0.0) && spotCfg2.y > 0.0) {
    let knee = clamp(1.0 - spotCfg2.y, 0.05, 0.99);
    let shoulder = vec3<f32>(softShoulder(fleshLit.x, knee),
                             softShoulder(fleshLit.y, knee),
                             softShoulder(fleshLit.z, knee));
    // BEAM SHOULDER (owner 2026-09-27: "direct flashlight beam at close/mediumish ranges causes
    // enemies to blow out"; then "it must feel like a flashlight vs the ambient, but not
    // completely blown out"). The exponential shoulder above works PER CHANNEL: as a pink body
    // brightens, green and blue climb the shoulder after red has flattened, so the three
    // converge and the pink drains to white long before anything clips (a torch-lit body at
    // 4 m read 0.10 chroma, (max - min) / max, against ~0.33 at midtones under the same white
    // light). Where the flashlight lights the body the tail is instead HUE-PRESERVING: a
    // Reinhard on LUMINANCE from the same knee (monotonic, C1 there, 0.95 only at 8x its
    // headroom instead of the exponential's 2x), with rgb scaled by lumOut / lumIn, so the skin
    // keeps its colour and goes bright PINK, not white. A saturated channel can then pass 1 (a
    // pink body's red is ~1.3x its luminance), so a last per-channel softShoulder from 0.9
    // rounds that one channel off (a touch of desaturation in the very top only; a white
    // specular glint, all channels equal, still goes near-white: the hot-light sparkle).
    // listBeam is bodyLights' sum of beamShoulder x delivered luminance (the flashlight's
    // beamShoulder 2: full from 0.5); 0 (no flashlight pick, every other light, the list off)
    // is the exponential shoulder exactly.
    // Measured (dev note 2026-09-27-shared-light-list, "Flashlight judged at the chest").
    if (listBeam > 0.0) {
      let head = 1.0 - knee;
      let lumIn = dot(fleshLit, vec3<f32>(0.2126, 0.7152, 0.0722));
      let tl = max(lumIn - knee, 0.0) / head;
      let lumOut = select(lumIn, knee + head * tl / (1.0 + tl), lumIn > knee);
      let hued = fleshLit * (lumOut / max(lumIn, 1e-4));
      let beamTail = vec3<f32>(softShoulder(hued.x, 0.9), softShoulder(hued.y, 0.9), softShoulder(hued.z, 0.9));
      // WHITE CLIP (owner, after the retune: "a little white clipping is okay"): where the TORCH'S
      // OWN share of the luminance (lumIn x listTorchShare) is hot, blend back toward the whitening
      // per-channel shoulder (light-shade.ts). A tube adding to the torch does not whiten (option 3).
      let whiten = ${f(BEAM_WHITE_CLIP)} * smoothstep(${f(BEAM_WHITE_LUM[0])}, ${f(BEAM_WHITE_LUM[1])}, lumIn * listTorchShare);
      fleshLit = mix(shoulder, mix(beamTail, shoulder, whiten), clamp(listBeam, 0.0, 1.0));
    } else {
      fleshLit = shoulder;
    }
  }${SKIN_POST}`;
