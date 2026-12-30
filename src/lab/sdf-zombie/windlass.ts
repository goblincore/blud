// src/lab/sdf-zombie/windlass.ts
//
// Map each Windlass skin to the sculpt and generation prompt it was made for.

export const windlassBodies = {
  'windlass-yoke': { label: 'Windlass · Yoke', prompt: 'windlass' },
  'windlass-bore': { label: 'Windlass · Bore', prompt: 'windlass' },
  'windlass-bristle': { label: 'Windlass · Bristle', prompt: 'bristle' },
  'windlass-raker': { label: 'Windlass · Raker', prompt: 'raker' },
  'windlass-orb': { label: 'Windlass · Orb', prompt: 'orb' },
  'windlass-iris': { label: 'Windlass · Iris', prompt: 'cyclops' },
  'windlass-augur': { label: 'Windlass · Augur', prompt: 'cyclops' },
  windlass: { label: 'Windlass', prompt: 'windlass' },
} as const;
export type WindlassBody = keyof typeof windlassBodies;

export function isWindlass(id: unknown): id is WindlassBody {
  return typeof id === 'string' && Object.hasOwn(windlassBodies, id);
}

// Protect skull-mounted eyes and feelers in both live and saved paintings.
export function windlassKitHead(id: unknown) {
  return id === 'windlass-raker' || id === 'windlass-orb' || id === 'windlass-iris' || id === 'windlass-augur';
}

// Match the full sculpt ID before falling back to the original Windlass.
export function windlassLook(id: string) {
  return (Object.keys(windlassBodies) as WindlassBody[]).find(name => id.startsWith('mauler-' + name + '-'));
}
