// src/lab/sdf-zombie/webgpu/game-dream.ts
//
// Run opt-in local diffusion between the forward world and a live weapon draw.

import { isWindlass, windlassBodies } from '../windlass';
import type { Object3D, Light, RenderTarget } from 'three/webgpu';
import type { GameContext } from './game-context';
import { headQuatOf, kitFrames } from '../rig-bind';
import { add, qRotate } from '../vec';
import { simTimeMs } from './sim-clock';
import { rebuildCast } from './game-spawn';
import { ripLookFor, ripShape } from '../wound-rip';
import { ripLooks } from './march/rip-walls';
import { zombieJaw, poseWounds, poseDreamLimbs, snapshotActor, MAX_ACTORS } from './dream-motion';
import { releasePointerForTuning } from './game-menu-dom';
import { levelSkinLayers, levelSoldiers, levelZombies, skinBatches } from './level-skins';
import { levelLighting, type LevelRelighting } from './level-relighting';
import { createLitPanel } from './dream-lit-panel';
import { DreamState, liveRollWidth, soloPreview } from './dream-state';
import { saveReference, type DreamReference } from './dream-reference';
import { dreamSkins, photoSkin, grinSkin, teethPair, teethSkin } from './dream-skin.wgsl';
import { createDreamRoom } from './dream-room';
import { extractLooks, type DreamLook } from './dream-looks';
import { withBack } from './dream-back';
import { createBackStudio } from './dream-back-studio';
import { FACE_SIZE, detailCrop, type FaceDetail } from './dream-face';
import { updateGrip } from './dream-grip';
import { showSoldierCollar, soldierStudio, soldierExpression, soldierMouth, soldierHeadStyle } from './dream-soldier';
import { poseSoldierHead } from './dream-soldier-head';
import { maulerBody, maulerStudio, crowdCount, patrolLooks, patrolSlots } from './dream-crowd-stage';
import { ironNeck, isHusk, loadHuskViews, poseMaulerSpine } from './dream-husk';
import { crowdIds } from './dream-crowd';
import { createCrowdGpu } from './dream-crowd-gpu';
import { getLook, listLooks, pairIds, saveLooks } from './dream-library';
import { createStudioCamera, STUDIO_WIDTH, STUDIO_HEIGHT } from './dream-studio';
import { portraitCrop } from './dream-portrait';
import { createDreamGpu, requestPainting } from './dream-gpu';
import { HELD_OVER_SKINS_LAYER } from './sdf-layer/layers';

