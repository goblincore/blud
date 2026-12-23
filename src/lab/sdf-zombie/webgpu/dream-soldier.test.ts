// src/lab/sdf-zombie/webgpu/dream-soldier.test.ts
//
// Check Soldier studio staging, articulated capture and saved look isolation.

import { BufferGeometry, Group, Mesh, MeshStandardMaterial } from 'three/webgpu';
import { expect, it } from 'vitest';
import { createSkeletonSources } from './skeleton-spike/contract';
import { extractSegmentMesh } from './skeleton-spike/mesh';
import { SCULPT_FINE_CELL } from './skeleton-spike/sculpt-variant';
import { sdBody } from '../body-field/distance';
import { FACE_SIZE, type FaceDetail } from './dream-face';
import { buildBody } from '../build-body';
import { compileBlob, compileFace } from '../blob-compile';
import { parseBlob } from '../blob-parse';
import soldierSrc from '../characters/soldier.blob?raw';
import { jointNamesForBody } from '../gait/joints';
import { bindRig } from '../rig-bind';
import { len, sub } from '../vec';
import { crowdIds } from './dream-crowd';
import { extractLooks } from './dream-looks';
import { earGeometry } from './dream-soldier-head';
import { PORTRAIT_FLOATS, SOLDIER_SKIN, EYE_CENTERS, EYE_RECT, EXPRESSION, MOUTH, FRAME_FLOATS, WOUND_RANGES, packMotion, poseDreamLimbs, snapshotActor } from './dream-motion';
import { soldierHeadStyle, soldierEquipment, soldierExpression, soldierMouth, soldierBodyMouth, isSoldierLook, showSoldierCollar, soldierCapturePose, soldierStudio, soldierStudioBody, soldierStudioFace, tintSoldierSkin } from './dream-soldier';

it('mirrors the textured ears and keeps the pointed tips outside the rounded silhouette', () => {
  const left = earGeometry(-1,true), right = earGeometry(1,true), round = earGeometry(1,false);
  const a = left.getAttribute('position'), b = right.getAttribute('position');
  expect(left.getAttribute('uv').array).toEqual(right.getAttribute('uv').array);
  for (let i=0; i<a.count; i++) {
    expect(a.getX(i)).toBeCloseTo(-b.getX(i));
    expect(a.getY(i)).toBe(b.getY(i));
    expect(a.getZ(i)).toBe(b.getZ(i));
  }
  right.computeBoundingBox();
  round.computeBoundingBox();
  expect(right.boundingBox!.max.x-round.boundingBox!.max.x).toBeGreaterThan(.02);
  expect(right.boundingBox!.max.y-round.boundingBox!.max.y).toBeGreaterThan(.02);
});

it('gives only the two undead looks pointed ears and keeps flat tops by default', () => {
  for (const look of ['soldier-four', 'soldier-decayed']) {
    expect(soldierHeadStyle(look, new URLSearchParams())).toEqual({ undead: true, pointed: true, spikes: false });
    expect(soldierHeadStyle(look, new URLSearchParams('dreamEars=round&dreamHair=spikes')))
      .toEqual({ undead: true, pointed: false, spikes: true });
  }
  for (const look of ['soldier-grim', 'soldier-deadpan', null]) {
    expect(soldierHeadStyle(look, new URLSearchParams('dreamEars=elf&dreamHair=spikes')))
      .toEqual({ undead: false, pointed: false, spikes: false });
  }
});

it('reserves corroded plates for the two undead looks and respects stock equipment', () => {
  for (const look of ['soldier-four','soldier-decayed']) {
    expect(soldierEquipment(look)).toEqual({ kit: '/assets/lab/soldier-undead.glb', prop: '/assets/lab/soldier-maw.glb' });
    expect(soldierEquipment(look, 'stock')).toBeUndefined();
  }
  for (const look of [null,'soldier-grim','soldier-deadpan']) {
    expect(soldierEquipment(look)?.kit).toBe('/assets/lab/soldier-salvage.glb');
  }
});

