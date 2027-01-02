// src/lab/sdf-zombie/webgpu/sector-wear.wgsl.ts
//
// GRIME THAT BELONGS TO ITS PLACE (sector-wear.ts has the map). Returns a surface's colour once worn, and in w how much of
// the sludge's own glow is left in it.
//   acid    eats a wall up from the floor beside a pool, and the floor round it: a dark stain, a faint dry rim, thin wet runs
//   rust    runs down a wall from a seam
//   growth  veins that thicken into a skin toward the rooms it has taken
// `p` is metres on the surface, `h` metres over the floor, `role` 0 floor, 1 wall, 2 ceiling, `rust` how readily it runs.

export const SECTOR_WEAR = /* wgsl */ `fn sectorWear(albedo: vec3<f32>, p: vec2<f32>, h: f32, role: f32, rust: f32, near: vec4<f32>) -> vec4<f32> {
  let wall = role > 0.5 && role < 1.5;
  let ceil = role > 1.5;
  let big = sgNoise(p * 0.8 + vec2<f32>(3.1, 8.7));
  let fine = sgNoise(p * 4.3);
  var col = albedo;
  var glow = 0.0;
  let soot = smoothstep(0.50, 0.78, big * 0.7 + fine * 0.3);
  col = col * (1.0 - 0.42 * soot);

  if (wall && rust > 0.0) {
    for (var k = 0; k < 2; k++) {
      let wide = select(1.35, 3.1, k == 1);
      let c = floor(p.x * wide + f32(k) * 0.37);
      let r = sgHash(vec2<f32>(c, 4.7 + f32(k)));
      let r2 = sgHash(vec2<f32>(c, 11.3 + f32(k)));
      let top = 0.9 + 1.5 * r2;
      let len = 0.5 + 1.3 * r;
      let x = abs(fract(p.x * wide + f32(k) * 0.37) - 0.5 + (fine - 0.5) * 0.20 + (sgNoise(vec2<f32>(p.y * 2.1, c)) - 0.5) * 0.24);
      let down = (top - h) / len;
      let run = (1.0 - smoothstep(0.0, 0.26, x)) * (0.45 + 0.55 * smoothstep(0.25, 0.70, sgNoise(vec2<f32>(p.x * 19.0, p.y * 1.7)))) * smoothstep(0.0, 0.05, down) * (1.0 - smoothstep(0.35, 1.0, down)) * step(0.52, r);
      col = mix(col, col * vec3<f32>(0.80, 0.36, 0.17) + vec3<f32>(0.022, 0.006, 0.001) * fine, clamp(run * rust, 0.0, 0.92));
    }
  }

  let out = (0.5 - near.r) * 6.4;
  if (!ceil && out < 2.6) {
    let reach = select(0.35 + 1.0 * big, (1.35 - max(out, 0.0) * 0.55) * (0.15 + 1.1 * big), wall);
    let over = reach - select(max(out, 0.0), h, wall) + (fine - 0.5) * 0.22;
    let eaten = smoothstep(0.0, 0.45, over);
    let rim = smoothstep(-0.10, 0.02, over) - smoothstep(0.02, 0.16, over);
    let pits = smoothstep(0.35, 0.75, sgNoise(p * 9.0) * 0.6 + big * 0.4);
    col = mix(col, col * mix(vec3<f32>(0.42, 0.30, 0.16), vec3<f32>(0.12, 0.10, 0.06), pits), eaten * 0.95);
    col = mix(col, col * 1.3 + vec3<f32>(0.016, 0.014, 0.006), rim * 0.35);
    let drip = smoothstep(0.62, 0.80, sgNoise(vec2<f32>(p.x * 7.0, p.y * select(7.0, 0.9, wall))));
    glow = eaten * eaten * drip * smoothstep(0.2, 0.9, over + 0.3) * 0.05;
  }

  let dense = 1.0 - near.g * 6.0 / 4.5;
  if (dense > 0.0) {
    let warp = vec2<f32>(big, fine) * 0.8;
    let vein = 1.0 - smoothstep(0.03, 0.05 + 0.34 * dense * dense, sgCells(p * 1.15 + warp, 0.0));
    let cover = clamp(vein * smoothstep(0.0, 0.25, dense * 1.3 - big * 0.8) + smoothstep(0.72, 1.0, dense - big * 0.25), 0.0, 1.0);
    let skin = mix(vec3<f32>(0.030, 0.010, 0.009), vec3<f32>(0.17, 0.045, 0.030), clamp(vein * 0.55 + fine * 0.55 - 0.1, 0.0, 1.0));
    col = mix(col, skin, cover * 0.92);
  }
  return vec4<f32>(col, glow);
}`;
