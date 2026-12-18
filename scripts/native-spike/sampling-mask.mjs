// Offline sampling diagnostic. The predictor accepts only the GPU's pre-walk channels.
// The sign of proxy depth (an audit bit) is stripped before ANY decision.
// Codes: 0 already culled, 1 full, 2 half, 3 quarter. Never combine partial cells.
export function classify({ width: w, height: h, rect: [x0, y0, x1, y1] }, evidence, {
  wounds = 'wide', guard = 1, quarter = true,
} = {}) {
  if (evidence.length !== w * h * 4 || !['wide', 'tight', 'local', 'ignore'].includes(wounds)
    || !Number.isInteger(guard) || guard < 0) throw Error('invalid sampling inputs');
  const rate = new Uint8Array(w * h), omit = new Uint8Array(w * h);
  const woundBit = wounds === 'wide' ? 1 : wounds === 'tight' ? 2 : wounds === 'local' ? 32 : 0;
  const reasons = { border: 0, wound: 0, headOrDeformation: 0, thinOrUnknown: 0, overlap: 0, primitiveChange: 0, depth: 0 };
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = y * w + x;
    if (evidence[4*i+3] > 0) rate[i] = 1;
  }
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    let count = 0;
    for (let v = y; v < Math.min(h, y+2); v++) for (let u = x; u < Math.min(w, x+2); u++) count += rate[v*w+u];
    if (!count) continue;
    if (count !== 4 || x < guard || y < guard || x+1+guard >= w || y+1+guard >= h) {
      reasons.border += count;
      continue;
    }
    const base = y*w+x, key = evidence[4*base+3] >> 6;
    let flags = 0, mixed = false, empty = false;
    let loIn = Infinity, hiIn = 0, loOut = Infinity, hiOut = 0, loZ = Infinity, hiZ = 0;
    for (let v = y-guard; v <= y+1+guard; v++) for (let u = x-guard; u <= x+1+guard; u++) {
      const i = v*w+u;
      if (!rate[i]) { empty = true; continue; }
      const a = evidence[4*i], b = evidence[4*i+1], z = Math.abs(evidence[4*i+2]), code = evidence[4*i+3];
      if (!(a > 0 && b >= a && b < 1e8 && z > 0 && z < 1e8)) flags |= 8;
      flags |= code & 63;
      if (key !== code >> 6) mixed = true;
      loIn = Math.min(loIn, a); hiIn = Math.max(hiIn, a);
      loOut = Math.min(loOut, b); hiOut = Math.max(hiOut, b);
      loZ = Math.min(loZ, z); hiZ = Math.max(hiZ, z);
    }
    // Relative depth range per pixel across the neighborhood. These thresholds are hypotheses.
    const slope = Math.max((hiIn-loIn)/loIn, (hiOut-loOut)/loOut, (hiZ-loZ)/loZ) / (1+2*guard);
    const reason = empty ? 'border' : flags & woundBit ? 'wound' : flags & 4 ? 'headOrDeformation'
      : flags & 8 ? 'thinOrUnknown' : flags & 16 ? 'overlap' : mixed ? 'primitiveChange'
      : slope > 0.025 ? 'depth' : null;
    if (reason) { reasons[reason] += 4; continue; }
    const density = quarter && slope <= 0.008 ? 3 : 2;
    for (const i of [base, base+1, base+w, base+w+1]) rate[i] = density;
    omit[base+1] = omit[base+w] = 1;
    if (density === 3) omit[base+w+1] = 1;
  }
  return { rate, omit, reasons };
}

