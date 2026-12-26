# Pump shotgun finishes

Select the pump with 0 and the double with 2. Both unlock with the shotgun pickup in authored levels and draw from the same reserve. The default starting slot stays unchanged. Use `/sdf-game.html?pump=1&room=1&god=1&vhs=on` to start holding the pump for inspection.

The Reliquary is the default pump finish. Use `&pumpStyle=plain` for the plain version or `&pumpStyle=relic` to select the Reliquary explicitly. The left piston and coil ride with the bolt. A brass counter on the rear of the receiver points to the loaded shell count, with red marks for zero and one.

The fixed brass cage frames a separate animated muscle. The double beat rises from 63 to 162 bpm on a successful shot and settles exponentially. A small instanced spray follows the first contraction. The ejection and loading paths stay clear on the right and underside. The plain pump has no heart or dial.

Both pump finishes use local framing equivalent to 48° at the shared 60° weapon setting. The FOV slider still scales every weapon. The support elbow sits lower, and the slide stroke dips the barrel with a small variation across three takes. The reload still turns the gun to expose the gate.

Both shotguns use the aim rig's flash pool. Each bore chooses a different powder front from its last shot, with independent width, stretch, rotation and fade. Try 0 for the pump, R for a reload and 2 for the double. The comparison captures and reference sprites are local only.

## Motion

Fire twice and press R. Check the thumb silhouette at 60° weapon FOV, then the right-side port during the pump stroke. The support hand in `webgpu/pump-hand.ts` follows the slide and blends between grip, carry and press as the wrist rotates. The trigger fist stays pinned to the stock. The bottom port is open between two rails. The game credits one round per visible insertion as the brass clears the gate. This differs from the reference mod, which can grant two rounds per pass. The animation clock lives in `pump-cycle.ts`. The 35 Hz sequence uses 14 ticks to lift, 24 ticks per insertion and 36 ticks to return. An empty eight-round reload takes 242 ticks at normal speed.

On both models the barrel, front sight and muzzle marker travel back 52 mm. The stock follows at 32 ms, the bolt at 55 ms and the support hand with the slide at 90 ms. On the Reliquary, look for the ribbed jacket exposing the piston between the fixed rails and the counter needle settling on the new count. The flash follows the moving muzzle. The recoil offsets settle before the regular rack and shell ejection.

## Rebuild

Run `blender -b --factory-startup -P scripts/model_goblin_arm.py -- --pump-poses` for the separate `public/assets/lab/pump-hand.glb`. The base grip and the carry and press shape keys share the goblin finger lengths, UV scale and claw profile. The pump adds thicker digits and pads at the thumb and heel to all three poses. The grip sweeps the heel toward the forearm. Its `PumpWrist_L` marker blends back to the shared wrist target with the carry and press poses, so the claws stay planted on the slide. The gun moves the palm only part of the insertion distance while the thumb extends against the shell. This export leaves the shared arms alone.

Run `npx tsx assets-source/weapons/pump/bake.ts` from the root. The three `public/assets/lab/pump-*.png` files are the only texture inputs at runtime. The bake uses the chaingunner finish generator's noise functions and the strip layout in `webgpu/pump-atlas.ts`. Colour is sRGB. Roughness occupies green and metalness blue in the linear MR map. Normals come from the same pitting, oxide and scuff masks. All maps use the same unflipped vertical coordinates. Each rigid group batches the strips into one opaque mesh.

## SD 1.5 source swatches

The four 512 × 512 PNGs beside this note are original text-to-image samples. They keep the bake reproducible without model weights. Neither reference sprites nor generated animation frames enter the game. In a local img2img trial, even adjacent frames with the same seed at strength 0.43 changed the receiver and muzzle shape.

The local checkpoint was `stable-diffusion-v1-5/stable-diffusion-v1-5` at revision `451f4fe16113bff5a5d2269ed5ad43b0592e9a14`, fp16 on MPS with UniPC, 26 steps, guidance 7 and CPU generator seeds. The common prompt was “seamless material texture of {surface}, closeup photograph, one continuous flat surface, full frame, diffuse even lighting, photorealistic detailed PBR albedo texture scan”.

- **iron.png** used seed 1835 and “old weathered dark gray steel, irregular aged chipped black enamel, deep scratches, worn through to bright metal and dark orange rust spots, greasy stains”.
- **wood.png** used seed 7308 and “antique dark red walnut, worn oiled mahogany wood grain, longitudinal grain, scuffed varnish, fine scratches, dents”.

- **sinew.png** used seed 305 and “wet red beef muscle, fine twisting dark maroon fibrous grain, fine pale strands of connective tissue, veins, raw glistening meat”. Only the marbling inside the cut is sampled.
- **gilt.png** used seed 1108 and “aged antique brass, tarnished ornate gothic brass metal filigree, mottled brown and green verdigris, scratched golden edges”.

The negative prompt was “writing, text, watermark, logo, border, vignette, 3d render, vector illustration, cartoon, lettering, tiles, panel seams, rivets, screws, objects, hard shadows”.