it('selects only the dedicated room-one studio or its replay', () => {
  const url = 'dream=1&room=1&dreamSolo=1&dreamSoldier=1';
  const check = (suffix: string) => soldierStudio(new URLSearchParams(url + suffix));
  expect(check('&dreamManual=1')).toBe(true);
  expect(check('&dreamLook=soldier-1-0')).toBe(true);
  expect(check('')).toBe(false);
  for (const flag of ['dreamPair', 'dreamCrowd', 'dreamRoom', 'dreamRelightData', 'dreamStudio']) {
    expect(check('&dreamManual=1&' + flag + '=1')).toBe(false);
  }
  expect(soldierStudio(new URLSearchParams('dream=1&room=1&dreamSolo=1&dreamManual=1'))).toBe(false);
});

it('shortens the studio jaw and nose while keeping the authored cranium', () => {
  const original = compileFace(parseBlob(soldierSrc));
  const face = soldierStudioFace(soldierSrc);
  expect(face.noseLength).toBeGreaterThan(0);
  expect(face.noseLength).toBeLessThan(original.noseLength);
  expect(face.noseWidth).toBeLessThan(original.noseWidth);
  expect(face.jawDrop).toBeLessThan(original.jawDrop);
  expect(face.browHeavy).toBe(0);
  expect({ ...face, browHeavy: original.browHeavy, jawDrop: original.jawDrop, noseLength: original.noseLength, noseWidth: original.noseWidth }).toEqual(original);
});

it('opens both arms without stretching the soldier rig and tags each long bone', () => {
  const body = buildBody(compileBlob(parseBlob(soldierSrc)));
  const names = jointNamesForBody(body);
  const points = bindRig(body).rig.points.map(p => p.pos);
  const pose = soldierCapturePose({ names, points });
  const joint = (name: string) => names.findIndex(n => n === name);
  for (const side of ['L', 'R']) {
    const hand = joint('hand' + side);
    expect(Math.abs(pose[hand]![0])).toBeGreaterThan(Math.abs(points[hand]![0]) + .15);
    for (const chain of [['shoulder', 'elbow', 'hand', 'handTip'], ['hip', 'knee', 'foot', 'toe']]) {
      for (let i = 1; i < chain.length; i++) {
        const a = joint(chain[i - 1]! + side), b = joint(chain[i]! + side);
        expect(len(sub(pose[a]!, pose[b]!))).toBeCloseTo(len(sub(points[a]!, points[b]!)), 6);
      }
    }
  }
  const actor = { ...snapshotActor(0, body.clusters, 0, null), soldier: true };
  poseDreamLimbs(actor, body.bones, { names, points: pose }, 0);
  const arm = actor.regions.find(r => r.bone === 'forearm.l')!;
  expect(2 * len(arm.halfAxis!)).toBeCloseTo(len(sub(pose[joint('handTipL')]!, pose[joint('elbowL')]!)), 6);
  const frame = new Float32Array(FRAME_FLOATS);
  packMotion(frame, [actor], [actor]);
  actor.regions.forEach((part, i) => {
    expect(frame[36 + i*16 + 15]).toBe(part.limb === 'head' ? 3 : 2);
  });
  expect(actor.regions.find(r => r.limb === 'torso')!.halfAxis).toBeDefined();
  expect(actor.regions.map(r => r.bone).filter(Boolean).sort()).toEqual([
    'forearm.l', 'forearm.r', 'shin.l', 'shin.r', 'thigh.l', 'thigh.r', 'upperarm.l', 'upperarm.r',
  ]);
});

