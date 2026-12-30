// src/lab/sdf-zombie/webgpu/dream-review.ts
//
// Review, pin, export and replay locally captured character projections.

import { windlassLook, windlassBodies } from '../windlass';
import { drawFaceDetail } from './dream-face';
import { isSoldierLook } from './dream-soldier';
import { archiveNames, getLook, listLooks, pairIds, updateLook } from './dream-library';
import { restoreLook, type DreamLook } from './dream-looks';
import { DREAM_W, DREAM_H } from './dream.wgsl';

const grid = document.querySelector('#grid')!;
const message = document.querySelector('#message')!;
const all = document.querySelector('#all')!;
const stars = document.querySelector('#stars')!;
const pair = document.querySelector('#pair')!;
const currentView = () => location.hash === '#pair' || location.hash === '#archive' ? pair : location.hash === '#kept' ? stars : all;
let view = currentView();
let version = 0;

function report() {
  message.textContent = view === pair ? 'Could not load the archive. Refresh to retry.' : 'Could not access the local collection. Check storage permissions and refresh.';
}

function exportLook(look: DreamLook) {
  const blob = new Blob([JSON.stringify({
    version: look.backs?.length ? 4 : look.faceDetail ? 3 : look.portrait ? 2 : 1, width: DREAM_W, height: DREAM_H, ...look,
    faceDetail: look.faceDetail && { rect: look.faceDetail.rect, pixels: Array.from(look.faceDetail.pixels) },
    backs: look.backs?.map(b => ({ ...b, samples: Array.from(b.samples) })),
    portrait: look.portrait && Array.from(look.portrait), samples: Array.from(look.samples),
  })], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'blud-look-' + look.id + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

// Keep only a small preview on each card. Load full mapping data on demand.
async function preview(canvas: HTMLCanvasElement, id: string) {
  const look = await getLook(id);
  if (!look || !canvas.isConnected) return;
  if (look.backs?.length) canvas.closest('article')!.querySelector('small')!.textContent += ' · 360°';
  const { rgba, width, height, head } = restoreLook(look);
  if (look.portrait) head.forEach((i, k) => { rgba[i] = look.portrait![4*k]!; });
  const src = document.createElement('canvas');
  src.width = width;
  src.height = height;
  src.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer), width), 0, 0);
  if (look.faceDetail) drawFaceDetail(src.getContext('2d')!, look.faceDetail, 0, 0, width, height);
  let left = width, top = height, right = 0, bottom = 0;
  for (let k = 0; k < look.samples.length; k += 3) {
    const i = look.samples[k]!, x = i % width, y = Math.floor(i / width);
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  const w = right - left + 1, h = bottom - top + 1;
  const scale = Math.min(310 / w, 262 / h);
  canvas.width = 336;
  canvas.height = 284;
  canvas.getContext('2d')!.drawImage(src, left, top, w, h,
    (336 - scale*w)/2, (284 - scale*h)/2, scale*w, scale*h);
}

const visible = new IntersectionObserver(entries => {
  for (const entry of entries) if (entry.isIntersecting) {
    const canvas = entry.target as HTMLCanvasElement;
    visible.unobserve(canvas);
    void preview(canvas, canvas.dataset.id!).catch(report);
  }
});

async function render() {
  const current = ++version;
  const archived = view === pair;
  const keptOnly = view === stars;
  const rows = archived ? pairIds.map(id => ({ id, kept: 1, bytes: 0, time: 0 })) : await listLooks();
  if (current !== version) return;
  visible.disconnect();
  grid.replaceChildren();
  const kept = rows.filter(r => r.kept);
  const items = keptOnly ? kept : rows;
  for (const button of [all, stars, pair]) button.setAttribute('aria-pressed', String(view === button));
  const mb = rows.reduce((sum, row) => sum + row.bytes, 0) / 1048576;
  document.querySelector('#usage')!.textContent = archived ? pairIds.length + ' archived looks · stored with the game' :
    rows.length + ' looks · ' + kept.length + ' kept · ' + mb.toFixed(1) + ' / 24 MiB';
  message.textContent = items.length ? '' : keptOnly ? 'Star a look to keep it here.' :
    'No captures yet. Save a roll in a studio, then refresh.';
  for (const row of items) {
    const soldier = isSoldierLook(row.id);
    const mauler = row.id.startsWith('mauler-');
    const body = windlassLook(row.id);
    const card = document.createElement('article');
    card.innerHTML = '<div class="row"><small></small><button></button></div><canvas></canvas>' +
      '<footer><a>Try in motion</a><a>+ Room</a><button>Export</button><button class="remove">Delete</button></footer>';
    const canvas = card.querySelector('canvas')!;
    canvas.dataset.id = row.id;
    card.querySelector('small')!.textContent = archived ? archiveNames[row.id]! : new Date(row.time).toLocaleTimeString() +
      (soldier ? ' · Soldier' : body ? ' · ' + windlassBodies[body].label
        : mauler ? ' · Mauler' : ' · #' + row.id.split('-')[1]) + ' · ' + Math.ceil(row.bytes/1024) + ' KiB';
    const pin = card.querySelector('button')!;
    if (archived) {
      pin.remove();
      card.querySelector('.remove')!.remove();
    } else {
      pin.textContent = row.kept ? '★ Kept' : '☆ Keep';
      pin.setAttribute('aria-pressed', String(!!row.kept));
      pin.onclick = () => void updateLook(row.id, row.kept ? 'release' : 'keep').then(render).catch(report);
    }
    const url = (soldier || mauler ? '/sdf-game.html?dream=1&dreamSolo=1&' + (soldier ? 'dreamSoldier' : 'dreamMauler') + '=1&room=1&god=1&vhs=on&dreamSlow=0&dreamLook='
      : '/sdf-game.html?dream=1&dreamPair=1&room=1&dreamSkins=1&god=1&vhs=on&dreamLook=') +
      encodeURIComponent(row.id);
    const links = card.querySelectorAll('a');
    links[0]!.href = url;
    if (soldier) links[1]!.textContent = 'Body only';
    if (mauler) links[1]!.textContent = 'Frozen';
    links[1]!.href = url + (soldier || mauler ? '&frozen=1' : '&dreamRoom=1');
    card.querySelector('footer button')!.addEventListener('click', () => {
      void getLook(row.id).then(look => look ? exportLook(look) : render()).catch(report);
    });
    card.querySelector('.remove')?.addEventListener('click', () => {
      if (row.kept && !confirm('Delete this kept look?')) return;
      void updateLook(row.id, 'delete').then(render).catch(report);
    });
    grid.append(card);
    visible.observe(canvas);
  }
}
for (const button of [all, stars, pair]) button.addEventListener('click', () => {
  view = button;
  history.replaceState(null, '', location.pathname + location.search + (view === pair ? '#archive' : view === stars ? '#kept' : ''));
  void render().catch(report);
});
document.querySelector('#reload')!.addEventListener('click', () => void render().catch(report));
window.addEventListener('hashchange', () => { view = currentView(); void render().catch(report); });
// A save in the game tab can happen while this gallery stays open.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && view !== pair) void render().catch(report);
});
window.addEventListener('pageshow', () => void render().catch(report));
void render().catch(report);
