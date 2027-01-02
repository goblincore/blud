// scripts/levels/burrow_level.ts — write the burrow levels (burrow_layout.ts) to public/assets/levels.
//
//   npx tsx scripts/levels/burrow_level.ts

import { writeFileSync } from 'node:fs';
import { burrowLevel, GULLET } from './burrow_layout';

const level = burrowLevel(GULLET);
writeFileSync(`public/assets/levels/${GULLET.id}.level.json`, `${JSON.stringify(level)}\n`);
console.log(`${GULLET.id}: ${(level.sectors as unknown[]).length} slices, ${(level.doors as unknown[]).length} valves, ${(level.spawns as unknown[]).length} enemies`);