it('bakes cool discoloration only into exposed head and arm samples', () => {
  const tags = [0x11, 0x21, 0x31, 0x41, 0x12, 0, 0x11];
  const input = new Uint8Array(8 * tags.length);
  const rgba = new Uint8Array(4 * tags.length);
  tags.forEach((tag, i) => {
    input[8 * i + 3] = tag;
    const pixel = i === 6 ? [12, 8, 5, 255] : i === 3 ? [88, 91, 42, 255] : [200, 160, 130, 255];
    rgba.set(pixel, 4 * i);
    input.set(pixel.slice(0, 3), 8 * i);
  });
  const before = rgba.slice();
  tintSoldierSkin(input.buffer, rgba.buffer, 640, [
    { limb: 'head' }, { limb: 'armL' }, { limb: 'legR' }, { limb: 'torso' },
  ], 0);
  expect(rgba[0]).toBeLessThan(200);
  expect(rgba[6]).toBeGreaterThan(130);
  expect(rgba.slice(8)).toEqual(before.slice(8));
});

it('saves soldier samples and skips them when filling a zombie crowd', () => {
  const input = new Uint32Array(2048);
  for (let i = 0; i < input.length; i += 2) input[i] = 0x11000000;
  const [look] = extractLooks({ actors: [{ id: 0, soldier: true, regions: [] }], vp: [], pose: '',
    roomOnly: false, input: input.buffer, result: new ArrayBuffer(4096) }, 123);
  expect(isSoldierLook(look!.id)).toBe(true);
  expect(look!.actor.soldier).toBe(true);
  expect(crowdIds([{ id: look!.id, kept: 1 }, { id: '456-0', kept: 1 }], ['hollow'], 2)).toEqual(['456-0', 'hollow']);
});

it('lifts the skull without lifting the weapon or shoulder sockets', () => {
  function pose(src: string, face = compileFace(parseBlob(src))) {
    const body = buildBody(compileBlob(parseBlob(src), face));
    expect(body.errors).toEqual([]);
    const names = jointNamesForBody(body);
    const points = bindRig(body).rig.points;
    return (joint: string) => points[names.findIndex(n => n === joint)]!.pos;
  }
  const base = pose(soldierSrc), studio = pose(soldierStudioBody(soldierSrc), soldierStudioFace(soldierSrc));
  for (const joint of ['neck', 'head']) expect(studio(joint)[1]-base(joint)[1]).toBeCloseTo(.04, 6);
  for (const joint of ['shoulderL','shoulderR','handL','handR']) expect(studio(joint)).toEqual(base(joint));
});

it.each([undefined, SCULPT_FINE_CELL])('keeps the studio skull under the skin at cell size %s', cell => {
  const body = buildBody(compileBlob(parseBlob(soldierStudioBody(soldierSrc)), soldierStudioFace(soldierSrc)));
  const skull = createSkeletonSources(body, bindRig(body), { character: 'soldier' }).find(s => s.segment === 'head')!;
  const mesh = extractSegmentMesh(skull, cell, undefined, 2);
  const pos = mesh.geometry.getAttribute('position');
  expect(pos.count).toBeGreaterThan(0);
  let worst = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const p = skull.toWorld([pos.getX(i), pos.getY(i), pos.getZ(i)]);
    worst = Math.max(worst, sdBody(p, body));
  }
  mesh.geometry.dispose();
  expect(worst, 'studio skull clearance').toBeLessThanOrEqual(-.004);
});

