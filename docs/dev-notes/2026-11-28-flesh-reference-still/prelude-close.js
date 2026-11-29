// ONE zombie at about 1 m in the ring's first room, seen from the front with the weapon hidden, shot in the chest
// and belly from the eye (seeded): a mix of
// single craters and a merged cavity. After docs/dev-notes/2026-11-11-wound-volume/prelude-one-close.js, with fewer
// pellets (window.__stillShots, default 26) so separate craters, lips and skin between them all show.
(() => {
  const b = __sdfGame.rooms.find((x) => x.id === 1).bounds;
  const cx = (b.minX + b.maxX) / 2, pz = b.minZ + 0.6;
  __sdfGame.teleport(1);
  window.__mob = __sdfGame.spawnCrowd(window.__stillKind ?? 'zombie', 1, { spacing: 0.6, region: { minX: cx - 0.05, maxX: cx + 0.05, minZ: pz + 0.95, maxZ: pz + 1.05 } });
  // The body faces +z, so the eye stands beyond it and looks back: the chest and the face, not the back.
  __sdfGame.placePlayer({ x: cx, z: pz + 1.0 + (window.__stillDist ?? 1.0), yaw: 0, pitch: -0.2 });
  __sdfGame.freeze(true);
  __sdfGame.setViewModelVisible(false);
})();
__sdfGame.setHullExitBound(true);
__sdfGame.step(4);
(() => {
  __sdfGame.setWoundTuning({ spillChance: 0 });
  const m = __sdfGameDebug.normalCaptureState().camera;
  const eye = [m[12], m[13], m[14]];
  const z = __sdfGame.zombies().map((q) => ({ id: q.id, pos: q.pos, d: Math.hypot(q.pos[0] - eye[0], q.pos[2] - eye[2]) })).sort((a, b) => a.d - b.d)[0];
  const shots = window.__stillShots ?? 26;
  let seed = window.__stillSeed ?? 977, landed = 0;
  const spread = window.__stillSpread ?? 0.36;
  // Height band of the shots in metres: the chest and belly by default; [1.45, 0.3] puts them on the head.
  const [yLo, ySpan] = window.__stillY ?? [0.78, 0.72];
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < shots; k++) {
    const t = [z.pos[0] + (rnd() - 0.5) * spread, yLo + rnd() * ySpan, z.pos[2]];
    let d = [t[0] - eye[0], t[1] - eye[1], t[2] - eye[2]];
    const L = Math.hypot(d[0], d[1], d[2]);
    d = d.map((v) => v / L);
    if (__sdfGame.stampWoundAt(eye[0], eye[1], eye[2], d[0], d[1], d[2], 'pellet', z.id)) landed++;
    if (k % 10 === 9) __sdfGame.step(1);
  }
  __sdfGame.step(30);
  window.__still = { landed, listed: __sdfGame.actorWounds(z.id).length, body: z.pos };
})();
