// src/lab/sdf-zombie/webgpu/march/pom-flag.ts
//
// COMPILE-TIME switch for the POM SPIKE (2026-12-03; docs/dev-notes/2026-12-03-pom-spike/): parallax occlusion
// mapping of a body's baked DETAIL HEIGHT (the alpha of a `pom-spike/<character>-body-nh.png` atlas copy) in the body
// normal map's own cylinder parametrisation, after the sphere trace hits (march/body/blocks/post/body-pom.wgsl.ts).
//
//   (absent)      'wound' (the DEFAULT since 2026-12-06, owner: "make pom=wound ... defaults on"): the crater-wall
//                 relief only, the shipped atlas loads;
//   ?pom=off      off: no parallax anywhere (the shader text as before the spike);
//   ?pom          'carve': the relief is carved below the march surface and a ray that leaves that shell before it
//                 meets the relief is DROPPED, so the outline is cut by the relief;
//   ?pom=flat     'flat': the same trace with no drop (classic POM: the interior moves, the outline cannot);
//   ?pom=wound    'wound', the default spelled out: only the crater-wall relief (march/body/blocks/post/wound-pom.wgsl.ts),
//                 the body trace off;
//   ?pomatlas=<url>  load that atlas instead (a painted skin; with the flag off too, for the no-parallax baseline).
export type PomMode = 'off' | 'carve' | 'flat' | 'wound';

/** The mode a page's query string asks for. */
export function pomMode(search: string): PomMode {
  const q = new URLSearchParams(search);
  if (!q.has('pom')) return 'wound';
  const v = q.get('pom');
  return v === 'off' ? 'off' : v === 'flat' ? 'flat' : v === 'wound' ? 'wound' : 'carve';
}

export const POM_MODE: PomMode = pomMode(pageSearch());

/** The atlas a POM page loads in place of a shipped `<character>-body-n.png`: its height-carrying copy, or with
 *  `?pomatlas=<url>` (a dev-server path, e.g. a painted skin packed under .lab-tmp/) that atlas for every character
 *  that has a map (the arena has one). `pomatlas` is honoured with the flag OFF too, so a painted skin can be seen
 *  without parallax: the shader ignores the alpha then. Neither parameter is ever in a shipped URL. */
export function pomAtlasUrl(url: string, mode: PomMode = POM_MODE, search = pageSearch()): string {
  const own = new URLSearchParams(search).get('pomatlas');
  if (own) return own;
  if (mode === 'off' || mode === 'wound') return url;
  return url.replace(/\/([^/]+)-body-n\.png$/, '/pom-spike/$1-body-nh.png');
}

function pageSearch(): string {
  try {
    return (globalThis as { location?: { search?: string } }).location?.search ?? '';
  } catch {
    return '';
  }
}
