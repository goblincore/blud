// scripts/mauler-skin.ts
//
// Bake the Iron Mauler's muscle relief and clay colour into a v3 body atlas.
// Run with npx tsx scripts/mauler-skin.ts. All lengths except angles and
// band fractions are in rest metres. The shader rotates the relief with the rig.

import { readFileSync, writeFileSync } from 'node:fs';
import { buildFromBlob, buildRegions } from '../src/lab/sdf-zombie/body-normal-bake/regions';
import { sidecar, writeHeader } from '../src/lab/sdf-zombie/body-normal-bake/header';
// @ts-expect-error -- plain .mjs encoder
import { writePng } from './lib/png-write.mjs';

const name = 'mauler-iron';
const body = buildFromBlob(readFileSync('src/lab/sdf-zombie/characters/' + name + '.blob', 'utf8'));
if (body.errors.length) throw new Error(body.errors.join('\n'));
const W = 512;
const { regions, height: H } = buildRegions(body, {
  torsoRows: 288, torsoAxis: '0,1.76,0.15:0,0.54,0.15',
  limbs: ['skull:1.85:-2.1:0.38:224', ...['l', 'r'].flatMap(s => [
    'upperArm.' + s + ':-0.51:0.94:0.319:192', 'foreArm.' + s + ':-0.02:1.36:0.205:168',
    'thigh.' + s + ':-0.1:1.06:0.225:144', 'shin.' + s + ':0:1.02:0.21:112',
  ])],
});

// Each stroke is a spindle. Angle from the front around the cylinder,
// row fraction, half widths on those axes, peak height in mm, sweep, bow.
// Positive angles point outwards on both limbs. Mirror the trunk and skull.
type Stroke = [number, number, number, number, number, number?, number?];
const anatomy: Record<string, { radius: number; strokes: Stroke[] }> = {
  upperArm: { radius: .185, strokes: [
    // Fan the three heads of the shoulder down to a single insertion.
    [.24,.302,.54,.236,47,.54,.13], [1.20,.313,.60,.276,46,-.14,.18],
    [2.25,.32,.63,.24,34,-.44,.04], [-.24,.625,.70,.262,42,.09,-.12],
    [.66,.73,.37,.234,24,-.18,.09], [1.71,.65,.63,.29,32,.34,.17],
    [2.79,.66,.60,.31,34,-.27,-.12], [-1.48,.54,.63,.31,26,.31],
  ] },
  foreArm: { radius: .136, strokes: [
    [-.72,.32,.54,.30,24,.37,-.13], [.23,.31,.52,.33,35,-.28,.18],
    [1.08,.34,.42,.34,28,-.38,.06], [1.83,.33,.42,.30,24,-.46,.09],
    [2.66,.35,.53,.32,19,-.53], [-2.19,.33,.72,.32,27,.14],
    [-.56,.8,.46,.165,15,.17], [.17,.82,.41,.16,16,.12], [.91,.81,.4,.145,16,.05],
  ] },
  thigh: { radius: .154, strokes: [
    [-.76,.59,.51,.35,30,.18,-.19], [.06,.48,.48,.425,32,-.23,.12],
    [.99,.48,.71,.385,41,-.41,.15], [2.13,.49,.65,.44,29,.22,.11],
    [-2.73,.55,.73,.4,31,-.39], [-1.72,.41,.51,.34,23,.32],
    [-.02,.92,.51,.114,15],
  ] },
  shin: { radius: .111, strokes: [
    [-.32,.49,.37,.492,16,.14], [.53,.44,.50,.436,22,-.23,.15],
    [1.91,.42,.76,.354,27,.29,.06], [-2.69,.416,.81,.392,32,-.36,-.11],
    [-1.16,.4,.45,.36,16,.31],
  ] },
  torso: { radius: .337, strokes: [
    [.52,.203,.43,.199,40,.43,.06], [1.31,.35,.46,.237,32,.25,-.12],
    [.62,.466,.51,.116,42,-.28,.04], [1.14,.55,.31,.074,18,-.21],
    [1.06,.625,.29,.064,16,-.22], [.96,.697,.26,.061,14,-.21],
    [.26,.596,.23,.066,14], [.26,.704,.25,.067,17], [.25,.817,.24,.073,15],
    [2.71,.185,.39,.178,44,-.49], [2.22,.372,.524,.184,46,.36],
    [2.94,.51,.174,.373,29,-.03], [1.98,.55,.41,.197,34,.33],
    [2.49,.68,.321,.205,20,.21], [2.61,.87,.48,.132,19],
  ] },
  skull: { radius: .251, strokes: [
    [.29,.218,.18,.184,15,-.15,.043], [.657,.238,.24,.157,13,.08],
    [.285,.299,.34,.055,17,-.253], [.678,.451,.262,.056,19,-.20],
    [.854,.547,.163,.153,14,-.128], [.332,.508,.102,.099,13,.089],
    [.096,.535,.083,.106,9,-.034], [.216,.814,.151,.104,13,.02],
    [1.187,.284,.198,.201,10,.08], [2.148,.312,.512,.191,21,.13],
  ] },
};

