// Moon Rider AR: hand tracking in a background worker.
//
// Runs MediaPipe Hand Landmarker away from the page's main thread, so drawing the game never
// has to wait for the tracker. The page sends camera frames (ImageBitmap) and gets back the
// hand landmarks for each frame. One worker = one delegate (CPU or graphics chip); the page
// compares delegates by starting fresh workers, because a running tracker can't switch.
//
// Messages in:  {type:'init', bundleUrl, wasmUrl, modelUrl, delegates:['GPU','CPU']}
//               {type:'frame', bitmap, ts}
//               {type:'close'}
// Messages out: {type:'ready', delegate} | {type:'error', message}
//               every frame gets exactly one of:
//               {type:'result', landmarks, handedness, ms} | {type:'skipped'} | {type:'frameError', message}

let landmarker = null;
let lastTs = 0;

function errText (err) {
  return String((err && err.message) || err).slice(0, 300);
}

async function init (msg) {
  const vision = await import(msg.bundleUrl);
  // true = the ES-module build of the wasm loader (module workers can't use importScripts).
  const fileset = await vision.FilesetResolver.forVisionTasks(msg.wasmUrl, true);
  let lastErr = null;
  for (const delegate of msg.delegates) {
    try {
      landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: msg.modelUrl, delegate: delegate },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.4
      });
      self.postMessage({ type: 'ready', delegate: delegate });
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('no delegate worked');
}

self.onmessage = function (evt) {
  const msg = evt.data;
  if (msg.type === 'init') {
    init(msg).catch(err => self.postMessage({ type: 'error', message: errText(err) }));
  } else if (msg.type === 'frame') {
    const bitmap = msg.bitmap;
    if (!landmarker) {
      bitmap.close();
      self.postMessage({ type: 'skipped' });
      return;
    }
    const ts = Math.max(Math.round(msg.ts), lastTs + 1); // timestamps must always increase
    lastTs = ts;
    const t0 = performance.now();
    let res = null;
    try {
      res = landmarker.detectForVideo(bitmap, ts);
    } catch (err) {
      bitmap.close();
      self.postMessage({ type: 'frameError', message: errText(err) });
      return;
    }
    bitmap.close();
    const hd = res ? (res.handedness || res.handednesses || []) : [];
    self.postMessage({
      type: 'result',
      landmarks: res ? res.landmarks : [],
      handedness: hd.map(h => (h && h[0] ? h[0].categoryName : 'Right')),
      ms: performance.now() - t0
    });
  } else if (msg.type === 'close') {
    if (landmarker) { try { landmarker.close(); } catch (e) { /* ignore */ } }
    landmarker = null;
  }
};
