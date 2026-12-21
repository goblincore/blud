// src/lab/sdf-zombie/blob-parse/parts.ts
//
// Parse the shared primitive grammar for flesh, bones and organs and enforce required shape arguments.

import { type BlobLine, type BlobPart, type BlobPartKind, BlobError } from '../blob-ast';
import { STRAND_DEFAULT_CYCLES, STRAND_DEFAULT_FAT, STRAND_DEFAULT_WAVE } from '../strand';
import { numArg, strArg, parseVec3Arg } from './arguments';
import { limbArg, parseSideArg, parseWhenArg, parseWarpFreq } from './modifiers';
import { parseMorphArgs } from './morphs';
import { parsePaint } from './paint';
import { wordCol } from './tokens';

// Flesh and authored bone lines share one grammar. The caller chooses the
// destination array, keeping bones and organs out of the flesh field.
export function parsePart(l: BlobLine, known: ReadonlySet<string>): BlobPart {
  const [head, ...rest] = l.words;
  const kind = head as BlobPartKind;
  if (kind !== 'blob' && kind !== 'bar' && kind !== 'carve' && kind !== 'groove' && kind !== 'shell')
    throw new BlobError(`unrecognized "${head}" in body block`, l.line, l.indent + 1);

  // `carve on skull ...` has no limb word; `blob torso on spine ...` does.
  const onIdx = l.words.indexOf('on');
  if (onIdx === -1) throw new BlobError(`${kind} needs "on <bone>"`, l.line, l.indent + 1);
  const bone = l.words[onIdx + 1];
  if (bone === undefined) throw new BlobError(`${kind} needs "on <bone>"`, l.line, l.indent + 1);
  if (!known.has(bone))
    throw new BlobError(`unknown bone "${bone}"`, l.line, wordCol(l, onIdx + 1));

  // `rest[0]!` is safe here, not merely convenient: the checks above already
  // require `on <bone>` to appear at index >= 1, so `l.words.length >= 3`
  // by this point, which guarantees index 1 (== rest[0]) exists.
  // `carve` is limb-locked to head. `groove`
  // takes a limb word like blob/bar do — a seam on a limb is a legitimate
  // thing to want, and a groove has no reason to inherit carve's restriction.
  const limb: BlobPart['limb'] = kind === 'carve' ? 'head' : limbArg(l, rest[0]!);

  const isBar = kind === 'bar';
  if (isBar && strArg(l, 'to') === null)
    throw new BlobError('bar needs "to="', l.line, l.indent + 1);

  const part: BlobPart = {
    kind,
    limb,
    bone,
    at: isBar ? numArg(l, 'from') : numArg(l, 'at'),
    to: isBar ? numArg(l, 'to') : null,
    radius: numArg(l, 'r'),
    wide: numArg(l, 'wide', 1),
    tall: numArg(l, 'tall', 1),
    deep: numArg(l, 'deep', 1),
    blend: numArg(l, 'blend', 0),
    mirror: l.words.includes('mirror'),
    hard: l.words.includes('hard'),
    both: l.words.includes('both'),
    // `side=l|r` — SINGLE-SIDED: one copy on that side of a mirrored bone
    // pair, instead of the bilateral pair every limb prim otherwise makes.
    // Validated here (value, no mirror/both, arm|leg limb only) and again in
    // expandMirror (the bone really is mirrored), because TS-authored prims
    // skip this parser.
    side: parseSideArg(l),
    // A bare word, like `hard`/`mirror`/`both`. `chamfer` swaps the fold from
    // the quadratic smooth-min to a flat 45-degree bevel, which keeps a crease
    // where the default gives a fillet.
    chamfer: l.words.includes('chamfer'),
    // `r2=` is the radius at the FAR end. Absent (null) means untapered, which
    // is a different thing from `r2=` equal to `r`: the first takes the plain
    // capsule path in both fields, the second is an author saying "taper, to
    // the same radius". Keeping them distinct means the packed data never
    // depends on a float comparison nobody wrote.
    radiusB: strArg(l, 'r2') === null ? null : numArg(l, 'r2'),
    offset: parseVec3Arg(l, 'offset', strArg(l, 'offset')),
    // `tip=` displaces the FAR end only, so a primitive can point somewhere
    // its bone does not — a nose out of a vertical skull, a tusk out of a jaw.
    tip: parseVec3Arg(l, 'tip', strArg(l, 'tip')),
    // `bend=` displaces the Bezier CONTROL point from the ENDPOINT MIDPOINT,
    // so a horn or a hook is ONE primitive instead of a chain of straight
    // ones whose round bases read as lumps.
    bend: parseVec3Arg(l, 'bend', strArg(l, 'bend')),
    // `depth` is METRES — sdGroove adds it to the body's own field. `width`
    // is NOT: it is compared against sdPrimitive's SCALED distance, so the
    // channel's real half-width is `width / min(wide, tall, deep)`. A groove
    // plate at tall=0.05 turns width=0.010 into a 200 mm band. See the
    // authoring skill's reference.md for the arithmetic and the measurement.
    grooveDepth: numArg(l, 'depth', 0),
    grooveWidth: numArg(l, 'width', 0),
    // `shell` — a thin clipped sheet. A shell is a BLOB-like base (at=, with
    // optional tip/bend for a curved strip) whose field is thinned, then
    // clipped against a plane with a rounded rim. It needs thick=, clip=,
    // clipd= and rim=; the required-arg contract is judged here (and again in
    // blob-compile.ts) so a shell missing one fails loudly with the line.
    thickness: numArg(l, 'thick', 0),
    // WRINKLES, off by default. `warp=` is the amplitude in metres;
    // `warpFreq=` is radians per metre and takes EITHER a scalar (isotropic)
    // or a `(fx,fy,fz)` triple. The triple is what makes pleats: zeroing an
    // axis freezes that sine to a constant, so the folds run along it. See
    // ShellParams.
    warpAmp: numArg(l, 'warp', 0),
    warpFreq: parseWarpFreq(l),
    ruffle: numArg(l, 'ruffle', 0),
    clipNormal: parseVec3Arg(l, 'clip', strArg(l, 'clip')),
    clipOffset: numArg(l, 'clipd', 0),
    rim: numArg(l, 'rim', 0),
    ...parsePaint(l),
    // `core`: the limb's structural mass, for the fuse probe. See clusterCore.
    core: l.words.includes('core'),
    // `rigid`: both ends ride the declared bone as one piece. See BlobPart.rigid.
    rigid: l.words.includes('rigid'),
    // `when=alive|dead`: shown only while alive / only once dead. See BlobPart.when.
    when: parseWhenArg(l),
    // `organ`: a bones-block line opting into viscera (organs r3). Same bare-
    // word mechanism as `hard`/`mirror`/`both`; compileBlob turns it into
    // `op: 'organ'`, which differs from bone only in material code.
    organ: l.words.includes('organ'),
    // `box` — a bare word like `hard`/`mirror`/`chamfer`. Swaps the swept
    // shape from a sphere to a rounded box; see BlobPart.box for why the
    // half-extents deliberately match a capsule's semi-axes.
    box: l.words.includes('box'),
    // Default 0.08, not 0: a dead-sharp corner is almost never what an author
    // means on a first pass, and 0.08 still reads machined. See BlobPart.round
    // for why this is a fraction rather than metres.
    round: numArg(l, 'round', 0.08),
    // `strand=n` — a bundle of `n` wavy strands along this prim instead of
    // one solid sweep (hairlock). `wave=`/`cycles=`/`fat=` tune it; all four
    // ranges are validated in blob-compile/shape-checks.ts.
    strand: strArg(l, 'strand') === null ? null : numArg(l, 'strand'),
    strandWave: numArg(l, 'wave', STRAND_DEFAULT_WAVE),
    strandCycles: numArg(l, 'cycles', STRAND_DEFAULT_CYCLES),
    strandFat: numArg(l, 'fat', STRAND_DEFAULT_FAT),
    // `morph=<channel>:<terms>`: per-channel deltas the expression layer's weights scale (morph.ts). Gated to blob/bar below.
    morphs: parseMorphArgs(l),
    src: l,
  } satisfies BlobPart;

  checkPart(part);
  return part;
}

