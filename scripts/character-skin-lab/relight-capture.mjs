// Capture native lighting pairs through a dedicated local Chrome debugging session.
import { connectGame, sleep } from '../lib/sdf-closeup-stage.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const root = process.argv[2] ?? '.lab-tmp/relight/data';
const vite = +(process.env.VITE_PORT || 5583);
const skins = { ivory:'1&dreamVariant=pale', red:'1&dreamVariant=red', grin:'grin', hollow:'teeth' };
const views = [[0,2.65,-.25], [0,1.38,.20], [-.48,1.95,.05], [.64,1.75,.10]];
const lights = [
  ['front',0,0], ['left',-58,0], ['right',58,0], ['high',0,55], ['low',0,-42],
  ['dim',0,0,.32], ['off',0,0,0], ['diagonal',-36,29], ['repeat',0,0],
].map(([name,a,e,power=1]) => ({name,azimuth:a*Math.PI/180,elevation:e*Math.PI/180,power}));

async function run() {
  const { send, evaluate } = await connectGame({ cdp:+(process.env.CDP_PORT || 9583), vite, width:960, height:720 });
  mkdirSync(root, { recursive:true });
  for (const [skin,query] of Object.entries(skins)) {
    if (process.argv[3] && process.argv[3] !== skin) continue;
    const url = 'http://127.0.0.1:' + vite + '/sdf-game.html?dream=1&dreamManual=1&dreamSolo=1&room=1&frozen=1&res=640&crowd=0&god=1&dreamRelightData=1&dreamSkins=' + query;
    await send('Page.navigate',{url});
    await sleep(1500);
    for (let i=0; ;i++) {
      if (await evaluate('!!window.__dream?.captureLights && window.__dream.frames > 55')) break;
      if (i>350) throw Error('Solo Studio never became ready');
      await sleep(500);
    }
    for (const [i,[yaw,distance,height]] of views.entries()) {
      const framing = {yaw,distance,height};
      const frames = await evaluate('__dream.captureLights(' + JSON.stringify(framing) + ',' + JSON.stringify(lights) + ')');
      const diagnostics = await evaluate('__sdfGame.gpuDiagnostics()');
      if (diagnostics.lost || diagnostics.uncapturedCount) throw Error(JSON.stringify(diagnostics));
      const stem = root + '/' + skin + '-' + i;
      for (const f of frames) {
        const raw = Buffer.from(f.data, 'base64');
        delete f.data;
        f.hits = raw.length/20;
        writeFileSync(stem + '-' + f.lamp.name + '.bin.gz',gzipSync(raw,{level:1}));
      }
      writeFileSync(stem + '.json',JSON.stringify({skin,framing,frames},null,2));
      console.log(stem,frames.map(f=>f.hits).join(' '));
    }
  }
}
run().then(()=>process.exit(0),e=>{ console.error(e); process.exit(1); });
