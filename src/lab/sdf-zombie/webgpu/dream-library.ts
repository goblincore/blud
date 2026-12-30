// src/lab/sdf-zombie/webgpu/dream-library.ts
//
// Keep a bounded local IndexedDB collection of generated character projections.

import { BYTE_LIMIT, trimLooks, type DreamLook } from './dream-looks';

// Archived character captures are independent of each browser's rolling library.
export const archiveNames: Record<string, string> = {
  'mauler-windlass-iris-lace': 'Iris · Lace', 'mauler-windlass-iris-hub': 'Iris · Hub',
  'mauler-windlass-iris-halo': 'Iris · Halo', 'mauler-windlass-iris-rib': 'Iris · Rib',
  'mauler-windlass-yoke-fault': 'Yoke · Fault', 'mauler-windlass-yoke-spindle': 'Yoke · Spindle',
  'mauler-windlass-yoke-stare': 'Yoke · Stare', 'mauler-windlass-yoke-furrow': 'Yoke · Furrow',
  'mauler-windlass-yoke-maw': 'Yoke · Maw',
  'mauler-windlass-harp': 'Windlass · Harp', 'mauler-windlass-roar': 'Windlass · Roar',
  'mauler-windlass-piston': 'Windlass · Piston', 'mauler-windlass-sinew': 'Windlass · Sinew',
  'mauler-windlass-ring': 'Windlass · Ring',
  'mauler-iron-husk': 'Iron Mauler · Husk', 'mauler-iron-rivet': 'Iron Mauler · Rivet',
  'mauler-iron-tongue': 'Iron Mauler · Tongue', 'mauler-iron-sawtooth': 'Iron Mauler · Sawtooth',
  'mauler-iron-snarl': 'Iron Mauler · Snarl', 'mauler-iron-fly': 'Iron Mauler · Fly',
  'mauler-iron-split': 'Iron Mauler · Split', 'mauler-iron-grin': 'Iron Mauler · Grin',
  'mauler-tusk': 'Mauler · Tusk', 'mauler-barb': 'Mauler · Barb', 'mauler-flayed': 'Mauler · Flayed',
  'soldier-grim': 'Soldier · Grim', 'soldier-four': 'Soldier · Face 4', 'soldier-decayed': 'Soldier · Decayed',
  'soldier-deadpan': 'Soldier · Deadpan',
  'hollow': 'Hollow · first pass', 'hollow-teeth': 'Hollow · teeth',
  'pair-2': 'Pale · #2', 'pair-1': 'Ember · #1', 'pair-mask': 'Ember · black mask',
};
export const pairIds = Object.keys(archiveNames);
async function archivedLook(id: string): Promise<DreamLook> {
  const response = await fetch('/assets/character-skin-lab/' + id + '.json');
  if (!response.ok) throw new Error('Missing archived look ' + id);
  const look = await response.json();
  return { ...look, backs: look.backs?.map((b: DreamLook) => ({ ...b, samples: new Uint32Array(b.samples) })), portrait: look.portrait && new Uint32Array(look.portrait), samples: new Uint32Array(look.samples) };
}

let database: Promise<IDBDatabase> | undefined;

async function store(mode: IDBTransactionMode) {
  const db = await (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('blud-dream-looks', 1);
    open.onupgradeneeded = () => {
      const looks = open.result.createObjectStore('looks', { keyPath: 'id' });
      looks.createIndex('summary', ['time', 'kept', 'bytes', 'id']);
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  }));
  return db.transaction('looks', mode).objectStore('looks');
}

function complete(s: IDBObjectStore) {
  return new Promise<void>((resolve, reject) => {
    s.transaction.oncomplete = () => resolve();
    s.transaction.onabort = () => reject(s.transaction.error);
  });
}

// Early local soldier takes used the original name for the separate tile.
function restoreDetail(look: DreamLook & { soldierFace?: DreamLook['faceDetail'] }) {
  const detail = look.faceDetail ?? look.soldierFace;
  if (detail) look.faceDetail = { rect: detail.rect, pixels: detail.pixels instanceof Uint8ClampedArray
    ? detail.pixels : new Uint8ClampedArray(detail.pixels) };
  return look;
}

export async function getLook(id: string) {
  if (pairIds.includes(id)) return restoreDetail(await archivedLook(id));
  const s = await store('readonly');
  const request = s.get(id);
  await complete(s);
  return request.result && restoreDetail(request.result);
}

function summary(s: IDBObjectStore, finished?: () => void) {
  const rows: Pick<DreamLook, 'time' | 'kept' | 'bytes' | 'id'>[] = [];
  const cursor = s.index('summary').openKeyCursor();
  cursor.onsuccess = () => {
    const c = cursor.result;
    if (!c) return finished?.();
    const [time, kept, bytes, id] = c.key as [number, number, number, string];
    rows.push({ time, kept, bytes, id });
    c.continue();
  };
  return rows;
}

export async function listLooks() {
  const s = await store('readonly');
  const rows = summary(s);
  await complete(s);
  return rows.reverse();
}

export async function saveLooks(looks: DreamLook[]) {
  if (!looks.length) return 0;
  const s = await store('readwrite');
  for (const look of looks) s.add(look);
  // Read the small index keys only, never the history of pixel arrays.
  let added = looks.length;
  const rows = summary(s, () => {
    // Manual saves are atomic. Refuse the new batch if keepers alone would
    // exceed capacity, without pruning unrelated candidates on a failed save.
    if (rows.reduce((total, row) => total + (row.kept ? row.bytes : 0), 0) > BYTE_LIMIT) {
      for (const look of looks) s.delete(look.id);
      added = 0;
      return;
    }
    for (const id of trimLooks(rows)) {
      if (looks.some(look => look.id === id)) added--;
      s.delete(id);
    }
  });
  await complete(s);
  return added;
}

export async function updateLook(id: string, action: 'keep' | 'release' | 'delete') {
  const s = await store('readwrite');
  const request = s.get(id);
  request.onsuccess = () => {
    const look: DreamLook | undefined = request.result;
    if (!look) return;
    if (action === 'delete') s.delete(id);
    else {
      s.put({ ...look, kept: Number(action === 'keep') });
      if (action === 'release') {
        const rows = summary(s, () => { for (const expired of trimLooks(rows)) s.delete(expired); });
      }
    }
  };
  await complete(s);
}
