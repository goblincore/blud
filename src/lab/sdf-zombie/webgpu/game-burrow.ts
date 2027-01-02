// src/lab/sdf-zombie/webgpu/game-burrow.ts
//
// BURROWS DRAWN (burrow.ts has the shape): the round skin over a tunnel's slices, one mesh a zone, and the muscle valves
// across it (valve-geometry.ts). The skin has no picture coordinates, so its painted surfaces (painted-surfaces.ts, theme
// `gut`) are laid on along the three world axes and blended by where the skin faces: the lining everywhere, a thin membrane
// with light behind it where the path says so, slime on the floor.
//
// It moves: a squeeze runs along the tunnel (the skin only ever draws BACK from where it was meshed, so nothing pokes
// through a bullet mark), and the membrane and the lamp sacs beat with it. `?breathe=0` holds it still.

import * as THREE from 'three/webgpu';
import { attribute, float, max, mix, normalLocal, normalWorldGeometry, normalize, positionLocal, positionWorld, sin, smoothstep, texture, transformNormalToView, vec3, vec4 } from 'three/tsl';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { BURROW_STRIDE, burrowMesh, createBurrow } from './burrow';
import { GLOW_PERIOD_S } from '../level-materials/emitter-layout';
import type { GameContext } from './game-context';
import type { SectorFxRuntime } from './game-sector-light';
import { paintTextures } from './game-sector-mesh';
import { PAINT_SKIN_TILE_M } from './painted-surfaces';
import type { SectorDoorDef, SectorMap } from './sector-def';
import { breatheOn } from './sector-flesh.wgsl';
import { valveMesh } from './valve-geometry';

type Vec3Node = ReturnType<typeof vec3>;
type FloatNode = ReturnType<typeof float>;
/** The lining is laid on larger than it was painted, or its fine wrinkles drown the rings. */
const TILE_M = PAINT_SKIN_TILE_M * 1.2, MEMBRANE_TILE_M = 3.1;
/** How far the squeeze draws the skin back (m), its length along the tunnel, and its pace: about 5.5 s a squeeze, a whole
 *  number of them in the glow clock's round, so it never jumps when the clock starts again. */
const SQUEEZE_M = 0.045, SQUEEZE_LENGTH_M = 3.4, SQUEEZE_RATE = (2 * Math.PI * Math.round(GLOW_PERIOD_S / 5.5)) / GLOW_PERIOD_S;
/** How much of a wall's relief its picture adds. */
const RELIEF = 1;
/** How much of the lining's fine colour is smoothed away (its picture `SOFT_MIPS` sizes down). */
const SOFTEN = 0.1, SOFT_MIPS = 4.5;
/** The lining is darker and redder than painted: pale flesh fills a narrow tunnel with the flashlight's own light. */
const LINING_TONE = vec3(0.6, 0.47, 0.44);
/** The membrane picture's mean brightness, and how much deeper what is darker than that gets. */
const MEMBRANE_MEAN = 0.17, VEIN_DEPTH = 1.6;
/** The membrane's light from behind, and a lamp sac's own. */
const MEMBRANE_GLOW = vec3(0.95, 0.36, 0.13), SAC_GLOW = vec3(1.5, 0.5, 0.11);

const breathing = (): boolean => breatheOn(new URLSearchParams(location.search));

