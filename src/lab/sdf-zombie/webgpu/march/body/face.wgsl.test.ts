// src/lab/sdf-zombie/webgpu/march/body/face.wgsl.test.ts
//
// Moved verbatim from march.wgsl.test.ts (march split task 3, 2026-09-19):
// the assertions that pin `face`. Nothing here compiles a shader; these guard
// what CAN be checked from text. See march/helpers.test.ts for the parse
// contract and docs/dev-notes/2026-09-18-march-split/ for the split.

import { describe, it, expect } from 'vitest';
import { MARCH_BODY, FACE_MELT_SAG, FACE_MELT_STRETCH, FACE_MELT_FADE_LO, FACE_EYE_UV, INSTANCE_STATE, FOLD_GROUP } from '../../march.wgsl';
import { MARCH_SURFACE } from '../../deferred-sdf';
import { CHUNK_FACE_SHADE_WGSL } from '../../baked-chunks';
import { REC_HEAD_AXES, REC_VEC4S } from '../../crowd-records';
import { FACE_LAYER_WGSL } from './face.wgsl';

describe('ported features reach the entry point', () => {

  it('projects the face, with relief and an emissive glow', () => {
    expect(MARCH_BODY).toContain('faceTex');
    expect(MARCH_BODY).toContain('texel');    // relief taps + the albedo tap
    expect(MARCH_BODY).toContain('flicker');  // the eye glow's guttering
    expect(MARCH_BODY).toContain('faceGlowColor');
  });

  it('uses atan2 for the spherical projection, not GLSL two-arg atan', () => {
    // WGSL keeps one-argument atan(), so the mis-port compiles fine and simply
    // returns the wrong longitude — a silent failure, hence the assertion.
    expect(MARCH_BODY).toContain('atan2(');
    expect(/[^2]\batan\s*\([^)]*,/.test(MARCH_BODY)).toBe(false);
  });

  it('does not carry the GLSL depth remap', () => {
    // WebGPU clip z is already [0,1] where OpenGL's is [-1,1]. The GLSL wrote
    // (clip.z / clip.w) * 0.5 + 0.5; carrying that over composites everything
    // at the wrong depth. Guard the clip.w DIVISION specifically, not the bare
    // `0.5 + 0.5` substring: the gore mask legitimately remaps fbm's [-1,1]
    // onto [0,1] with `* 0.5 + 0.5`, and so may any future mask.
    expect(MARCH_BODY).not.toMatch(/clip\.w/);
  });
});

describe('melt face drip (zombie melt task 8)', () => {
  // Same failure this whole plan guards against: a uniform that is declared
  // and never READ. Task 6 pinned the flesh branch; this pins the FACE block
  // — a whole-file check would pass with meltCfg read only in the torso.
  const FACE = MARCH_BODY.slice(
    MARCH_BODY.indexOf('if (faceCfg.x > 0.5) {'),
    MARCH_BODY.indexOf('// PER-PRIMITIVE COLOUR'),
  );
  it('found the face block inside MARCH_BODY', () => {
    expect(FACE.length).toBeGreaterThan(500);
  });
  it('READS meltCfg in the face block — the face drips off the skull', () => {
    expect(FACE).toContain('let meltSag = gInstMelt.x;');
    // Sag + paired stretch on the V coordinate: the offset alone slides a
    // rigid face like a sticker; the stretch is the elongation.
    expect(FACE).toContain(
      `uv.y = uv0.y + meltSag * ${FACE_MELT_SAG} - (uv0.y - faceProj.w) * meltSag * ${FACE_MELT_STRETCH};`);
  });
  it('widens the facing fade as the head flattens', () => {
    expect(FACE).toContain(
      `var facing = smoothstep(mix(0.28, ${FACE_MELT_FADE_LO}, gInstMelt.x), 0.66, dot(n, hfr));`);
  });
});

