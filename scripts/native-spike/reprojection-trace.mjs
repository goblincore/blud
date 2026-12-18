// Run only on the isolated lab browser. Trace actual Viz swaps separately from GPU fences.
// Headless compositor events describe Chrome's pacing, never physical display scanout.
export async function traceSwaps() {
  const endpoint = 'http://localhost:'+process.env.LAB_CDP_PORT+'/json/version';
  const { webSocketDebuggerUrl } = await (await fetch(endpoint)).json();
  const ws = new WebSocket(webSocketDebuggerUrl);
  const swaps = [];
  let start, end, timer;
  let ready;
  const started = new Promise(resolve => { ready = resolve; });
  const complete = new Promise((resolve,reject) => {
    ws.onerror = () => reject(Error('trace connection failed'));
    ws.onclose = () => reject(Error('trace connection closed'));
    ws.onmessage = e => {
      const msg = JSON.parse(e.data);
      if (msg.error) reject(Error(msg.error.message));
      if (msg.id === 1 && !msg.error) ready();
      if (msg.method === 'Tracing.tracingComplete') resolve();
      if (msg.method !== 'Tracing.dataCollected') return;
      for (const event of msg.params.value) {
        if (event.name === 'sweep-start') start = event.ts;
        if (event.name === 'sweep-end') end = event.ts;
        if (event.name === 'Swap' && event.cat.includes('viz')) swaps.push(event.ts);
      }
    };
  });
  try {
    ws.onopen = () => ws.send(JSON.stringify({
      id:1, method:'Tracing.start', params:{
        categories:'benchmark,viz,blink.user_timing,disabled-by-default-devtools.timeline.frame',
        options:'record-as-much-as-possible',
      },
    }));
    await Promise.race([started,complete]);
  } catch (err) {
    ws.close();
    throw err;
  }
  return async () => {
    try {
      ws.send(JSON.stringify({id:2,method:'Tracing.end'}));
      await Promise.race([complete,new Promise((_,reject)=>{
        timer = setTimeout(()=>reject(Error('trace timeout')),20000);
      })]);
      const times = swaps.filter(t=>start<=t && t<end).map(t=>(t-start)/1000).sort((a,b)=>a-b);
      if (!times.length) throw Error('trace missing sweep markers or Viz Swap events');
      return times;
    } finally {
      clearTimeout(timer);
      ws.close();
    }
  };
}
