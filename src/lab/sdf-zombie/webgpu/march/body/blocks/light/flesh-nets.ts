// src/lab/sdf-zombie/webgpu/march/body/blocks/light/flesh-nets.ts
//
// THE FLESH NET'S NETWORKS, BY NAME (?fleshnet=<look>, flesh-net-flag.ts). Each is the same function over the same
// inputs (FLESH_NET_INPUTS, flesh-net.wgsl.ts) with weights taught by a different path-traced teacher: 'flesh' is skin,
// fat, muscle and blood; the rest are the nightmare teachers of 2026-11-30
// (docs/dev-notes/2026-11-28-flesh-reference-still/net_looks.py): a tallow figure with veins that bleeds black, a
// glazed doll crazed with cracks, an insect's oil-filmed shell. The march compiles exactly one of them (helpers.ts).
// train_net.py generates the full models. distill.py generates the smaller student of the original flesh model.
import type { FleshNetLook } from '../../../flesh-net-flag';
import { FLESH_NET_FN } from './flesh-net-weights';
import { FLESH_NET_FN as CARAPACE } from './flesh-net-weights-carapace';
import { FLESH_NET_FN as PORCELAIN } from './flesh-net-weights-porcelain';
import { FLESH_NET_FN as LITE } from './flesh-net-weights-lite';
import { FLESH_NET_FN as WAX } from './flesh-net-weights-wax';

export const FLESH_NETS: Record<FleshNetLook, string> = {
  flesh: FLESH_NET_FN,
  lite: LITE,
  wax: WAX,
  porcelain: PORCELAIN,
  carapace: CARAPACE,
};