it('preserves both authored hair shapes above the longer neck and retains the studio chin', () => {
  const doc = soldierStudioBody(soldierSrc);
  const normal = buildBody(compileBlob(parseBlob(soldierSrc), compileFace(parseBlob(soldierSrc))));
  const studio = buildBody(compileBlob(parseBlob(doc), soldierStudioFace(soldierSrc)));
  const skull = studio.prims.filter(p => p.bone === 'skull');
  // Two ears, chin and two tapered brows in place of the single shelf.
  expect(skull.length).toBe(normal.prims.filter(p => p.bone === 'skull').length + 4);
  expect(compileFace(parseBlob(doc)).browHeavy).toBe(0);
  const brows = skull.filter(p => p.radius === .013 && p.radiusB === .009);
  expect(brows).toHaveLength(2);
  for (const p of brows) {
    expect(Math.abs(p.b[0])).toBeGreaterThan(Math.abs(p.a[0]));
    expect(p.b[1]).toBeGreaterThan(p.a[1]);
    expect(p.b[2]).toBeLessThan(p.a[2]);
  }
  const skullBase = studio.bones.get('skull')!.head;
  const hair = (body: typeof studio) => {
    const base = body.bones.get('skull')!.head;
    const local = (point: typeof base) => sub(point, base).map(x => Math.round(x * 1e6));
    return body.prims.filter(p => p.bone === 'skull' && p.a[1] > base[1] + .20)
      .map(p => ({ a: local(p.a), b: local(p.b), radius: p.radius, radiusB: p.radiusB,
        scale: p.scale, box: p.box, blend: p.blendK }));
  };
  expect(hair(studio)).toHaveLength(2);
  expect(hair(studio)).toEqual(hair(normal));
  // Require an actual ledge in the field. A chin primitive can be buried
  // inside the jaw while still passing a check on its center alone.
  const [x,y,z] = skullBase;
  for (const side of [-1,1]) {
    expect(sdBody([x+.085*side,y+.11,z+.006], studio)).toBeLessThan(0);
    expect(sdBody([x+.091*side,y+.11,z+.006], studio)).toBeGreaterThan(0);
    expect(sdBody([x+.099*side,y+.15,z+.005], studio)).toBeGreaterThan(0);
  }
  // The chin still projects in front of the neck, but ends above
  // the old ledge that showed a second strip of skin under short faces.
  expect(sdBody([x,y,z+.105], studio)).toBeLessThan(0);
  expect(sdBody([x,y-.01,z+.105], studio)).toBeGreaterThan(0);
  expect(sdBody([x,y-.035,z+.079], studio)).toBeGreaterThan(0);
  expect(sdBody([x,y-.035,z+.04], studio)).toBeLessThan(0);
});

it('links only an intact soldier torso to its own head for throat shading', () => {
  const body = buildBody(compileBlob(parseBlob(soldierSrc)));
  const soldier = { ...snapshotActor(1, body.clusters, 0, null), soldier: true };
  const head = soldier.regions.find(p => p.limb === 'head')!;
  const torso = soldier.regions.find(p => p.limb === 'torso')!;
  const actors = [
    { ...soldier, id: 0, soldier: false, regions: [torso] },
    { ...soldier, regions: [torso, head] },
    { ...soldier, id: 2, regions: [torso] },
  ];
  const frame = new Float32Array(FRAME_FLOATS);
  packMotion(frame, actors, actors);
  expect([0,1,2,3].map(i => frame[WOUND_RANGES + i*4 + 2])).toEqual([0,-3,1,0]);
});

it('toggles the collar without changing the chest plate or restoring shed geometry', () => {
  const kit = new Group();
  const chest = new Mesh(new BufferGeometry(), new MeshStandardMaterial({ name: 'plate' }));
  const guard = new Mesh(new BufferGeometry(), new MeshStandardMaterial({ name: 'gorget' }));
  guard.geometry.setIndex([0,1,2]);
  kit.add(chest,guard);
  showSoldierCollar(kit, false);
  expect(guard.visible).toBe(false);
  expect(guard.material.visible).toBe(false);
  expect(chest.visible && chest.material.visible).toBe(true);
  showSoldierCollar(kit, true);
  expect(guard.visible && guard.material.visible).toBe(true);
  guard.geometry.setIndex([]);
  showSoldierCollar(kit, true);
  expect(guard.visible).toBe(false);
});

