// Finish the five cylindrical bands from bake-body-normal.ts. Height in mm,
// coordinates in metres. The lower half of a BN3 atlas stores colour / 2.
import { readFileSync, writeFileSync } from 'node:fs';
import { decodePng } from '../../scripts/lib/demo-presented.mjs';
import { writePng } from '../../scripts/lib/png-write.mjs';

const base = 'public/assets/lab/chaingunner-body-n';
const { w, h, ch, data } = decodePng(readFileSync(base + '.png'));
const meta = JSON.parse(readFileSync(base + '.json'));
if (ch !== 4 || data[0] !== 66 || data[1] !== 78 || data[2] !== 2 || data[3] !== 5 || h !== meta.height || w !== meta.width) {
  throw Error('Run the chaingunner normal bake first (see README.md).');
}
const atlas = Buffer.alloc(2 * data.length);
atlas.set(data);
atlas[2] = 3;
const mix = (a, b, t) => a + (b - a) * t;
const clamp = x => Math.max(0, Math.min(1, x));
const bell = x => Math.exp(-x * x);
const smooth = x => clamp(x) ** 2 * (3 - 2 * clamp(x));
const byte = x => Math.round(clamp(x) * 255);

// Periodic value noise along the circumference so the back has no seam.
function noise(u, v, frequency) {
  const x = u * frequency, y = v * frequency;
  const i = Math.floor(x), j = Math.floor(y);
  function sample(a, b) {
    const hash = Math.sin(((a + frequency) % frequency) * 127.1 + b * 311.7) * 43758.5453;
    return 2 * (hash - Math.floor(hash)) - 1;
  }
  const t = smooth(x - i);
  return mix(mix(sample(i, j), sample(i + 1, j), t),
             mix(sample(i, j + 1), sample(i + 1, j + 1), t), smooth(y - j));
}

// Scattered damaged areas, each attached to its own part of the pose.
// [angle from front, fraction down segment, horizontal and vertical radii, severity]
const patches = {
  torso: [[-.59,.29,.044,.012,.28],[.96,.49,.018,.058,.57],[2.36,.30,.052,.028,.84],[-2.88,.63,.021,.054,.45]],
  'upperarm.l': [[1.13,.19,.041,.059,.44],[.72,.37,.022,.028,.36],[-.21,.68,.018,.039,.24]],
  'upperarm.r': [[-.76,.29,.047,.037,.96],[-.59,.39,.014,.029,.75],[-2,.55,.019,.049,.54]],
  'forearm.l': [[1.34,.27,.027,.057,.8]],
  'forearm.r': [[-.38,.19,.037,.017,.39],[-1.55,.37,.017,.035,.36]],
};