function checkPart(part: BlobPart): void {
  const { src: l, kind, limb } = part;
  if (part.morphs.length > 0 && kind !== 'blob' && kind !== 'bar')
    throw new BlobError(`morph= only moves a blob or a bar, not a ${kind}`, l.line, l.indent + 1);

  if (kind === 'shell') {
    if (part.thickness <= 0)
      throw new BlobError('shell needs thick= above zero', l.line, l.indent + 1);
    if (part.clipNormal === null)
      throw new BlobError('shell needs clip=(nx,ny,nz)', l.line, l.indent + 1);
    if (strArg(l, 'clipd') === null)
      throw new BlobError('shell needs clipd=<offset>', l.line, l.indent + 1);
    if (strArg(l, 'rim') === null)
      throw new BlobError('shell needs rim=<rounding radius>', l.line, l.indent + 1);
  }
  if (part.shroud !== null) {
    if (kind !== 'shell' || strArg(l, 'tip') !== null)
      throw new BlobError('shroud= darkens the inside of a hood: it needs a ball shell (no tip=)', l.line, l.indent + 1);
    if (part.shroud < 0 || part.shroud > 1)
      throw new BlobError(`shroud= is 0..1, got ${part.shroud}`, l.line, l.indent + 1);
  }

  if (part.side !== null && limb !== 'arm' && limb !== 'leg')
    throw new BlobError(
      `side=${part.side} needs an arm|leg limb (got "${limb}" — head/torso prims are not mirrored)`,
      l.line, l.indent + 1);

  // A strand TUNING word with no `strand=` is a silently inert number — the
  // same class as `gloss=` on unpainted flesh, which throws for exactly this
  // reason. The compiler checks ranges after parsing.
  if (part.strand === null
    && (strArg(l, 'wave') !== null || strArg(l, 'cycles') !== null || strArg(l, 'fat') !== null))
    throw new BlobError(
      'wave=/cycles=/fat= only mean something beside strand=n', l.line, l.indent + 1);
}
