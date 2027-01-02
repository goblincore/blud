import { describe, expect, it } from 'vitest';
import { SPLASH_H as H, SPLASH_SHAPES as SHAPES, SPLASH_VARIANTS as VARIANTS, SPLASH_W as W, hash, smooth, splashAtlasPixels } from './impact-splash-atlas';

function noise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), a = smooth(x-ix), b = smooth(y-iy);
  const n = (dx: number, dy: number) => hash((ix+dx)*17 + (iy+dy)*73 + seed);
  return (n(0,0)*(1-a)+n(1,0)*a)*(1-b)+(n(0,1)*(1-a)+n(1,1)*a)*b;
}

/** The formula as first written: every pixel works everything out. Branching curved liquid paths, broad connecting lobes,
 * coherent multiscale erosion, and holes. Generated once, never randomised
 * between frames. Transparent gutters prevent adjacent atlas tiles bleeding. */
function plain(tiles: readonly number[]): Uint8Array {
  const data = new Uint8Array(W * VARIANTS * H * 4);
  for (const v of tiles) {
    const paths = Array.from({length: 9}, (_,k) => ({
      end: (hash(v*71+k*7)-0.5)*1.7,
      height: 0.42+hash(v*91+k*11)*0.56,
      width: 0.045+hash(v*31+k*19)*0.10,
      bend: (hash(v*59+k*13)-0.5)*0.5,
    }));
    for (let j=0; j<H; j++) for (let i=0; i<W; i++) {
      const x=(i/(W-1)-0.5)*2, y=j/(H-1);
      let field=0;
      for (const path of paths) {
        const t=y/path.height;
        if (t>1.08) continue;
        const center=path.end*t + path.bend*Math.sin(t*Math.PI);
        const radius=path.width*(0.35+0.65*(1-t)) + 0.04*Math.exp(-Math.pow((t-0.86)/0.13,2));
        const density=Math.exp(-Math.pow((x-center)/Math.max(0.015,radius),2))
          * (1-smooth((t-0.94)/0.13));
        field=Math.max(field,density);
      }
      if (v >= SHAPES) {
        // Head-on splats: separated rounded lobes and torn bridges, rather
        // than a fan of long fingers all rooted on the same straight edge.
        field = 0;
        const yy = (y - 0.5) * 2;
        for (let l=0; l<7; l++) {
          const a=hash(v*19+l*41)*Math.PI*2;
          const r=0.12+hash(v*31+l*13)*0.48;
          const rx=0.10+hash(v*17+l*53)*0.21;
          const ry=0.10+hash(v*29+l*7)*0.24;
          field=Math.max(field, Math.exp(-Math.pow((x-Math.cos(a)*r)/rx,2)-Math.pow((yy-Math.sin(a)*r)/ry,2)));
        }
      }
      const coarse=noise(x*5+9,y*8,v*83);
      const fine=noise(x*19+4,y*31,v*23);
      field += (coarse-0.5)*0.65+(fine-0.5)*0.20;
      // Holes and notches divide the broad root into irregular islands.
      field -= smooth((noise(x*9,y*13,v*53+17)-0.57)/0.25)*0.75;
      let alpha=smooth((field-0.28)/0.17);
      alpha*=smooth(y/0.045)*smooth((1-y)/0.045)*smooth((1-Math.abs(x))/0.06);
      const o=(j*W*VARIANTS+v*W+i)*4;
      const thickness=0.65+coarse*0.35;
      data[o]=Math.round((105+hash(v*43)*85)*thickness); data[o+1]=3; data[o+2]=8;
      data[o+3]=Math.round(alpha*255);
    }
  }
  return data;
}

describe('splashAtlasPixels', () => {
  it('paints the bytes of the plain formula, fans and splats', () => {
    const tiles = [0, 5, 15, 16, 23, 31];
    const want = plain(tiles), got = splashAtlasPixels();
    let wrong = 0, covered = 0;
    for (const v of tiles) for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) for (let c = 0; c < 4; c++) {
      const o = (j * W * VARIANTS + v * W + i) * 4 + c;
      if (want[o] !== got[o]) wrong++;
      if (c === 3 && got[o]! > 128) covered++;
    }
    expect(wrong).toBe(0);
    expect(covered).toBeGreaterThan(10000);
  });
});