for (const [index, region] of meta.regions.entries()) {
  const { rows, row0, label, head, tail } = region;
  const torso = label === 'torso', upper = label.startsWith('upperarm');
  // The top quarter of each upper-arm band covers the cap above the joint.
  // Keep tendons and marks anchored to the actual shoulder-to-elbow length.
  const bandLength = Math.hypot(...head.map((q,i) => q - tail[i]));
  const length = upper ? .75 * bandLength : bandLength;
  const radius = torso ? .175 : upper ? .099 : .079;
  const perimeter = 2 * Math.PI * radius;
  const height = new Float32Array(rows * w);
  for (let j = 0; j < rows; j++) for (let i = 0; i < w; i++) {
    const u = (i + .5) / w, row = (j + .5) / rows, angle = (u - .5) * 2 * Math.PI;
    const t = upper ? (row - .25) / .75 : row;
    const v = t * length / perimeter + 3.73 * index;
    const cloud = noise(u, v, 9), bruise = noise(u, v, 23);
    const grain = noise(u, v, 57), fleck = noise(u, v, 117);
    const edge = .29 * bruise + .44 * grain + .30 * fleck;
    const fade = smooth(Math.min(row, 1-row) * 13);
    let ridge = 0, crease = 0;
    if (torso) {
      const x = Math.abs(Math.sin(angle)) * radius;
      const y = head[1] - t * length + .003 * bruise;
      const front = smooth(2 * Math.cos(angle));
      // Sternum, under-pec fold, clavicle and the paired erectors on the back.
      const chest = bell((y - 1.645 - 1.9 * (x-.083)**2) / .014);
      const collar = bell((y - 1.714 - .32*x) / .014);
      const cleft = bell(x / .012) * bell((y - 1.60) / .185);
      crease = front * (.45*chest + .32*collar + .5*cleft) + (1-front)*.45*bell(x/.018);
      ridge = -5 * crease + front * 3.6 * bell((y - 1.68) / .037) * bell((x-.08)/.076)
        + (1-front) * 4.0 * bell((x-.054)/.033) * bell((y-1.56)/.22);
    } else {
      // Deltoid cap and long tendons winding from the elbow to the wrist.
      const a = angle * (label.endsWith('.l') ? 1 : -1);
      const cap = bell((t - .30 - .09*Math.sin(a) + .012*grain) / .043);
      const tendon = Math.cos(4*a - 2.3*t + .18*bruise);
      crease = (upper ? .39*cap : 0) + .25 * bell((1+tendon)/.33) * bell((t-.53)/.34);
      ridge = (upper ? -2.7*cap : 0) + 2.3*tendon*bell((t-.49)/.27);
    }
    let dist = 10, severity = 0;
    for (const [a,b,rx,ry,depth] of patches[label]) {
      const d = Math.hypot(2*radius*Math.sin((angle-a)/2) / rx, (t-b)*length / ry);
      if (d < dist) {
        dist = d;
        severity = depth;
      }
    }
    dist += edge;
    const raw = severity * smooth((1.03 - dist)*2.45);
    const rim = severity * bell((dist - .98)/.20);
    const stain = severity * smooth((1.72-dist)*1.25);
    const veins = bell((bruise + .29*grain + .09*fleck) / .095) * smooth(.56 - cloud);
    const livid = smooth(.25 - .75*cloud + .3*bruise);
    const tone = (1 - crease) * (1 + .14*cloud + .15*bruise + .10*grain + .11*fleck - .21*veins);
    const tissue = .43 + .27*grain + .23*fleck + .11*Math.sin(100*t + bruise);
    const rgba = data.length + ((row0+j)*w+i)*4;
    atlas[rgba]   = byte(.5 * mix(tone*(1-.17*livid-.18*stain), tissue, raw));
    atlas[rgba+1] = byte(.5 * mix(tone*(1-.30*livid-.58*stain), tissue*.21, raw));
    atlas[rgba+2] = byte(.5 * mix(tone*(1-.22*livid-.50*stain), tissue*.16, raw));
    atlas[rgba+3] = byte(fade);
    height[j*w+i] = fade * (ridge + .9*bruise + .64*grain + .28*fleck + .36*veins
      + 1.35*rim - 2.35*raw + .75*raw*grain);
  }
  // Compose the tangent-space slopes with the muscle bake. The positive
  // bitangent points up the limb, opposite increasing row number.
  for (let j = 0; j < rows; j++) for (let i = 0; i < w; i++) {
    const p = 4*((row0+j)*w+i);
    const du = height[j*w+(i+1)%w] - height[j*w+(i+w-1)%w];
    const dv = height[Math.min(j+1,rows-1)*w+i] - height[Math.max(j-1,0)*w+i];
    const z = Math.max(.2, data[p+2]/127.5-1);
    const x = (data[p]/127.5-1)/z - du*w/(2000*perimeter);
    const y = (data[p+1]/127.5-1)/z + dv*rows/(2000*bandLength);
    const n = Math.hypot(x,y,1);
    atlas[p] = byte(.5+.5*x/n);
    atlas[p+1] = byte(.5+.5*y/n);
    atlas[p+2] = byte(.5+.5/n);
  }
}
writeFileSync(base+'.png', writePng(w, 2*h, atlas));