export function createDreamDraw(ctx: GameContext, relighting?: LevelRelighting) {
  const levelSkins = !!relighting;
  const { scene, camera, renderer } = ctx.boot.handle;
  // Level playback shares the patrol's material and motion pipeline only.
  // It never stages actors, frames the camera, changes speed or requests a live roll.
  const params = new URLSearchParams(levelSkins ? '' : location.search);
  const patrol = levelSkins ? levelSoldiers : patrolLooks(params, ctx.world.level.id);
  const crowd = levelSkins ? levelSoldiers.length + levelZombies.length
    : patrol ? patrolSlots.length : ctx.world.level.def?.sectors ? 0 : crowdCount(params);
  const replay = params.get('dreamLook');
  const headStyles = (patrol ?? [replay]).map(look => soldierHeadStyle(look, params));
  const soldier = soldierStudio(params) && !ctx.world.level.def?.sectors && !ctx.world.level.def?.arena;
  const mauler = maulerStudio(params) && !ctx.world.level.def?.sectors && !ctx.world.level.def?.arena;
  const rake = mauler && params.get('dreamRake') === '1';
  const chase = mauler && !rake && params.get('dreamChase') === '1';
  const husk = mauler && isHusk(params);
  const neck = mauler && ironNeck(params);
  const studioBody = mauler ? maulerBody(replay, params.get('spawn')) : undefined;
  const windlass = isWindlass(studioBody);
  const creature = windlass ? windlassBodies[studioBody].label : 'Mauler';
  const soloCharacter = soldier || mauler;
  const staged = crowd > 0 || (soloCharacter && !!replay);
  const playback = !!replay || crowd > 0;
  let frameSubject = params.get('room') === '1' && (crowd > 0 || params.get('dreamSolo') === '1' ||
    (!!replay && params.get('dreamPair') === '1'));
  const trackActors = soloCharacter || crowd > 0 || params.get('dreamMotion') !== '0';
  // Start in the normal Q mode. Q remains independent of the visual A/B switch.
  if (!levelSkins && !ctx.boot.deferredMode && params.get('dreamSlow') !== '0') ctx.player.bulletTime.on = true;
  const hud = document.createElement('output');
  hud.id = 'dream-status';
  hud.style.cssText = 'position:fixed;bottom:56px;right:12px;max-width:calc(100vw - 244px);text-align:right;background:#100a0bce;color:#ffe9c4;font:12px monospace;z-index:99;padding:5px 9px;pointer-events:none';
  if (!levelSkins) document.body.appendChild(hud);
  const manual = !playback && params.get('dreamRoom') !== '1' && params.get('dreamManual') === '1';
  const solo = manual && params.get('dreamSolo') === '1' && params.get('room') === '1'
    && !ctx.world.level.def?.sectors && !ctx.world.level.def?.arena;
  const { canSupersample, ...initial } = soloPreview(params, solo, trackActors);
  let rollWidth = 0, heldWidth = 0;
  let native = initial.native;
  const relight = (solo || staged) && trackActors;
  let hybrid = relight && (params.get('dreamHybrid') === '1' || (soldier && !params.has('dreamHybrid')));
  let articulated = solo;
  const previews = ['scene', 'sprite', 'lit'] as const;
  let neural = staged ? params.get('dreamNeural') !== '0' : initial.neural;
  // Start live rolls in Scene. Replay the Mauler with its baked light.
  const defaultLight = !params.has('dreamNeural') && !params.has('dreamHybrid');
  const startScene = soloCharacter && solo && defaultLight;
  let preview = mauler && replay && defaultLight ? previews.indexOf('sprite')
    : !startScene && (staged || neural || hybrid) ? previews.indexOf('lit') : 0;
  let contrast = true;
  const litPanel = relight && !levelSkins ? createLitPanel(() => {
    contrast = true;
    stats.enabled = true;
    notice.hidden = true;
  }, toggleNeural) : undefined;
  const litLabel = () => (hybrid ? 'Hybrid · ' : '') + (neural ? 'Neural' : 'Lit') + (contrast ? ' · Contrast' : ' · Soft');
  litPanel?.sync(contrast, neural);
  litPanel?.shell.setVisible(previews[preview] === 'lit');

  function toggleNeural(): void {
    if (!litPanel) return;
    neural = (soldier && previews[preview] !== 'lit') || !neural;
    preview = previews.indexOf('lit');
    stats.enabled = true;
    notice.hidden = true;
    litPanel.sync(contrast, neural);
    litPanel.shell.setVisible(true);
  }

  const stats = Object.assign(new DreamState(manual), { photo: photoSkin, room: !crowd && params.get('dreamRoom') === '1' });
  stats.select(params.get('dreamMode'));
  const sharp = !levelSkins && params.get('dreamSharp') !== '0' && !ctx.boot.deferredMode;
  if (sharp) ctx.render.postAa.setSharpUpscale(true);
  Object.assign(window, { __dream: stats });
  if (import.meta.env.DEV && solo && params.get('dreamRelightData') === '1') {
    void import('./dream-relight-capture').then(({ createRelightCapture }) => {
      Object.assign(stats, { captureLights: createRelightCapture(ctx) });
    });
  }
  // Solo studio uses the game camera and the original 448×336 projection.
  // The screen resolution (res) is independent of the diffusion input.
  const highRes = manual && (params.get('dreamRes') === '640' || params.get('dreamStudio') === 'portrait');
  const portraitMode = !soloCharacter && highRes && sharp && frameSubject && trackActors;
  const separateFace = solo && trackActors && !highRes && !params.has('dreamRelightData');
  const salvage = soldier && params.get('dreamKit') !== 'stock';
  const animateZombie = !soloCharacter && (solo || staged || !!replay) && trackActors;
  const expressions = soldier ? ['Live','Fire','Hit','Original'] : ['Live','Walk','Attack','Original'];
  let expression = 0;
  let replayFaces: (FaceDetail | undefined)[] = [];
  let collar = params.get('dreamCollar') === '1';
  let redEyes = true, gloves = true, armDetail = true, staples = false;
  const studio = portraitMode && params.get('dreamStudio') === 'portrait';
  const size = studio ? { width: STUDIO_WIDTH, height: STUDIO_HEIGHT } : highRes ? { width: 640, height: 480 } : undefined;
  let studioShot: ReturnType<typeof createStudioCamera> | undefined;
  let face: { label: string; head: number[]; detail: Uint32Array; original: Uint32Array } | undefined;
  let detailTake: { label: string; detail: FaceDetail; nativeSaved: boolean; smallSaved: boolean } | undefined;
  let refining = false, pass = 0;
  let since = performance.now(), count = 0;
  let fullGpu: ReturnType<typeof createDreamGpu> | undefined;
  let roomGpu: ReturnType<typeof createDreamGpu> | undefined;
  let drawRoom: ReturnType<typeof createDreamRoom> | undefined;
  let reference: DreamReference | undefined, nativeRef: DreamReference | undefined;
  const selectedReference = () => native && nativeRef ? nativeRef : reference;
  let overlay: ReturnType<typeof createDreamGpu> | undefined;
  let library = playback ? 'loading look' : '';
  const collecting = !manual && !playback && !stats.room && trackActors && params.get('dreamCollect') === '1';
  let collected = 0;
  if (collecting) library = '0 captured';
  const back = mauler ? createBackStudio(ctx, notify, backAction) : undefined;
  let savedFront: DreamLook | undefined;
  function front() {
    const source = selectedReference();
    return savedFront ?? (source && extractLooks(source)[0]);
  }
  let drawCrowd: ReturnType<typeof createCrowdGpu> | undefined;
  let articulatedLayers: boolean[] = [];
  const assignments = levelSkins ? levelSkinLayers : new WeakMap<GameContext['world']['actors'][number], number>();
  if (staged) {
    void (async () => {
      const soldiers = patrol ?? (soldier && replay ? [replay] : []);
      const zombies = levelSkins ? levelZombies : soloCharacter ? [] : crowdIds(await listLooks().catch(() => []),
        pairIds.filter(id => !soldiers.includes(id)), crowd - soldiers.length);
      const ids = mauler && replay ? [replay] : [...soldiers, ...zombies];
      const loaded = await Promise.all(ids.map(id => getLook(id).catch(() => undefined)));
      // Never shift a missing fighter's projection onto the next body type.
      const looks = loaded.filter((look, i) => look && !!look.actor.mauler === mauler && !!look.actor.soldier === (i < soldiers.length))
        .filter(look => look !== undefined);
      if (!looks.length || (patrol && looks.length !== crowd)) throw new Error('Missing saved or archive looks');
      replayFaces = looks.map(l => l.faceDetail);
      const views = husk && params.get('dreamHuskViews') !== '0' ? await loadHuskViews() : [];
      try {
        drawCrowd = createCrowdGpu(renderer, looks, views);
      } finally {
        views.forEach(view => view.close());
      }
      if (back) {
        savedFront = looks[0];
        back.replace(savedFront?.backs);
      }
      articulatedLayers = looks.map(l => !!l.actor.articulated);
      const kept = looks.filter(l => !pairIds.includes(l.id)).length;
      library = patrol ? soldiers.length + ' soldiers · ' + zombies.length + ' zombies' : soloCharacter ? 'Saved look' : kept + ' kept · ' + (looks.length - kept) + ' archive' + (looks.length < crowd ? ' · repeated' : '');
      Object.assign(stats, { crowdLooks: looks.map(l => l.id) });
    })().catch(error => {
      library = 'Looks unavailable';
      if (levelSkins) notify('Could not load the SD rework. Select Original in Levels.');
      console.error(error);
    });
  } else if (replay) {
    void getLook(replay).then(look => {
      if (!look || look.actor.soldier || look.actor.mauler) { library = 'look unavailable'; return; }
      // Older saves have one projection per limb. Preserve their region tags.
      articulated = !!look.actor.articulated;
      overlay = createDreamGpu(renderer, false, false, undefined, look);
      library = teethPair ? 'Original left · Cleanup right' : grinSkin ? 'Pale projection' : 'saved look';
    }).catch(() => { library = 'look unavailable'; });
  }
  const notice = document.createElement('output');
  notice.id = 'dream-save-status';
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  notice.style.cssText = 'position:fixed;bottom:20%;left:50%;transform:translateX(-50%);z-index:1000;' +
    'width:max-content;max-width:85vw;padding:12px 18px;border:1px solid;border-radius:5px;' +
    'background:#100e0df5;box-shadow:0 3px 20px #0009;text-align:center;font:600 16px/1.4 monospace;pointer-events:none';
  if (manual || levelSkins || back) document.body.appendChild(notice);
  let hideNotice = 0;
  function notify(message: string, saved = false) {
    clearTimeout(hideNotice);
    notice.style.color = saved ? '#adf5bf' : '#ffda99';
    notice.value = message;
    notice.hidden = false;
    hideNotice = window.setTimeout(() => { notice.hidden = true; }, 3200);
  }
  let kept = false, originalKept = false, nativeKept = false, portraitKept = false;
  const completed = (ref: DreamReference, full?: DreamReference) => {
    back?.replace();
    nativeRef = full;
    reference = ref;
    heldWidth = rollWidth;
    if (manual) {
      pass = 0;
      face = undefined;
      detailTake = undefined;
      originalKept = portraitKept = nativeKept = false;
      kept = false;
      library = 'Unsaved';
      notice.hidden = true;
      if (studio) void refine();
    }
    if (!collecting) return;
    const looks = extractLooks(ref);
    if (looks.length) void saveLooks(looks).then(n => {
      collected += n;
      library = n ? collected + ' captured' : 'library full';
    }).catch(() => { library = 'storage unavailable'; });
  };
  let saving = false;
  function showFaceDetail(on: boolean) {
    if (!reference || !fullGpu || !detailTake) return;
    // Both size previews get the same crop in original camera coordinates.
    const layer = on ? detailTake.detail : undefined;
    reference.faceDetail = layer;
    if (nativeRef) nativeRef.faceDetail = layer;
    fullGpu.setFaceDetail(layer);
    stats.enabled = true;
    kept = on ? (native && nativeRef ? detailTake.nativeSaved : detailTake.smallSaved)
              : (native && nativeRef ? nativeKept : originalKept);
    library = (on ? detailTake.label : 'Original face') + (kept ? ' · ★ Saved' : ' · Unsaved');
    notice.hidden = true;
  }
  async function refineDetail() {
    const body = nativeRef ?? reference;
    if (!body || !fullGpu) return notify('Press I to roll a body first.');
    const crop = detailCrop(body);
    if (!crop) return notify('The body roll needs the whole head in frame. Reframe and press I.');
    refining = true;
    notice.hidden = true;
    try {
      const mode = body.actors[0]?.mauler === 'windlass-iris' ? 'cyclops'
        : soldier ? 'soldier' : mauler ? 'mauler' : 'world';
      const { pixels, cue } = await requestPainting(crop.body, FACE_SIZE, 0, mode);
      const label = 'Face ' + (++pass) + (cue ? ' · ' + cue : '');
      detailTake = { label, detail: crop.project(pixels), nativeSaved: false, smallSaved: false };
      showFaceDetail(true);
      notify(label + ' · Shift+M compare · O save', true);
    } catch (error) {
      console.warn('[dream] character portrait', error);
      notify('Face pass failed. Press Z to retry. Current look preserved.');
    } finally {
      refining = false;
    }
  }
  async function refine() {
    if (!reference || !fullGpu) return notify('Press I for a full-body look first.');
    if (stats.canSend(performance.now()) || refining) return;
    const crop = portraitCrop(reference);
    if (!crop) return notify(studio ? 'No clear head for the face pass. Try a different pose.'
      : 'Frame one zombie with its whole head visible and press I again.');
    refining = true;
    notice.hidden = true;
    try {
      const { pixels, cue } = await requestPainting(crop.body, 320, pass, studio ? 'studioFace' : 'world');
      const label = 'Face ' + (++pass) + (cue ? ' · ' + cue : '');
      const detail = crop.project(pixels);
      const original = new Uint32Array(detail.length);
      const rgb = new Uint32Array(reference.result);
      crop.head.forEach((i,k) => original.fill(rgb[i]!, k*4, k*4+4));
      face = { label, head: crop.head, detail, original };
      fullGpu.paintHead(crop.head, detail);
      reference.portrait = detail;
      portraitKept = kept = false;
      library = label + ' · Unsaved';
      notify(label + ' · O save', true);
    } catch {
      notify('Face pass failed. Your last look is still available.');
    } finally {
      refining = false;
    }
  }
  async function keep() {
    if (refining) return notify('Refining face…');
    if (saving) return notify('Saving…');
    if (stats.busy || (manual && stats.canSend(performance.now()))) return notify('Generating… Press O when the look appears.');
    const source = selectedReference();
    if (!source && !savedFront) return notify('Press I to generate a look first.');
    if (!stats.enabled) return notify('Press \\ to show the generated look before saving.');
    const label = back?.views.length ? 'Front + back' : 'Look #' + stats.received;
    if (kept && !back?.dirty) return notify('★ Already saved to Kept · ' + label, true);
    const looks = source ? extractLooks(source) : [savedFront!];
    if (back?.views.length && looks[0]) looks[0] = withBack(looks[0], back.views);
    if (!looks.length) return notify('Move closer to the ' + (soldier ? 'soldier' : mauler ? creature : 'zombie') + ' and press I again.');
    for (const look of looks) look.kept = 1;
    saving = true;
    library = 'Saving…';
    notify(library);
    try {
      const saved = await saveLooks(looks);
      if (selectedReference() !== source) return;
      kept = saved > 0;
      if (kept) back?.saved();
      if (source?.faceDetail && detailTake) {
        if (source === nativeRef) detailTake.nativeSaved = kept;
        else detailTake.smallSaved = kept;
      } else if (source && source === nativeRef) nativeKept = kept;
      else if (source?.portrait) portraitKept = kept;
      else originalKept = kept;
      library = kept ? '★ Saved to Kept' : 'Library full';
      if (kept) notify('★ Saved to Kept · ' + label, true);
      else notify('Library full. Free space in Kept and press O again.');
    } catch {
      if (selectedReference() === source) {
        library = 'Save failed';
        notify('Save failed. Check browser storage and press O again.');
      }
    } finally {
      saving = false;
    }
  }
  function backAction(action: 'paint' | 'turn') {
    if (!back || back.busy) return;
    if (saving || refining || stats.busy || (manual && stats.canSend(performance.now()))) return notify('Wait for the current take.');
    if (!ctx.demo.wanderFrozen) return notify('Press the backtick key to restore the capture pose.');
    if (action === 'turn') return back.turn();
    const locked = front();
    if (!locked) return notify(manual ? 'Press I to paint a front first.' : 'No saved look loaded.');
    stats.enabled = true;
    notice.hidden = true;
    return back.begin(locked);
  }
  if (!levelSkins) window.addEventListener('keydown', e => {
    if (e.repeat || e.ctrlKey || e.metaKey) return;
    if (litPanel && e.altKey && e.code === 'KeyL' && !e.shiftKey) {
      e.preventDefault();
      const { shell } = litPanel;
      if (shell.visible && !shell.collapsed && !document.pointerLockElement) {
        shell.setVisible(false);
      } else {
        releasePointerForTuning(ctx.boot.canvas);
        preview = previews.indexOf('lit');
        stats.enabled = contrast = true;
        notice.hidden = true;
        litPanel.sync(contrast, neural);
        shell.setVisible(true);
        shell.setCollapsed(false);
      }
      return;
    }
    const editing = e.target instanceof HTMLElement &&
      (e.target.isContentEditable || e.target.matches('input,select,textarea') && !litPanel?.shell.el.contains(e.target));
    if (editing || back?.busy) return;
    if (back && e.shiftKey && !e.altKey && (e.code === 'KeyB' || e.code === 'KeyJ')) {
      e.preventDefault();
      return backAction(e.code === 'KeyB' ? 'paint' : 'turn');
    }
    if ((soldier || animateZombie) && e.code === 'KeyN' && e.shiftKey && !e.altKey) {
      e.preventDefault();
      expression = (expression+1) % expressions.length;
      notify('Expression · ' + expressions[expression]);
      return;
    }
    if (salvage && e.code === 'KeyB' && e.shiftKey && !e.altKey) {
      e.preventDefault();
      collar = !collar;
      notify(collar ? 'Neck guard on' : 'Neck guard off');
      return;
    }
    if (soldier && e.code === 'KeyX' && e.altKey && !e.shiftKey) {
      e.preventDefault();
      staples = !staples;
      if (staples) armDetail = true;
      notify(staples ? 'Steel staples on' : 'Steel staples off');
      return;
    }
    if (soldier && e.code === 'KeyX' && e.shiftKey && !e.altKey) {
      e.preventDefault();
      armDetail = !armDetail;
      notify(armDetail ? 'Arm detail on' : 'Arm detail off');
      return;
    }
    if (soldier && e.code === 'KeyV' && e.shiftKey && !e.altKey) {
      e.preventDefault();
      gloves = !gloves;
      notify(gloves ? 'Mesh gloves' : 'Original hands');
      return;
    }
    if (soldier && e.code === 'KeyZ' && e.shiftKey && !e.altKey) {
      e.preventDefault();
      redEyes = !redEyes;
      notify(redEyes ? 'Red eyes on' : 'Red eyes off');
      return;
    }
    if (separateFace && !stats.room && !e.altKey && !refining && !saving && !stats.busy && !stats.canSend(performance.now())) {
      if (e.code === 'KeyZ' && !e.shiftKey) {
        e.preventDefault();
        void refineDetail();
        return;
      }
      if (e.code === 'KeyM' && e.shiftKey && detailTake) {
        showFaceDetail(!reference?.faceDetail);
        return;
      }
    }
    if (face && reference && fullGpu && e.shiftKey && !e.altKey && e.code === 'KeyM' && !refining && !saving && !stats.busy) {
      reference.portrait = reference.portrait ? undefined : face.detail;
      fullGpu.paintHead(face.head, reference.portrait ?? face.original);
      kept = reference.portrait ? portraitKept : originalKept;
      stats.enabled = true;
      library = (reference.portrait ? face.label : 'Original face') + (kept ? ' · ★ Saved' : ' · Unsaved');
      notice.hidden = true;
      return;
    }
    if (portraitMode && e.shiftKey && !e.altKey && e.code === 'KeyI' && !saving && !stats.busy) {
      void refine();
      return;
    }
    if (manual && e.code === 'KeyI') {
      if (back?.views.length && back.turned) { back.reset(); return notify('Front view · Press I again for a new body.'); }
      if (mauler && !ctx.render.drawnActors.length) return notify('Frame the ' + creature + ' before generating.');
      if (soldier && !ctx.demo.wanderFrozen) return notify('Press M to remove the kit before generating.');
      if (soldier && !ctx.render.drawnActors.length) return notify('Frame the soldier before generating.');
      const width = liveRollWidth(canSupersample && !stats.room, e.shiftKey, e.altKey);
      if (width === undefined) return;
      e.preventDefault();
      if (!saving && !stats.busy && !refining) {
        notice.hidden = true;
        rollWidth = width;
        stats.requestOnce();
      }
      return;
    }
    if ((manual || staged) && (!e.shiftKey || e.code === 'KeyL') && !e.altKey) {
      if (canSupersample && !stats.room && e.code === 'KeyV' && !saving) {
        native = !native;
        if (detailTake) showFaceDetail(!!reference?.faceDetail);
        else if (nativeRef) {
          kept = native ? nativeKept : originalKept;
          library = kept ? '★ Saved to Kept' : 'Unsaved';
          stats.enabled = true;
        }
        notice.hidden = true;
        return;
      }
      if (litPanel && e.code === 'KeyB') {
        hybrid = previews[preview] !== 'lit' || !hybrid;
        preview = previews.indexOf('lit');
        stats.enabled = true;
        notice.hidden = true;
        litPanel.sync(contrast, neural);
        litPanel.shell.setVisible(true);
        return;
      }
      if (litPanel && e.code === 'KeyN' && !params.has('normal-playtest')) {
        toggleNeural();
        return;
      }
      if (litPanel && e.code === 'KeyL') {
        stats.enabled = true;
        if (staged && !e.shiftKey) {
          preview = previews[preview] === 'lit' ? previews.indexOf('sprite') : previews.indexOf('lit');
          notice.hidden = true;
        } else if (e.shiftKey && previews[preview] === 'lit') {
          contrast = !contrast;
          notice.hidden = true; // Keep the subject clear during a same-roll comparison.
        } else {
          preview = e.shiftKey ? previews.indexOf('lit') : (preview + 1) % previews.length;
          notify(['Painted scene', 'Baked skin · Live room', litLabel() + ' · Shift+L curve · Alt+L tune · F flashlight'][preview]!);
        }
        if (!staged && !soldier && previews[preview] !== 'lit') neural = hybrid = false;
        litPanel.sync(contrast, neural);
        litPanel.shell.setVisible(previews[preview] === 'lit');
      }
      if (soldier && stats.busy && (e.code === 'KeyM' || e.code === 'Backquote')) return;
      const returnToPose = soldier && e.code === 'KeyM' && !ctx.demo.wanderFrozen;
      if ((solo || staged) && (e.code === 'Backquote' || returnToPose) && ctx.demo.frameCount > 0) {
        ctx.demo.wanderFrozen = true;
        rebuildCast(ctx);
        back?.reset();
        notify(patrol ? 'Rooms reset · M to move' : soldier ? 'Soldier · Capture pose' : mauler ? creature + ' · Capture pose' : crowd ? 'Crowd reset · Frozen' : 'Zombie respawned · Frozen', true);
        return;
      }
      if ((manual || back?.dirty) && e.code === 'KeyO') void keep();
      if (e.code === 'KeyM') ctx.demo.wanderFrozen = !ctx.demo.wanderFrozen;
    }
    if (e.code === 'KeyY' && e.shiftKey) {
      const source = selectedReference();
      if (source) saveReference(source);
      return;
    }
    if ((teethPair || (replay && !staged && animateZombie)) && !e.shiftKey && !e.altKey && e.code === 'KeyM') ctx.demo.wanderFrozen = !ctx.demo.wanderFrozen;
    if (e.code === 'KeyY' && e.altKey && dreamSkins && !grinSkin && !teethSkin) stats.photo = !stats.photo;
    if (e.code === 'KeyY' && !e.altKey && !e.shiftKey) stats.cycle();
    if (e.code === 'Backslash') stats.toggle();
  });
  const masks = new Map<Object3D, number>();
  const baseModes = new WeakMap<GameContext['world']['actors'][number], number>();
  const lights = new Map<Object3D, number>();
  const headMeshes: Object3D[] = [];
  return (world: (beforeDraw?: () => void) => void) => {
    // The player and rig are initialized after the renderer is installed.
    // Frame the whole body once, then leave the camera under player control.
    if (frameSubject && ctx.demo.frameCount > 0 && ctx.weapon.viewModelAnchor) {
      if (crowd) ctx.player.player.pos = [-4.8, 0, -2.26];
      if (rake || chase) ctx.player.player.pos = [-4.8, 0, -1.18];
      else back?.reset();
      if (soldier) ctx.player.player.pos = [-4.8, 0, -4.50];
      ctx.player.player.pitch = crowd || chase ? -0.15 : soldier || rake ? -0.20 : windlass ? -0.14 : -0.28;
      if (!patrol) {
        ctx.player.reticleHidden = true;
        ctx.weapon.viewModelAnchor.visible = false;
      }
      frameSubject = false;
    }
    // A burst kit can outlive the actor. Show its head pieces only while
    // that actor still owns it and can supply a pose.
    for (const mesh of headMeshes) mesh.visible = false;
    headMeshes.length = 0;
    if (soldier || patrol) for (const actor of ctx.world.actors) {
      if (actor.characterName() !== 'soldier' || (levelSkins && !assignments.has(actor))) continue;
      const glowing = ctx.render.segMeshRenderer?.redEyes;
      if (redEyes && stats.enabled) glowing?.add(actor);
      else glowing?.delete(actor);
      // The generated portrait replaces the original decal. Its cutouts
      // and detached chunks must expose real flesh without a second face.
      const cfg = actor.view.uniforms.faceCfg.value;
      if (!baseModes.has(actor)) baseModes.set(actor, cfg.x);
      cfg.x = stats.enabled && ctx.render.postAa.fxaa && (drawCrowd || reference) ? 0 : baseModes.get(actor)!;
      const ch = actor.character;
      if (ch?.kit) {
        if (!patrol) ch.kit.object.visible = !ctx.demo.wanderFrozen;
        if (salvage || patrol) showSoldierCollar(ch.kit.object, collar);
        const slot = patrol ? assignments.get(actor) ?? ctx.world.actors.indexOf(actor) : 0;
        const style = headStyles[slot] ?? headStyles[0]!;
        for (const {mesh} of poseSoldierHead(ch.kit.object, actor.drawnBody(), actor.view.uniforms, style)) {
          headMeshes.push(mesh);
        }
      }
      if (ch?.prop) {
        if (!patrol) ch.prop.object.visible = !ctx.demo.wanderFrozen && ch.prop.posed;
        updateGrip(actor, gloves);
      }
    }
    if (dreamSkins) {
      for (const a of ctx.world.actors) {
        const cfg = a.view.uniforms.faceCfg.value;
        if (cfg.x === 4) cfg.y = Number(stats.photo);
      }
    }
    const now = performance.now();
    stats.frames++;
    count++;
    if (!levelSkins && now - since >= 500) {
      stats.fps = Math.round(count * 1000 / (now - since));
      since = now;
      count = 0;
      const state = !stats.enabled ? 'off' : stats.retry > now ? 'worker unavailable' :
        stats.received ? stats.ms + ' ms · #' + stats.received : 'warming';
      const movement = soldier ? (ctx.demo.wanderFrozen ? 'M equip + move' : 'M body only · ⇧V hands')
        + (salvage && !ctx.demo.wanderFrozen ? ' · ⇧B collar' : '')
        + ' · ⇧N ' + expressions[expression]
        + ' · ⇧X arms · Alt+X steel'
        + (redEyes ? ' · ⇧Z eyes off' : ' · ⇧Z eyes on')
        : rake ? (ctx.demo.wanderFrozen ? 'M play rake' : 'M pause rake')
        : chase ? (ctx.demo.wanderFrozen ? 'M chase' : 'M pause chase')
        : (ctx.demo.wanderFrozen ? 'M move' : 'M freeze') + (animateZombie ? ' · ⇧N ' + expressions[expression] : '');
      if (staged) {
        const mode = previews[preview] === 'lit' ? litLabel() : 'Sprite';
        hud.value = patrol ? [library, stats.enabled ? mode : 'Base', stats.fps + ' fps',
          ctx.demo.wanderFrozen ? 'M move' : 'M freeze', 'N Neural/Lit', 'L skin', '` reset'].join(' · ')
          : [soldier ? 'Soldier' : mauler ? creature : crowd + ' zombies', library, stats.enabled ? mode : 'Base', stats.fps + ' fps',
          movement, '` reset', 'N Neural/Lit', previews[preview] === 'lit' ? 'L sprite' : 'L relight', 'Alt+L tune', '\\ base'].join(' · ');
      } else if (manual) {
        const current = refining ? 'Refining face…' : stats.busy ? (rollWidth ? 'Generating ' + rollWidth + '×' + rollWidth * 3 / 4 + '…' : 'Generating…') : stats.retry ? 'Failed · I retry' :
          !stats.enabled ? 'Base' : stats.received ? '#' + stats.received + (heldWidth ? ' (' + heldWidth + ')' : '') : 'Ready';
        const generate = studio ? 'I body + face' : highRes ? 'I 640×480'
          : canSupersample && !stats.room ? 'I 640 · Alt+I 896 · ⇧I 1024' : 'I generate';
        hud.value = [soldier ? 'Soldier' : mauler ? creature : '', current, stats.busy || refining || !stats.enabled ? '' : library,
          soldier && !ctx.demo.wanderFrozen ? '' : generate,
          canSupersample && !stats.room ? (native ? 'V native' : 'V 448') : '',
          separateFace && !stats.room && reference && !refining && !stats.busy ? 'Z face 512' : '',
          (face || detailTake) && !refining && !stats.busy ? 'Shift+M swap' : '',
          portraitMode && reference && !refining && !stats.busy ? 'Shift+I face' : '',
          reference && stats.enabled && !stats.busy && !refining && !kept && !back?.dirty ? 'O save' : '', movement,
          solo ? '` respawn' : '', litPanel ? (previews[preview] === 'lit'
            ? (neural ? 'Neural ↓' + litPanel.curve.darkening.toFixed(1) + ' ↑' + litPanel.curve.brightening.toFixed(1) + ' · N Lit' : 'Lit · N Neural') : (preview === 0 ? 'Scene · L sprite' : 'Sprite · L lit') + ' · N Neural') : '',
          litPanel && previews[preview] === 'lit' ? (hybrid ? 'B Hybrid on' : 'B Hybrid') : '',
          solo && previews[preview] === 'lit' ? (contrast ? 'Contrast' : 'Soft') + ' ⇧L · Alt+L' : '',
          '\\ compare'].filter(Boolean).join('  ·  ');
      } else if (teethPair && !stats.room) {
        hud.value = (stats.enabled ? library : 'Studio left · Cleanup right') +
          '  ·  ' + movement + '  ·  \\ compare';
      } else if (replay && !stats.room) {
        hud.value = (stats.enabled ? library : teethSkin ? 'Hollow cleanup' : grinSkin ? 'Pale skin' : 'studio') + '  ·  ' + stats.fps + ' fps' +
          (animateZombie ? '  ·  ' + movement : '') + '  ·  \\ compare';
      } else hud.value = (stats.room ? 'SD Room ' : 'SD ') + state + '  ·  game ' + stats.fps + ' fps  ·  Y ' + stats.label +
        (dreamSkins ? (stats.photo ? ' · ⌥Y screenshot' : ' · ⌥Y studio') : '') + (sharp ? ' + 2×' : '') + '  ·  Q ' + (ctx.player.bulletTime.on ? 'slow' : 'normal') + '  ·  \\ SD' + (library ? ' · ' + library : '');
      if (back?.dirty) hud.value += ' · O save copy';
    }
    const post = ctx.render.postAa;
    if (!stats.enabled || (staged && !drawCrowd) || document.hidden || !ctx.weapon.viewModelAnchor || !post.fxaa) return world();
    if (levelSkins && !ctx.render.drawnActors.some(a => assignments.has(a))) return world();
    const target = post.captureTarget;
    // Leave lights under the rig in the original light list, including muzzle flash.
    const rig = ctx.weapon.viewModelAnchor;
    rig.traverseVisible(o => {
      if ((o as Light).isLight) return;
      masks.set(o, o.layers.mask);
      o.layers.mask = 0;
    });
    // Warm-up draws use the loader camera before the first player tick.
    const send = (!soldier || (ctx.demo.wanderFrozen && ctx.render.drawnActors.length > 0)) &&
      (!playback || stats.room) && ctx.demo.frameCount > 0 && stats.canSend(now), amount = stats.amount(now);
    let room: RenderTarget | undefined;
    try {
      world(stats.room && (send || amount > 0) ? () => {
        drawRoom ??= createDreamRoom(ctx);
        room = drawRoom(target);
      } : undefined);
    } finally {
      for (const [o, mask] of masks) o.layers.mask = mask;
    }
    const oldTarget = renderer.getRenderTarget(), auto = renderer.autoClear;
    const background = scene.background, original = camera.layers.mask;
    try {
      // Assign the whole cast in spawn order, even when only a subset is on screen.
      if (drawCrowd && !levelSkins) ctx.world.actors.forEach((actor, i) => {
        if (!assignments.has(actor)) assignments.set(actor, i % articulatedLayers.length);
      });
      const visible = studio ? ctx.world.actors : ctx.render.drawnActors;
      const subjects = levelSkins ? visible.filter(a => assignments.has(a)) : visible.slice(0, MAX_ACTORS);
      const actors = overlay || (!stats.room && trackActors) ? subjects.map(a => {
        const { yaw } = a.pose();
        // The studio slot owns the projection even when rebuildCast replaces
        // its occupant. Gameplay actors still have independent, monotonic IDs.
        const subject = solo && a === ctx.world.actors[0];
        const layer = assignments.get(a);
        const drawn = a.drawnBody();
        const actor = snapshotActor(layer ?? (subject ? 0 : a.id), drawn.clusters, yaw, headQuatOf(a.boundRig(), yaw));
        if (drawn.split) actor.split = drawn.split;
        if (mauler) actor.mauler = windlass ? studioBody : a.characterName() === 'mauler-iron' ? 'iron' : true;
        if (actor.mauler === 'windlass-iris') {
          // Match nasal_eye() in bore.py and the kit's clamped skull pose.
          const skull = kitFrames(a.body, a.boundRig(), yaw, true).get('skull');
          // Offset from the kit's bind pivot (0, 1.86396, .45420).
          // The live body's bone heads already include the spawn translation.
          if (skull) actor.pupil = add(skull.pos, qRotate(skull.quat, [0, -.01896, .39380]));
        }
        if (husk) actor.husk = true;
        actor.zombie = a.characterName() === 'zombie' && (!teethPair || a === ctx.world.actors[0]);
        if (animateZombie && actor.zombie) {
          const mode = expressions[expression];
          const frame = a.motionFrame();
          if (mode === 'Walk') actor.jaw = zombieJaw(.21, 1, null);
          else if (mode === 'Attack') actor.jaw = zombieJaw(0, 0, .4);
          else if (mode === 'Live' && !ctx.demo.wanderFrozen && frame && !frame.collapsed) {
            actor.jaw = zombieJaw(frame.stridePhase, frame.blend, frame.swingPhase);
          }
        }
        if ((soldier || patrol) && a.characterName() === 'soldier') {
          actor.soldier = true;
          actor.redEyes = redEyes;
          const mode = patrol ? 'Live' : expressions[expression];
          if (mode !== 'Original') {
            const frame = a.motionFrame();
            const active = !ctx.demo.wanderFrozen && frame && !frame.collapsed;
            const armed = mode === 'Live' && active && frame.gun && !a.disarmed();
            const shot = mode === 'Fire' ? .06 : armed ? a.sinceFire() : Infinity;
            const aim = armed ? a.mind().debug().aimT : 0;
            const damage = mode === 'Hit' ? .08 : mode === 'Live' && active ? a.sinceImpact() : Infinity;
            actor.expression = soldierExpression(shot, damage, mode === 'Live' && active ? simTimeMs()/1000 : 0, aim);
            const portrait = replayFaces[layer ?? 0] ?? reference?.faceDetail;
            if (portrait) actor.mouth = soldierMouth(portrait);
          }
          actor.armDetail = armDetail;
          actor.staples = staples;
        }
        const wounds = a.visualWounds();
        if (wounds.length) actor.wounds = poseWounds(a.posed().prims, wounds, yaw,
          (w, part) => !!ripShape(w, ripLookFor(w, ripLooks()), part));
        if ((actor.zombie || actor.soldier || actor.mauler) && (layer === undefined ? articulated : articulatedLayers[layer])) {
          const joints = a.rigJoints();
          if (neck) actor.ironNeck = true;
          if (husk || neck) poseMaulerSpine(actor, a.body, joints, yaw);
          poseDreamLimbs(actor, a.body.bones, joints, yaw);
        }
        return actor;
      }) : [];
      // The raw march contains intentional checkerboard holes. Match the resolved
      // surface used by the forward composite, or valid faces get split into tiles.
      const layerOutput = ctx.render.sdfLayer;
      const flesh = layerOutput.upscaleStage?.output.texture ?? layerOutput.checkerTarget?.texture ?? layerOutput.marchTarget.texture;
      const settings = relighting ? levelLighting(relighting) : litPanel && previews[preview] === 'lit'
        ? { contrast, neural, hybrid, curve: litPanel.curve } : undefined;
      const lighting = settings && { uniforms: subjects[0]?.view.uniforms, ...settings };
      // The locked front is always composited last. Never feed a previous
      // rear pass into a new body roll.
      if (!send) back?.draw(target, camera, flesh, actors, lighting);
      if (!playback || stats.room) {
        const gpu = stats.room ? (roomGpu ??= createDreamGpu(renderer, sharp, true, completed))
                               : (fullGpu ??= createDreamGpu(renderer, sharp, false, completed, undefined, size));
        if (studio && send) {
          studioShot ??= createStudioCamera(ctx);
          const shot = actors[0] && studioShot(actors[0]);
          const task = shot && gpu(shot.target, shot.camera, 0, true, shot.march, actors,
                                  1, 0, undefined, stats.received);
          if (task) void stats.track(task, now, () => performance.now());
          else { stats.toggle(); notify('No subject. Reload Solo studio to reset.'); }
        }
        const job = gpu(target, camera, amount, send && !studio, flesh, stats.room ? [] : actors,
                        stats.transition(now), stats.feedback(now), room, manual ? stats.received : 0, previews[preview],
                        lighting, stats.room ? 0 : rollWidth, native);
        if (job) void stats.track(job, now, () => performance.now());
      }
      if (drawCrowd) {
        for (const batch of levelSkins ? skinBatches(actors) : [actors]) drawCrowd(target, camera, flesh, batch, lighting);
      }
      overlay?.(target, camera, 1, false, flesh, actors);
      // Render only the held objects and their usual lights over the same color and depth.
      // No clearing, re-lighting of the world, or changes to the live weapon animation.
      if (!masks.size) return;
      const layer = HELD_OVER_SKINS_LAYER;
      scene.traverseVisible(o => {
        if ((o as Light).isLight && (o.layers.mask & original)) {
          lights.set(o, o.layers.mask);
          o.layers.enable(layer);
        }
      });
      for (const [o, mask] of masks) if (mask & original) o.layers.set(layer);
      camera.layers.set(layer);
      scene.background = null;
      renderer.setRenderTarget(target);
      renderer.autoClear = false;
      renderer.render(scene, camera);
    } finally {
      renderer.autoClear = auto;
      renderer.setRenderTarget(oldTarget);
      scene.background = background;
      camera.layers.mask = original;
      for (const [o, mask] of masks) o.layers.mask = mask;
      for (const [o, mask] of lights) o.layers.mask = mask;
      masks.clear();
      lights.clear();
    }
  };
}