describe('per-eye glow mask (melee head damage v2, spec §15)', () => {
  // A popped eye's painted glow must switch off; the other eye keeps glowing.
  const FACE = MARCH_BODY.slice(
    MARCH_BODY.indexOf('if (faceCfg.x > 0.5) {'),
    MARCH_BODY.indexOf('// PER-PRIMITIVE COLOUR'),
  );
  it('the eye centres are the painted eyes\' uv centroids (v up, the texture flipY)', () => {
    expect([...FACE_EYE_UV]).toEqual([0.276, 0.616, 0.703, 0.664]);
  });
  it('masks faceGlow per eye with a smoothstep disc, AFTER both glow branches', () => {
    expect(FACE).toContain('faceGlow = faceGlow * faceEyeGlow;');
    expect(FACE).toMatch(/1\.0 - \(1\.0 - gInstEyeMask\.x\) \* eyeDiscL - \(1\.0 - gInstEyeMask\.y\) \* eyeDiscR, 0\.0\)/);
    expect(FACE).toContain('smoothstep(');
    expect(FACE.indexOf('faceGlow = faceGlow * faceEyeGlow;'))
      .toBeGreaterThan(FACE.indexOf('if (faceGlowRedOnly > 0.5) {'));
  });
  it('rides the per-instance record (REC_GORE.yzw), defaulting to both eyes on', () => {
    expect(INSTANCE_STATE).toMatch(/gInstEyeMask = vec4<f32>\(1\.0 - gore\.y, 1\.0 - gore\.z, gore\.w, 0\.0\);/);
    expect(FOLD_GROUP).toContain('var<private> gInstEyeMask: vec4<f32> = vec4<f32>(1.0, 1.0, 0.07, 0.0);');
  });
  it('the deferred surface march honours the mask too', () => {
    expect(MARCH_SURFACE).toContain('faceGlow = faceGlow * faceEyeGlow;');
  });
});

describe("the face sheet's own coverage, for the body grain (body-grain.ts)", () => {
  const FACE = MARCH_BODY.slice(
    MARCH_BODY.indexOf('if (faceCfg.x > 0.5) {'),
    MARCH_BODY.indexOf('// PER-PRIMITIVE COLOUR'),
  );
  it('declares faceSheetCover before the face branch, so it is 0 wherever no sheet is drawn', () => {
    const decl = MARCH_BODY.indexOf('var faceSheetCover = 0.0;');
    expect(decl).toBeGreaterThan(-1);
    expect(decl).toBeLessThan(MARCH_BODY.indexOf('if (faceCfg.x > 0.5) {'));
  });
  it('sets it to facing x alpha only where the sheet is actually sampled', () => {
    const set = FACE.indexOf('faceSheetCover = facing * tex.a;');
    expect(set).toBeGreaterThan(-1);
    expect(set).toBeGreaterThan(FACE.indexOf('let tex = texel(faceTex, base);'));
  });
});

describe("the face projection's head size rides the hit body's record (2026-11-30)", () => {
  // The crowd draws every body of a type with ONE copy of the per-view uniforms, copied from a single source body.
  // headCentre and headQuat already rode the record; headAxes did not, so every member projected its face with the
  // SOURCE body's head size: one zombie melting (head flattened to a third, doubled in width) spread the faces of the
  // others in its room into wide, flat bands.
  const FACE = MARCH_BODY.slice(
    MARCH_BODY.indexOf('if (faceCfg.x > 0.5) {'),
    MARCH_BODY.indexOf('// PER-PRIMITIVE COLOUR'),
  );
  it('the face layer normalises by faceAxes, the frame its caller hands it, never the shared headAxes uniform', () => {
    expect(FACE_LAYER_WGSL).toContain('let hs = hrot / max(faceAxes, vec3<f32>(1e-4, 1e-4, 1e-4));');
    expect(FACE_LAYER_WGSL).not.toMatch(/\bheadAxes\b/);
    expect(FACE).not.toMatch(/\bheadAxes\b/);
  });
  it('the march hands it the HIT slot\'s own record (REC_HEAD_AXES), read once after the hit', () => {
    expect(MARCH_BODY).toContain(`let faceAxes = (*inst)[gSlot * ${REC_VEC4S} + ${REC_HEAD_AXES}].xyz;`);
    // After the hit slot is reloaded, so gSlot is the hit body's slot; before the face layer reads it.
    const read = MARCH_BODY.indexOf('let faceAxes = ');
    expect(read).toBeGreaterThan(MARCH_BODY.indexOf('loadInstance(inst, gHitSlot);'));
    expect(read).toBeLessThan(MARCH_BODY.indexOf('if (faceCfg.x > 0.5) {'));
    // Not in the walk: loadInstance runs inside the field fold, and the axes are read only by the face layer.
    expect(INSTANCE_STATE).not.toContain(`${REC_HEAD_AXES}]`);
  });
  it('the deferred surface march does the same', () => {
    expect(MARCH_SURFACE).toContain(`let faceAxes = (*inst)[gSlot * ${REC_VEC4S} + ${REC_HEAD_AXES}].xyz;`);
  });
  it('a settled head mesh (baked chunk) hands its own headAxes argument', () => {
    expect(CHUNK_FACE_SHADE_WGSL).toContain('let faceAxes = headAxes;');
  });
});