it('keeps the eyes open during the firing sneer and gives priority to a longer impact reaction', () => {
  const rest = { fire: 0, hit: 0, squint: 0 };
  expect(soldierExpression(Infinity,Infinity)).toEqual(rest);
  expect(soldierExpression(.06,Infinity)).toEqual({ fire: 1, hit: 0, squint: 0 });
  expect(soldierExpression(.06,.08)).toEqual({ fire: 0, hit: 1, squint: 1 });
  expect(soldierExpression(.36,.36).hit).toBeGreaterThan(0);
  expect(soldierExpression(.36,.36).squint).toBe(0);
  for (let ms=0; ms<500; ms+=10) expect(soldierExpression(ms/1000,Infinity).squint).toBe(0);
  expect(soldierExpression(.3,Infinity).fire).toBe(1);
  expect(soldierExpression(1,.58)).toEqual(rest);
});

it('winds up one grin and holds it through follow-up shots before settling', () => {
  const face = (age: number, aim = 0) => soldierExpression(age, Infinity, 2.77, aim);
  expect(face(Infinity,.43).fire).toBeCloseTo(.5);
  expect(face(Infinity,.92).fire).toBe(1);
  for (const age of [0,.12,.25,.39,0,.16,.38,0,.4]) {
    expect(face(age)).toEqual({fire: 1, hit: 0, squint: 0});
  }
  expect(face(.74).fire).toBeCloseTo(.5,1);
  expect(face(1).fire).toBe(0);
});

it('blinks occasionally on the simulation clock and skips blinks around a shot', () => {
  const times: number[] = [];
  for (let i=1; i<=2000; i++) {
    const t = i/100;
    if (soldierExpression(Infinity,Infinity,t).squint > .99 &&
        soldierExpression(Infinity,Infinity,t-.01).squint <= .99) times.push(i);
    expect(soldierExpression(.15,Infinity,t).squint).toBe(0);
  }
  expect(times).toHaveLength(4);
  expect(times[1]! - times[0]!).not.toBe(times[2]! - times[1]!);
});

it('folds both bright rows of a high snarl including the upper teeth above y=298', () => {
  const n = FACE_SIZE;
  const pixels = new Uint8ClampedArray(n*n*4);
  for (let i=0; i<pixels.length; i+=4) pixels.set([191,114,84,255],i);
  for (let y=278; y<330; y++) {
    const teeth = y<303 || y>=316;
    for (let x=218; x<294; x++) pixels.set(teeth ? [232,222,210,255] : [45,16,15,255], 4*(y*n+x));
  }
  const rect: FaceDetail['rect'] = [0,0,1,1];
  const mouth = soldierMouth({pixels,rect});
  expect((mouth[1]-mouth[2])*n).toBeLessThan(278);
  expect((mouth[1]+mouth[2])*n).toBeGreaterThan(330);
  expect(soldierBodyMouth(rect,new Uint8Array(pixels.buffer),n,n)).toEqual(mouth);
});

it('locates the opening below the nose and avoids a big stretch on closed lips', () => {
  const n = FACE_SIZE;
  const face = (height: number): FaceDetail => {
    const pixels = new Uint8ClampedArray(n*n*4).fill(180);
    for (let y=0; y<height; y++) pixels.fill(28,4*((y+316)*n+234),4*((y+316)*n+290));
    return { pixels, rect: [0,0,1,1] };
  };
  const marked = face(7);
  marked.pixels.fill(18,4*350*n,4*375*n);
  expect(soldierMouth(marked)[1]*n).toBe(319);
  const pressed = face(0);
  for (let y=280; y<=285; y++) {
    for (let x=224; x<288; x++) pressed.pixels.set([163,71,76,255],4*(y*n+x));
  }
  pressed.pixels.fill(32,4*350*n,4*375*n);
  expect(soldierMouth(pressed)[1]*n).toBeCloseTo(280);
  expect(soldierMouth(pressed)[2]*n).toBe(5);
  const open = face(36);
  const mouth = soldierMouth(open);
  expect(soldierMouth(open)).toBe(mouth);
  expect(mouth[0]).toBeCloseTo(262/n,2);
  expect(mouth[1]).toBeCloseTo(334/n,2);
  expect(mouth[2]).toBeGreaterThan(.033);
  const teeth = face(42);
  for (let y=316; y<358; y++) teeth.pixels.fill(238,4*(y*n+244),4*(y*n+272));
  expect(soldierMouth(teeth)[2]).toBeGreaterThan(.035);
  expect(soldierMouth(face(1))[2]).toBeLessThan(.011);
  expect(soldierMouth(face(0))[2]).toBeLessThan(.011);
});