/** `sector`, `s`, `open`, `skin`, `ground`, `sac`: BurrowMesh's data. `still`: the normal to light it by (a valve blends two). */
function fleshMaterial(fx: SectorFxRuntime, v: { sector: FloatNode; s: FloatNode; open: FloatNode; skin: FloatNode; ground: FloatNode; sac: FloatNode }, face: Vec3Node, muscle = false): MeshStandardNodeMaterial {
  const nm = new MeshStandardNodeMaterial();
  nm.metalness = 0;
  const lining = paintTextures('paint-gut-lining'), membrane = paintTextures('paint-gut-membrane'), silt = paintTextures('paint-gut-silt');
  nm.map = lining.colour;                                       // the deferred router reads it; colorNode wins in forward
  const w0 = face.abs().pow(vec3(4, 4, 4)), w = w0.div(w0.x.add(w0.y).add(w0.z));
  const p = positionWorld.div(TILE_M), q = positionWorld.div(MEMBRANE_TILE_M);
  const on = [p.zy, p.xz, p.xy] as const, thin = [q.zy, q.xz, q.xy] as const;
  const blend = (t: THREE.Texture, uv: readonly (typeof p.xy)[], mips = 0) => {
    const at = (k: 0 | 1 | 2) => (mips ? texture(t, uv[k]).bias(float(mips)) : texture(t, uv[k])).rgb;
    return at(0).mul(w.x).add(at(1).mul(w.y)).add(at(2).mul(w.z)) as unknown as Vec3Node;
  };
  // Two channels hold each picture's normal: its slopes are added along the two axes it was laid on.
  const slope = (t: Vec3Node) => t.xy.mul(2).sub(1);
  const mx = texture(lining.maps, on[0]).rgb, my = texture(lining.maps, on[1]).rgb, mz = texture(lining.maps, on[2]).rgb;
  const sm = texture(silt.maps, on[1].mul(0.8)).rgb;
  const a = slope(mx as unknown as Vec3Node), b = mix(slope(my as unknown as Vec3Node), slope(sm as unknown as Vec3Node), v.ground), c = slope(mz as unknown as Vec3Node);
  const bump = vec3(0, a.y, a.x).mul(w.x).add(vec3(b.x, 0, b.y).mul(w.y)).add(vec3(c.x, c.y, 0).mul(w.z));
  nm.normalNode = transformNormalToView(normalize(face.add(bump.mul(float(muscle ? RELIEF * 0.5 : RELIEF).mul(float(1).sub(v.skin.mul(0.55)))))));
  const rough = mix(mx.b.mul(w.x).add(my.b.mul(w.y)).add(mz.b.mul(w.z)), sm.b, v.ground);

  // Its vessels are darker than they were painted; the skin between them stays as it is.
  const painted = blend(membrane.colour, thin), sheer = painted.mul(painted.dot(vec3(0.3, 0.6, 0.1)).div(MEMBRANE_MEAN).min(1).pow(VEIN_DEPTH)) as unknown as Vec3Node;
  const flesh = mix(mix(mix(blend(lining.colour, on), blend(lining.colour, on, SOFT_MIPS), SOFTEN).mul(LINING_TONE), sheer, v.skin), texture(silt.colour, on[1].mul(0.8)).rgb, v.ground);
  // Creases are deeper in colour as well as in light: blood shows where the skin folds together.
  const colour = flesh.mul(muscle ? mix(vec3(0.2, 0.05, 0.05), vec3(0.95, 0.5, 0.45), v.open) : mix(vec3(0.3, 0.11, 0.11), vec3(1.1, 1, 0.95), v.open)) as unknown as Vec3Node;
  nm.colorNode = vec4(colour, 1);
  nm.roughnessNode = rough.mul(mix(float(0.7), float(1), v.open)).clamp(0.26, 1);

  const sector = v.sector.add(0.5).toInt(), lvl = fx.levels.element(sector);
  const ambient = fx.tints ? vec3(lvl).mul(fx.tints.element(sector).xyz) : vec3(lvl);
  const beat = sin(fx.glowTime.mul(SQUEEZE_RATE).sub(v.s.mul((2 * Math.PI) / SQUEEZE_LENGTH_M))).mul(0.5).add(0.5);
  const pulse = beat.mul(beat).mul(0.4).add(0.8);
  // Light from behind: bright between the vessels, dark along them, none where the skin folds thick or lies on the floor.
  const through = smoothstep(0.05, 0.3, sheer.dot(vec3(0.3, 0.6, 0.1))).mul(v.skin).mul(v.open.mul(0.8).add(0.2)).mul(float(1).sub(v.ground));
  nm.emissiveNode = colour.mul(ambient).mul(v.open.mul(0.75).add(0.25))
    .add(MEMBRANE_GLOW.mul(through).mul(pulse).mul(lvl.mul(0.55)))
    .add(SAC_GLOW.mul(v.sac.mul(v.sac)).mul(sheer.dot(vec3(0.3, 0.6, 0.1)).mul(1.6).add(0.35)).mul(pulse));
  return nm;
}

