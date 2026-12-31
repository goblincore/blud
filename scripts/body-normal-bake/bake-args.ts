// scripts/body-normal-bake/bake-args.ts
//
// bake-args.json, parsed the way scripts/bake-body-normal.ts parses its argv: the command that bakes each committed
// body normal map. Shared by the re-bake (rebake-all.ts) and the check that the arguments still match the committed
// sidecars (check-bake-args.ts).
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RegionArgs } from '../../src/lab/sdf-zombie/body-normal-bake/regions';
import { windlassBodies } from '../../src/lab/sdf-zombie/windlass';

export interface BakeArgs { width: number; regions: RegionArgs; argv: string[] }

/** Parse a bake-body-normal.ts argument list (after the character name). */
export function parseBakeArgv(argv: string[]): BakeArgs {
  const limbs: string[] = [], torsoSegs: string[] = [], pos: string[] = [];
  let torsoAxis: string | null = null;
  let torsoR0: number | null = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--limb') limbs.push(argv[++i]!);
    else if (argv[i] === '--torso-axis') torsoAxis = argv[++i]!;
    else if (argv[i] === '--torso-r0') torsoR0 = Number(argv[++i]);
    else if (argv[i] === '--torso-seg') torsoSegs.push(argv[++i]!);
    else if (!argv[i]!.startsWith('--')) pos.push(argv[i]!);
  }
  return { width: Number(pos[0] ?? 512), regions: { torsoRows: Number(pos[1] ?? 256), torsoAxis, torsoR0, limbs, torsoSegs }, argv };
}

const FILE = resolve(dirname(fileURLToPath(import.meta.url)), 'bake-args.json');
/** Every committed .detail bake for the field baker and its GPU parity checks. */
export function committedBakes(): Map<string, BakeArgs> {
  const json = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, string[] | string>;
  return new Map(Object.entries(json).filter(([k]) => !k.startsWith('_')).map(([k, v]) => [k, parseBakeArgv(v as string[])]));
}

// Iron draws strokes directly in the atlas. It has no .detail field to re-bake on the GPU.
export const ironMaulerBake = {
  name: 'mauler-iron', generator: 'scripts/mauler-skin.ts', width: 512,
  regions: {
    torsoRows: 288, torsoAxis: '0,1.76,0.15:0,0.54,0.15',
    limbs: ['skull:1.85:-2.1:0.38:224', ...['l', 'r'].flatMap(s => [
      'upperArm.' + s + ':-0.51:0.94:0.319:192', 'foreArm.' + s + ':-0.02:1.36:0.205:168',
      'thigh.' + s + ':-0.1:1.06:0.225:144', 'shin.' + s + ':0:1.02:0.21:112',
    ])],
  },
};

// Every Windlass sculpt shares one atlas layout, drawn stroke by stroke like Iron's. Their bind skeletons differ, so
// the committed tables do too.
export const windlassBake = {
  names: Object.keys(windlassBodies), generator: 'scripts/windlass-skin.ts', width: 512,
  regions: {
    torsoRows: 320, torsoAxis: '0,2.12,0.17:0,0.81,0',
    limbs: ['skull:1.38:-1.1:0.30:144', ...['l', 'r'].flatMap(s => [
      'upperArm.' + s + ':-0.42:1.28:0.297:224', 'thigh.' + s + ':-0.37:1.28:0.25:216',
      'shin.' + s + ':-0.23:1.12:0.195:164',
    ]), 'foreArm.l:-0.23:1.37:0.205:188'],
  },
};