// Score AFTER choosing the mask. Hidden samples are never available to classify().
export function score({ width: w, height: h }, evidence, pixels, { rate, omit, reasons, bilinear }) {
  const counts = [0, 0, 0, 0];
  let hits = 0, candidates = 0, hitCandidates = 0, mixedCoverage = 0, nearWound = 0, nearWoundCandidates = 0;
  let groups = 0, sparseGroups = 0, writingMissCandidates = 0, colourRisk = 0;
  const risk = new Uint8Array(w*h);
  const kind = i => pixels[4*i+3] < 1 ? 0 : pixels[4*i+3];
  for (let i = 0; i < rate.length; i++) {
    counts[rate[i]]++;
    if (!rate[i]) continue;
    const hit = kind(i) === 0;
    const near = hit && evidence[4*i+2] < 0;
    if (hit) hits++;
    if (near) nearWound++;
    if (!omit[i]) continue;
    candidates++;
    if (hit) hitCandidates++;
    if (near) nearWoundCandidates++;
    if (kind(i) === 3) writingMissCandidates++;
    const b = i - (i%w)%2 - (Math.floor(i/w)%2)*w;
    if ([b,b+1,b+w,b+w+1].some(j => kind(j) !== kind(i))) {
      mixedCoverage++;
      risk[i] = 1;
    } else if (hit) {
      // Stress check only. Predict from the retained corner or the mean of the retained diagonal.
      for (let c = 0; c < 3; c++) {
        const first = pixels[4*b+c];
        let guess = rate[i] === 3 ? first : (first + pixels[4*(b+w+1)+c])/2;
        if (bilinear) {
          const right = pixels[4*(b+2)+c], down = pixels[4*(b+2*w)+c];
          guess = i === b+1 ? (first+right)/2 : i === b+w ? (first+down)/2
            : (first+right+down+pixels[4*(b+2*w+2)+c])/4;
        }
        if (Math.abs(guess - pixels[4*i+c]) > 0.03) {
          colourRisk++;
          risk[i] = 2;
          break;
        }
      }
    }
  }
  for (let y = 0; y < h; y += 8) for (let x = 0; x < w; x += 8) {
    let active = 0, sparse = 0;
    for (let v = y; v < Math.min(h,y+8); v++) for (let u = x; u < Math.min(w,x+8); u++) {
      if (rate[v*w+u]) active++;
      if (rate[v*w+u] >= 2) sparse++;
    }
    if (active) groups++;
    if (sparse === 64) sparseGroups++;
  }
  const [outsideWalk, full, half, quarter] = counts;
  const walks = full + half + quarter;
  if (full !== Object.values(reasons).reduce((a,b) => a+b, 0) ||
      candidates !== half/2 + 3*quarter/4) throw Error('inconsistent mask counts');
  return { risk, stats: { outsideWalk, walks, hits, full, half, quarter, candidates,
    percent: walks ? +(100*candidates/walks).toFixed(2) : 0, hitCandidates, mixedCoverage, writingMissCandidates,
    nearWound, nearWoundCandidates, colourRisk, groups, sparseGroups, reasons } };
}

// Optional second decision after pilot rays. Even/even corners are always retained by
// every rate. Reject a whole cell if the four corners needed for bilinear interpolation
// disagree. Never read the RGB, hit or depth of a proposed omission.
export function pilotCheck({ width: w, height: h }, evidence, pixels, mask, tolerance = 0.06) {
  const rate = mask.rate.slice(), omit = mask.omit.slice(), reasons = { ...mask.reasons, pilot: 0 };
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const b = y*w+x;
    if (rate[b] < 2) continue;
    const corners = [b, b+2, b+2*w, b+2*w+2];
    const key = evidence[4*b+3] >> 6;
    let ok = x+2 < w && y+2 < h && corners.every(i =>
      rate[i] && (evidence[4*i+3] >> 6) === key && pixels[4*i+3] < 1);
    for (let c = 0; ok && c < 3; c++) {
      const values = corners.map(i => pixels[4*i+c]);
      ok = Math.max(...values) - Math.min(...values) <= tolerance;
    }
    if (ok) continue;
    for (const i of [b, b+1, b+w, b+w+1]) { rate[i] = 1; omit[i] = 0; }
    reasons.pilot += 4;
  }
  return { rate, omit, reasons, bilinear: true };
}