/** The burrow's skin. Returns how many meshes it added to the level group. */
export function addBurrow(ctx: GameContext, map: SectorMap, fx: SectorFxRuntime): number {
  if (!map.burrow) return 0;
  const t0 = performance.now(), b = createBurrow(map.burrow), parts = burrowMesh(b);
  const from = [0, ...map.burrow.valves];
  let tris = 0;
  parts.forEach((m, i) => {
    const slice = map.burrow!.cuts.findIndex((c, k) => k > 0 && c > from[i]! + 0.6) - 1, zone = map.sectors[map.burrow!.first + Math.max(0, slice)]!.zone;
    const g = new THREE.BufferGeometry(), ib = new THREE.InterleavedBuffer(Float32Array.from(m.data), BURROW_STRIDE);
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(m.normal, 3));
    ['sectorIndex', 'burrowS', 'burrowOpen', 'burrowSkin', 'burrowGround', 'burrowSac'].forEach((k, o) => g.setAttribute(k, new THREE.InterleavedBufferAttribute(ib, 1, o)));
    g.setIndex(m.index);
    g.computeBoundingSphere();
    const f = (k: string) => attribute(k, 'float') as unknown as FloatNode;
    const s = f('burrowS'), ground = f('burrowGround');
    const mat = fleshMaterial(fx, { sector: f('sectorIndex'), s, open: f('burrowOpen'), skin: f('burrowSkin'), ground, sac: f('burrowSac') }, normalWorldGeometry as unknown as Vec3Node);
    if (breathing()) {
      // Still at the floor and at the valves, so feet stay on it and the lips stay shut against the wall.
      let hold: FloatNode = float(1).sub(ground) as unknown as FloatNode;
      for (const v of map.burrow!.valves) hold = hold.mul(smoothstep(0.35, 1.2, s.sub(v).abs())) as unknown as FloatNode;
      const wave = sin(fx.glowTime.mul(SQUEEZE_RATE).sub(s.mul((2 * Math.PI) / SQUEEZE_LENGTH_M))).mul(0.5).add(0.5);
      mat.positionNode = positionLocal.sub(normalLocal.mul(wave.mul(wave).mul(hold).mul(SQUEEZE_M)));
    }
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = `burrow-zone-${zone}`;
    mesh.userData.room = zone + 1;
    mesh.userData.sectorKind = 'paint-gut-lining';                // what a round knocks out of it (wall-class.ts)
    ctx.world.levelGroup.add(mesh);
    tris += m.index.length / 3;
  });
  console.info(`[burrow] ${parts.length} parts, ${tris} triangles, ${b.length.toFixed(1)} m, ${(performance.now() - t0).toFixed(0)} ms`);
  return parts.length;
}

/** One side of a muscle valve; `open` is the door's open fraction. */
export function valveLeaf(def: SectorDoorDef, side: 0 | 1, floor: number, sign: number, fx: SectorFxRuntime, open: FloatNode | { value: number }): THREE.Mesh {
  const m = valveMesh(def, floor, sign), g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(m.position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(m.normal, 3));
  g.setAttribute('valveTravel', new THREE.Float32BufferAttribute(m.travel, 3));
  g.setAttribute('valveNormal', new THREE.Float32BufferAttribute(m.openNormal, 3));
  g.setAttribute('valveOut', new THREE.Float32BufferAttribute(m.out, 1));
  g.setAttribute('valveFold', new THREE.Float32BufferAttribute(m.fold, 1));
  g.setIndex(m.index);
  g.computeBoundingSphere();
  g.boundingSphere!.radius += 0.3;
  // Muscle does not slide like steel: it lets go slowly, then draws back at once.
  const o = open as unknown as FloatNode, at = o.mul(o).mul(float(3).sub(o.mul(2))) as unknown as FloatNode, out = attribute('valveOut', 'float') as unknown as FloatNode;
  const face = normalize(mix(normalLocal, attribute('valveNormal', 'vec3'), at)).toVarying() as unknown as Vec3Node;
  const mat = fleshMaterial(fx, { sector: float(def.sector) as unknown as FloatNode, s: float(0) as unknown as FloatNode, open: smoothstep(-0.12, 0.45, max(out, at)).mul(mix(attribute('valveFold', 'float'), float(1), max(out, at).mul(0.7))) as unknown as FloatNode,
    skin: float(0) as unknown as FloatNode, ground: float(0) as unknown as FloatNode, sac: float(0) as unknown as FloatNode }, normalize(face) as unknown as Vec3Node, true);
  mat.positionNode = positionLocal.add(attribute('valveTravel', 'vec3').mul(at));
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = `door-${def.id}-side-${side}`;
  mesh.userData.room = def.zones[side] + 1;
  mesh.userData.door = def.id;
  mesh.userData.sectorKind = 'paint-gut-membrane';             // flesh, not a steel door
  mesh.userData.dynamic = true;                                 // no blood or bullet marks: it reshapes itself
  return mesh;
}