it('keeps portrait motion independent of eye emission and clears it on reuse', () => {
  const body = buildBody(compileBlob(parseBlob(soldierSrc)));
  const actor = { ...snapshotActor(1, body.clusters, 0, null), soldier: true };
  const saved = { ...actor, eyeRect: [.25,.25,.5,.5] as [number,number,number,number] };
  const out = new Float32Array(FRAME_FLOATS);
  packMotion(out, [{ ...actor, redEyes: false, expression: soldierExpression(Infinity,.1) }], [saved]);
  expect([...out.slice(EYE_RECT,EXPRESSION)]).toEqual(saved.eyeRect);
  expect([...out.slice(EXPRESSION,MOUTH)]).toEqual([0,1,1,0]);
  expect(out[MOUTH+3]).toBeGreaterThan(0);
  packMotion(out, [{ ...actor, redEyes: true }], [saved]);
  expect([...out.slice(EXPRESSION,MOUTH+4)]).toEqual([0,0,0,1,0,0,0,0]);
  expect(out[EYE_CENTERS]).toBeCloseTo(.417);
  const eyes: typeof saved.eyeRect = [.41,.47,.58,.49];
  const mouth: typeof eyes = [.51,.62,.008,.06];
  packMotion(out, [{ ...actor, redEyes: true, expression: soldierExpression(.1,Infinity) }],
    [{ ...saved, decayed: true, exposedTeeth: true, preserveFaceTone: true, landmarks: { eyes, mouth } }]);
  expect([...out.slice(SOLDIER_SKIN,SOLDIER_SKIN+3)]).toEqual([1,1,1]);
  expect(out.slice(EYE_CENTERS,EYE_CENTERS+4)).toEqual(new Float32Array(eyes));
  expect(out.slice(MOUTH,MOUTH+4)).toEqual(new Float32Array(mouth));
  packMotion(out, [actor], [{ ...saved, decayed: true }]);
  expect([...out.slice(SOLDIER_SKIN,SOLDIER_SKIN+3)]).toEqual([1,0,0]);
  packMotion(out, [actor], [saved]);
  expect([...out.slice(SOLDIER_SKIN,SOLDIER_SKIN+3)]).toEqual([0,0,0]);
  packMotion(out, [{ ...actor, soldier: false }], [saved]);
  expect(out.slice(EYE_RECT).every(x => !x)).toBe(true);
});

it('keeps the portrait and expression with the soldier across draw order and culling', () => {
  const body = buildBody(compileBlob(parseBlob(soldierSrc)));
  const grim = { ...snapshotActor(1, body.clusters, 0, null), soldier: true };
  const ghoul = { ...grim, id: 2, eyeRect: [.25,.25,.5,.5] as [number,number,number,number], redEyes: true, expression: soldierExpression(Infinity,.1) };
  const saved = [grim, { ...ghoul, decayed: true, exposedTeeth: true }];
  const out = new Float32Array(FRAME_FLOATS);
  packMotion(out, [ghoul, grim], saved);
  expect(out[SOLDIER_SKIN]).toBe(0);
  expect(out[SOLDIER_SKIN+PORTRAIT_FLOATS]).toBe(1);
  expect([...out.slice(EXPRESSION+PORTRAIT_FLOATS,MOUTH+PORTRAIT_FLOATS)]).toEqual([0,1,1,1]);
  packMotion(out, [grim], saved);
  expect(out.slice(EYE_RECT+PORTRAIT_FLOATS,EYE_RECT+2*PORTRAIT_FLOATS).every(x => !x)).toBe(true);
});