const { PI, sin, cos, abs, exp, sqrt, min, max, hypot } = Math;
const sat = (n: number) => max(0, min(1, n));
const byte = (v: number) => Math.round(255*sat(v));
const rgba = new Uint8Array(W*H*8);
writeHeader(rgba, W, regions);
rgba[2] = 3;

for (const R of regions) {
  const part = R.label.split('.')[0]!;
  const { radius, strokes } = anatomy[part]!;
  const length = hypot(...R.tail.map((x, i) => x-R.head[i]!));
  const dx = radius*PI*2/W, dy = length/R.rows;
  const height = new Float32Array(W*R.rows);
  const stain = new Float32Array(height.length);
  const mass = new Float32Array(height.length);
  const right = R.label.endsWith('.r');
  const phase = R.row0*.37;
  for (let y=0; y<R.rows; y++) for (let x=0; x<W; x++) {
    const i = y*W+x, t = (y+.5)/R.rows, th = ((x+.5)/W-.5)*PI*2;
    const a = R.label.includes('.') ? right ? -th : th : abs(th);
    // Periodic coordinates keep the clay grain continuous across the back seam.
    const u = radius*sin(th), v = length*t, w = radius*cos(th);
    const warp = sin(46*u+32*v+phase)*cos(49*w-24*v);
    const p = sin(78*u-31*v+71*w+phase)+sin(102*v+12*w+warp*2)+cos(133*w-68*v-32*u);
    let h = 0;
    for (const [cx, cy, rx, ry, peak, sweep=0, bow=0] of strokes) {
      const b = (t-cy+.005*warp)/ry;
      if (abs(b)>1) continue;
      let d = a-cx-sweep*b-bow*(1-b*b)+.027*warp+.008*p;
      if (abs(d)>PI) d -= Math.sign(d)*PI*2;
      const q = 1-b*b-(d/rx)**2;
      if (q<=0) continue;
      // Round the crest and soften the crease where adjacent muscles meet.
      const m = peak*q*q/(.34+.66*q);
      h = max(h,m) + max(0, 3-abs(m-h))**2/12;
    }
    // The dominant primitive changes at the armpit. Let both charts
    // fall into the same broad recess there instead of cutting a bright
    // chest stroke off halfway across the deltoid.
    const pit = part === 'torso' ? hypot((a-1.09)/.54,(t-.346)/.226)
      : part === 'upperArm' ? hypot((a+.78)/.77,(t-.374)/.3) : 2;
    const edge = sat((pit-.38)*1.5);
    h *= edge*edge*(3-2*edge);
    const spot = sat((p+warp-1.97)*.7);
    const vein = exp(-((sin(9*th+4*t+1.5*warp+phase)*8)**2))*sat(.6+sin(13*v+phase));
    const clay = sin(201*u+87*v+2*p)*cos(197*w-174*v);
    mass[i] = sat(h/(part==='skull'?12:30));
    height[i] = .001*(h + .64*p + .48*clay + 1.1*vein - 2.6*spot);
    stain[i] = .46*warp + .23*p + .74*spot - .32*vein;
  }
  for (let y=0; y<R.rows; y++) for (let x=0; x<W; x++) {
    const i = y*W+x, j = (R.row0*W+i)*4;
    const fade = sat(min(y,R.rows-1-y)*dy/.034);
    const nx = (height[i+(x===0?W-1:-1)]!-height[i+(x===W-1?1-W:1)]!)/(2*dx)*fade;
    const ny = y && y<R.rows-1 ? (height[i+W]!-height[i-W]!)/(2*dy)*fade : 0;
    const z = 1/hypot(nx,ny,1);
    rgba.set([byte(.5+.5*nx*z), byte(.5+.5*ny*z), byte(.5+.5*z), 255], j);
    // Soft overhead fill on the upper plane, cold bruising and warm
    // excoriations in the valleys. Leave specular response to the scene.
    const m = sqrt(mass[i]!);
    const s = stain[i]!;
    const light = .43 + .66*m + .44*ny*z - .32*sat(s-.44);
    const red = sat(s-.61);
    rgba.set([byte(.5*(light+.032*s)), byte(.5*(light-.125*red-.032*s)),
      byte(.5*(light+.107*(1-m)-.134*red)), byte(fade)], j+W*H*4);
  }
}

const out = 'public/assets/lab/' + name + '-body-n';
writeFileSync(out+'.png', writePng(W, H*2, rgba));
const meta = { ...sidecar(name, W, H*2, regions), version: 3, generator: 'scripts/mauler-skin.ts' };
writeFileSync(out+'.json', JSON.stringify(meta, null, 2)+'\n');
