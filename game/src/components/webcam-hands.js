/**
 * Webcam hand tracking for Moon Rider.
 *
 * Uses MediaPipe Hands (runs locally in the browser, files in vendor/mediapipe-hands/)
 * to find your hands in the webcam image, then moves Moon Rider's own #leftHand /
 * #rightHand entities (sabers in Classic mode, fists in Punch mode) to where your
 * hands appear on screen. Moon Rider's normal collision code then does the hitting.
 *
 * - The webcam image is shown mirrored behind the game (AR-style). Press B or the
 *   on-screen button to switch to the original space background.
 * - Menus: hold a hand still over a button for about 1 second to click it
 *   (or just use the mouse).
 *
 * URL options:
 *   ?webcam=false   original Moon Rider (no webcam)
 *   ?reach=1.3      amplify hand movement (default 1.15). Bigger = less arm movement needed.
 *   ?full=true      slower but more accurate hand model (default is the fast "lite" model)
 *   (default)       newer MediaPipe Hand Landmarker in a background worker, so the game draws at
 *                   full speed while tracking; falls back to the classic tracker if it can't start
 *   ?tracker=classic the original MediaPipe Hands tracker on the page's main thread
 *   ?lead=60        extra prediction in ms on top of the measured delay (default 60; 0 = none)
 *   ?delegate=gpu   run the background tracker on the graphics chip (default: picks the faster
 *   ?delegate=cpu   of CPU / graphics chip automatically on the first frames)
 *   ?space=true     start with the space background instead of the camera
 *   ?camera=back    use the back camera (default on phones/tablets) and hit with fingertips
 *   ?camera=front   use the front/laptop webcam (default on laptops) and hit with your palms
 *
 * Back camera ("phone on a stand"): stand behind the phone, watch the screen and reach your
 * hands in front of the back camera. The picture is not mirrored, your left index fingertip
 * hits pink beats and your right index fingertip hits blue beats.
 */
const getParam = AFRAME.utils.getUrlParameter;
const WEBCAM = getParam('webcam') !== 'false';
const IS_MOBILE = AFRAME.utils.device.isMobile() || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const START_FACING = getParam('camera') === 'back' || getParam('camera') === 'front'
  ? getParam('camera') : (IS_MOBILE ? 'back' : 'front');
const ASSET_PATH = 'vendor/mediapipe-hands/';
// Newer MediaPipe tracker ("Hand Landmarker", MediaPipe Tasks) running in a background worker
// (vendor/mediapipe-tasks/hand-worker.mjs), so drawing the game never waits for hand tracking.
// Uses Google's lite hand model (bundled, no download). If it cannot start, the game falls back
// to the classic tracker above.
const TASKS_PATH = 'vendor/mediapipe-tasks/';
const TASKS_MODEL = 'hand_landmarker_lite.task';
const TRACKER_PARAM = getParam('tracker'); // 'new' | 'classic'
const USE_TASKS = TRACKER_PARAM !== 'classic'; // default: background tracker
// The background tracker can run on the CPU or the graphics chip. The first time on a computer
// the game times both (each in a fresh worker) and remembers the faster one.
// ?delegate=cpu or ?delegate=gpu fixes the choice; ?delegate=auto re-tests.
const DELEGATE_PARAM = (getParam('delegate') || '').toUpperCase();
const PICK_KEY = 'moonriderTrackerDelegate';
const PICK_WARMUP = 8;      // first results of a new worker are slower: not timed
const PICK_FRAMES = 30;     // results timed per delegate
const PICK_QUICK = 5;       // stop timing early if clearly too slow:
const PICK_TOO_SLOW_MS = 80;
const TASKS_INPUT_WIDTH = 480;  // pictures sent to the tracker are scaled to this width
const TASKS_MAX_IN_FLIGHT = 2;  // next picture is prepared while the tracker works on the last one
const REACH = parseFloat(getParam('reach')) || 1.15;
const HAND_DEPTH = { classic: 0.75, punch: 0.8, ride: 0.8 }; // metres in front of the camera
// Sword mode on a flat screen: the blade stands up out of your hand (leaning into the scene)
// and tilts with your hand, instead of pointing at the horizon like in VR.
const SABER_PITCH = THREE.Math.degToRad(62);    // 90 = straight up, 0 = straight into the screen
const SABER_ROLL_MAX = THREE.Math.degToRad(75); // how far the blade can tilt sideways
const SABER_SCALE = 0.62;                       // smaller blade so it doesn't cover the notes
const ANGLE_SMOOTHING = 0.45;                   // 0..1, higher = blade follows hand tilt faster
// Sword mode: the tracker updates ~30x a second, but the screen draws 60+ times. The blade glides
// between tracker updates (a long blade makes every small jump very visible at its tip).
const SABER_GLIDE_S = 0.028;      // position smoothing time constant (seconds)
const SABER_TILT_GLIDE_S = 0.05;  // tilt smoothing time constant (seconds)
const LOST_TIMEOUT = 300; // ms without tracking before a hand is hidden
// Responsiveness: One-Euro filter (steady when still, instant when moving fast) + prediction.
const FILTER_MIN_CUTOFF = 1.5; // Hz, lower = steadier when the hand is still
const FILTER_BETA = 40;        // higher = less lag on fast movement
const LATENCY_S = 0.06;        // classic tracker: camera + tracking delay we predict ahead to cover
// Background tracker: each picture's real age is measured from the moment the webcam captured it
// (requestVideoFrameCallback), so prediction covers exactly the delay of that picture, plus:
const DISPLAY_LATENCY_S = 0.02; // time until the drawn frame reaches the screen
// Extra prediction on top of the measured delay (webcam delay the capture time doesn't include).
// 60 ms felt best in play testing; ?lead=ms changes it (e.g. ?lead=40, ?lead=0).
const DEFAULT_LEAD_MS = 60;
const LEAD_PARAM = parseFloat(getParam('lead'));
const EXTRA_LEAD_S = Math.min(0.12, Math.max(-0.06, (isFinite(LEAD_PARAM) ? LEAD_PARAM : DEFAULT_LEAD_MS) / 1000));
const PREDICT_MAX_S = 0.25;    // never predict further ahead than this
const PREDICT_MAX_DIST = 0.15; // max prediction jump (fraction of the camera image)
const PLAY_CAMERA_Z = 0.5;     // Moon Rider's normal camera position
// Step back in the menu so the whole menu fits (less on phones, where the screen is small).
const MENU_CAMERA_Z = parseFloat(getParam('menuzoom')) || (IS_MOBILE ? 1.35 : 1.6);
const DWELL_MS = 1100; // hover time to click a menu button with your hand
const CLICK_COOLDOWN_MS = 1400;
const PALM_POINTS = [0, 5, 9, 13, 17];
const INDEX_TIP = 8;
const HIDE_IN_CAMERA_MODE = [
  '#stage', '#curve', '#tunnelsContainer', '#platform', '#platformShadow', '#tube', '#sideGlows'
];

// Big see-through glow layers of the space background. Each covers most of the screen, so on
// integrated graphics they cost a lot (every pixel is drawn several times) for little visual gain.
// They are switched off automatically if the game can't keep 45 fps in a song (?lite=true forces it,
// ?lite=false never switches them off). Resolution is never lowered.
const LITE_FX = ['#backglow', '#auroras', '#rings', '.stars'];
const LITE_PARAM = getParam('lite');
const LITE_FPS = 45;
const LITE_AFTER_S = 3;

window.MOONRIDER_WEBCAM = WEBCAM;

AFRAME.registerSystem('webcam-hands', {
  init: function () {
    if (!WEBCAM) { return; }
    this.hands = { left: this.newHand(), right: this.newHand() };
    this.facing = START_FACING;
    this.background = getParam('space') === 'true' ? 'space'
      : (safeGet('moonriderWebcamBg') || 'camera');
    this.lastRealMouse = -1e9;
    this.air = { x: 0, y: 0, has: false, dwellEl: null, dwellStart: 0, cooldownUntil: 0 };
    this.tmpV = new THREE.Vector3();
    this.processFrame = this.processFrame.bind(this);
    this.onVideoFrame = this.onVideoFrame.bind(this);

    this.buildDom();
    this.startCamera();
    this.loadTracker();

    window.addEventListener('mousemove', evt => {
      if (evt.isTrusted) { this.lastRealMouse = performance.now(); }
    });
    document.addEventListener('keydown', evt => {
      if (evt.key === 'b' || evt.key === 'B') { this.toggleBackground(); }
    });

    if (this.el.hasLoaded) { this.setupScene(); } else {
      this.el.addEventListener('loaded', () => this.setupScene());
    }
  },

  newHand: function () {
    return {
      x: 0.5, y: 0.5, vx: 0, vy: 0, angle: 0, seen: -1e9, sampleT: 0,
      filterX: new OneEuroFilter(FILTER_MIN_CUTOFF, FILTER_BETA, 1.0),
      filterY: new OneEuroFilter(FILTER_MIN_CUTOFF, FILTER_BETA, 1.0)
    };
  },

  // ---------------------------------------------------------------- DOM: video + status panel
  buildDom: function () {
    const style = document.createElement('style');
    style.textContent = `
      #webcamVideo { position: fixed; inset: 0; width: 100vw; height: 100vh; object-fit: cover;
        transform: scaleX(-1); z-index: -1; background: #000; }
      body.webcam-back #webcamVideo { transform: none; }
      body.webcam-space #webcamVideo { inset: auto 16px 16px auto; width: 240px; height: 135px;
        z-index: 20; border: 2px solid #6ff9ea; border-radius: 10px; }
      body.webcam-on { background: transparent !important; }
      body.webcam-on #subscribeForm { display: none !important; }
      #vrButton { display: none !important; }
      #webcamPanel { position: fixed; top: 12px; left: 12px; z-index: 30; font: 13px/1.5 monospace;
        color: #fff; background: rgba(10, 4, 32, 0.72); border: 1px solid rgba(111, 249, 234, 0.5);
        border-radius: 10px; padding: 8px 12px; max-width: 360px; pointer-events: auto; }
      #webcamPanel b { color: #6ff9ea; }
      #webcamPanel .ok { color: #8dffb0; } #webcamPanel .no { color: #ff9a9a; }
      #webcamPanel button { font: inherit; color: #14052e; background: #6ff9ea; border: 0;
        border-radius: 6px; padding: 3px 8px; margin-top: 4px; cursor: pointer; }
      #webcamPanel .tip { color: #c9c3e6; font-size: 12px; }
      @media (max-width: 900px), (max-height: 500px) {
        #webcamPanel { font-size: 10px; line-height: 1.35; padding: 5px 8px; top: 6px; left: 6px; max-width: 260px; }
        #webcamPanel .tip { font-size: 9px; }
        #webcamPanel button { padding: 2px 6px; }
        body.webcam-space #webcamVideo { width: 150px; height: 90px; inset: auto 8px 8px auto; }
      }
      #webcamPanel.compact { opacity: 0.75; padding: 4px 8px; font-size: 11px; }
      #webcamPanel.compact .full { display: none; }
      #webcamMessage { position: fixed; inset: 0; z-index: 40; display: none; align-items: center;
        justify-content: center; background: rgba(0, 0, 0, 0.85); color: #fff; font: 18px/1.6 sans-serif;
        text-align: center; padding: 30px; }
      #airCursor { position: fixed; z-index: 35; width: 46px; height: 46px; margin: -23px 0 0 -23px;
        border-radius: 50%; pointer-events: none; display: none;
        background: conic-gradient(#fff568 var(--p, 0%), rgba(255, 255, 255, 0.15) 0);
        -webkit-mask: radial-gradient(circle, transparent 14px, #000 15px);
        mask: radial-gradient(circle, transparent 14px, #000 15px); }
      #airCursorDot { position: fixed; z-index: 36; width: 12px; height: 12px; margin: -6px 0 0 -6px;
        border-radius: 50%; background: #fff568; box-shadow: 0 0 10px #fff568; pointer-events: none; display: none; }
    `;
    document.head.appendChild(style);

    this.video = document.createElement('video');
    this.video.id = 'webcamVideo';
    this.video.autoplay = true;
    this.video.muted = true;
    this.video.playsInline = true;
    document.body.appendChild(this.video);

    this.panel = document.createElement('div');
    this.panel.id = 'webcamPanel';
    this.panel.innerHTML =
      '<div><b>WEBCAM MODE</b> · Camera: <span id="wcCam" class="no">starting…</span></div>' +
      '<div>Tracker: <span id="wcTracker" class="no">loading…</span> <span id="wcFps"></span>' +
      ' · Game: <span id="wcGameFps">–</span><span id="wcLite"></span></div>' +
      '<div>Left hand: <span id="wcLeft" class="no">✗</span> · Right hand: <span id="wcRight" class="no">✗</span></div>' +
      '<div class="full"><button id="wcBg">Background: camera (B)</button> ' +
      '<button id="wcCamSwitch">Camera: front (C)</button></div>' +
      '<div class="tip full">Hover a hand over a menu button for 1 s to click. Esc = pause.</div>';
    document.body.appendChild(this.panel);
    this.panel.querySelector('#wcBg').addEventListener('click', evt => {
      evt.stopPropagation();
      this.toggleBackground();
    });
    this.panel.querySelector('#wcCamSwitch').addEventListener('click', evt => {
      evt.stopPropagation();
      this.switchCamera();
    });
    document.addEventListener('keydown', evt => {
      if (evt.key === 'c' || evt.key === 'C') { this.switchCamera(); }
    });
    this.applyFacingClass();

    this.message = document.createElement('div');
    this.message.id = 'webcamMessage';
    document.body.appendChild(this.message);

    this.airRing = document.createElement('div');
    this.airRing.id = 'airCursor';
    this.airDot = document.createElement('div');
    this.airDot.id = 'airCursorDot';
    document.body.appendChild(this.airRing);
    document.body.appendChild(this.airDot);

    document.body.classList.add('webcam-on');
    this.applyBackgroundClass();
  },

  setStatus: function (id, text, ok) {
    const el = document.getElementById(id);
    if (!el) { return; }
    el.textContent = text;
    el.className = ok ? 'ok' : 'no';
  },

  showMessage: function (html) {
    this.message.innerHTML = '<div>' + html + '</div>';
    this.message.style.display = 'flex';
  },

  // ---------------------------------------------------------------- camera + tracker
  startCamera: function () {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.setStatus('wcCam', 'not supported', false);
      this.showMessage('This browser cannot use the webcam.<br>Please open the game in <b>Google Chrome</b> or <b>Microsoft Edge</b> at <b>http://localhost:3000</b>.');
      return;
    }
    navigator.mediaDevices.getUserMedia({
      audio: false,
      // 640x480 is plenty for hand tracking and keeps the tracker fast during songs.
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
        // Ask for 60 pictures a second: 60 fps webcams halve the hand delay; others give 30.
        frameRate: { ideal: 60 },
        facingMode: { ideal: this.facing === 'back' ? 'environment' : 'user' }
      }
    }).then(stream => {
      this.stream = stream;
      this.video.srcObject = stream;
      return this.video.play();
    }).then(() => {
      const track = this.stream.getVideoTracks()[0];
      const set = track && track.getSettings ? track.getSettings() : {};
      this.cameraFps = Math.round(set.frameRate || 0);
      this.setStatus('wcCam', 'on (' + this.facing + (this.cameraFps ? ', ' + this.cameraFps + ' fps' : '') + ')', true);
      if (!this.frameLoopStarted) {
        this.frameLoopStarted = true;
        requestAnimationFrame(this.processFrame);
      }
      // Background tracker: send each camera picture the moment it arrives, with its capture time.
      if (!this.videoFrameLoop && 'requestVideoFrameCallback' in this.video) {
        this.videoFrameLoop = true;
        this.video.requestVideoFrameCallback(this.onVideoFrame);
      }
    }).catch(err => {
      console.error('[webcam-hands] camera error', err);
      this.setStatus('wcCam', 'blocked', false);
      const name = err && err.name;
      let why = 'The webcam could not be started (' + (name || err) + ').';
      if (name === 'NotAllowedError') {
        why = 'Camera permission was <b>blocked</b>.<br>Click the camera icon 📷 in the address bar, choose <b>Allow</b>, then reload the page.';
      } else if (name === 'NotReadableError') {
        why = 'The webcam is being used by another app (Zoom, Teams, Camera app…).<br>Close that app and reload this page.';
      } else if (name === 'NotFoundError') {
        why = 'No webcam was found. Connect a webcam and reload this page.';
      }
      const tip = IS_MOBILE
        ? 'On a phone the game must be opened with the <b>https://</b> address shown in the black window on the laptop.'
        : 'Tip: open the game at http://localhost:3000 (not the IP address).';
      this.showMessage(why + '<br><br><small>' + tip + '</small>');
    });
  },

  loadTracker: function () {
    if (USE_TASKS && !this.tasksFailed) {
      this.loadTasksTracker();
      return;
    }
    this.trackerKind = 'classic';
    const script = document.createElement('script');
    script.src = ASSET_PATH + 'hands.js';
    script.onload = () => this.createTracker();
    script.onerror = () => this.setStatus('wcTracker', 'files missing', false);
    document.head.appendChild(script);
  },

  // ---- Newer tracker: MediaPipe Tasks Hand Landmarker in a background worker
  loadTasksTracker: function () {
    if (!this.pick) { this.pick = this.makePickPlan(); }
    this.startTasksWorker(this.pick.current);
  },

  // Which delegate(s) to use: fixed by URL, remembered from an earlier test, or test both.
  makePickPlan: function () {
    if (DELEGATE_PARAM === 'CPU' || DELEGATE_PARAM === 'GPU') {
      return { current: DELEGATE_PARAM, queue: [], testing: false, results: {} };
    }
    const saved = DELEGATE_PARAM === 'AUTO' ? null : safeGet(PICK_KEY);
    if (saved === 'CPU' || saved === 'GPU') {
      return { current: saved, queue: [], testing: false, results: {} };
    }
    return { current: 'GPU', queue: ['CPU'], testing: true, results: {} };
  },

  startTasksWorker: function (delegate) {
    this.trackerKind = 'new';
    this.trackerReady = false;
    this.busy = false;
    this.setStatus('wcTracker', 'loading new tracker…', false);
    const abs = path => new URL(path, window.location.href).href;
    let worker;
    try {
      worker = new Worker(abs(TASKS_PATH + 'hand-worker.mjs'), { type: 'module' });
    } catch (err) {
      this.tasksFallback(err);
      return;
    }
    this.tracker = worker;
    worker.onmessage = evt => this.onWorkerMessage(worker, evt.data);
    worker.onerror = evt => {
      if (this.tracker !== worker) { return; }
      this.tasksFallback(evt.message || 'worker error');
    };
    worker.postMessage({
      type: 'init',
      bundleUrl: abs(TASKS_PATH + 'vision_bundle.mjs'),
      wasmUrl: abs(TASKS_PATH + 'wasm'),
      modelUrl: abs(TASKS_PATH + TASKS_MODEL),
      // While testing, only the delegate being tested; otherwise fall back to the other one.
      delegates: this.pick.testing ? [delegate] : [delegate, delegate === 'GPU' ? 'CPU' : 'GPU']
    });
    this.inFlight = 0;
    this.pickCount = 0;
    this.pickSum = 0;
    this.pickFpsSum = 0;
  },

  onWorkerMessage: function (worker, msg) {
    if (this.tracker !== worker) { return; } // an old worker that was replaced
    if (msg.type === 'ready') {
      this.tasksDelegate = msg.delegate;
      this.trackerReady = true;
      this.inFlight = 0;
      this.busy = false;
      this.lastResultAt = performance.now();
      this.setStatus('wcTracker', 'ready · new ' + msg.delegate + (this.pick.testing ? ' (testing…)' : ''), true);
    } else if (msg.type === 'error') {
      if (this.pick && this.pick.testing) {
        // This delegate doesn't work here: count it as failed and test the next one.
        this.pick.results[this.pick.current] = { ms: Infinity, fps: 0 };
        this.nextPick();
        return;
      }
      this.tasksFallback(msg.message);
    } else if (msg.type === 'skipped' || msg.type === 'frameError') {
      this.frameDone();
      if (msg.type === 'frameError') { console.warn('[webcam-hands] new tracker frame error', msg.message); }
    } else if (msg.type === 'result') {
      this.frameDone();
      this.tasksMs = this.tasksMs ? this.tasksMs * 0.8 + msg.ms * 0.2 : msg.ms;
      if (this.pick && this.pick.testing) { this.recordPick(msg.ms); }
      const mirror = this.facing === 'front'; // the front camera picture is shown mirrored
      const out = { multiHandLandmarks: [], multiHandedness: [] };
      const lms = msg.landmarks || [];
      for (let i = 0; i < lms.length; i++) {
        out.multiHandLandmarks.push(mirror ? lms[i].map(p => ({ x: 1 - p.x, y: p.y, z: p.z })) : lms[i]);
        // Labels already describe the player's own hands for an unmirrored camera picture.
        out.multiHandedness.push({ label: (msg.handedness && msg.handedness[i]) || 'Right' });
      }
      out.captureTime = msg.ts;
      const age = performance.now() - msg.ts;
      this.tasksDelay = this.tasksDelay ? this.tasksDelay * 0.85 + age * 0.15 : age;
      this.onResults(out);
    }
  },

  // Delegate test: time the tracker (and note the game fps) for this delegate.
  recordPick: function (ms) {
    this.pickCount++;
    if (this.pickCount <= PICK_WARMUP) { return; }
    this.pickSum += ms;
    this.pickFpsSum += this.lastGameFps || 0;
    const n = this.pickCount - PICK_WARMUP;
    const avg = this.pickSum / n;
    if (n < PICK_FRAMES && !(n >= PICK_QUICK && avg > PICK_TOO_SLOW_MS)) { return; }
    this.pick.results[this.pick.current] = { ms: avg, fps: this.pickFpsSum / n };
    this.nextPick();
  },

  // Test the next delegate, or settle on the best one and remember it.
  nextPick: function () {
    const pick = this.pick;
    let next;
    if (pick.queue.length) {
      next = pick.queue.shift();
    } else {
      // Fastest tracker wins, unless it makes the game itself draw noticeably slower.
      const r = pick.results;
      const ok = d => r[d] && isFinite(r[d].ms);
      let best = ok('CPU') ? 'CPU' : 'GPU';
      if (ok('CPU') && ok('GPU')) {
        const gpuFaster = r.GPU.ms < r.CPU.ms;
        const gpuSlowsGame = r.GPU.fps < r.CPU.fps * 0.85;
        best = gpuFaster && !gpuSlowsGame ? 'GPU' : 'CPU';
      }
      const fmt = d => d + ' ' + (ok(d) ? Math.round(r[d].ms) + ' ms (game ' + Math.round(r[d].fps) + ' fps)' : 'failed');
      console.log('[webcam-hands] tracker test: ' + fmt('GPU') + ', ' + fmt('CPU') + ' → using ' + best);
      pick.testing = false;
      safeSet(PICK_KEY, best);
      if (best === pick.current && this.trackerReady) {
        this.setStatus('wcTracker', 'ready · new ' + best, true);
        return;
      }
      next = best;
    }
    pick.current = next;
    // Fresh worker for the next delegate (a running tracker can't switch).
    const old = this.tracker;
    this.tracker = null;
    this.trackerReady = false;
    if (old && old.terminate) { old.terminate(); }
    this.startTasksWorker(next);
  },

  // One picture came back from the worker.
  frameDone: function () {
    this.inFlight = Math.max(0, (this.inFlight || 0) - 1);
    this.busy = this.inFlight >= TASKS_MAX_IN_FLIGHT;
    this.sendStart = performance.now(); // watchdog: the worker is still answering
  },

  // The newer tracker could not start: use the classic one.
  tasksFallback: function (why) {
    console.warn('[webcam-hands] new tracker unavailable, using the classic tracker:', why);
    const worker = this.tracker;
    this.tracker = null;
    if (worker && worker.terminate) { worker.terminate(); }
    this.tasksFailed = true;
    this.trackerReady = false;
    this.loadTracker();
  },

  // A new camera picture arrived (requestVideoFrameCallback).
  onVideoFrame: function (now, meta) {
    this.video.requestVideoFrameCallback(this.onVideoFrame);
    if (this.trackerKind !== 'new' || !this.trackerReady || !this.tracker || this.busy) { return; }
    // When the webcam took this picture (falls back to when it was handed to the page).
    let cap = meta && (meta.captureTime || meta.presentationTime);
    const tNow = performance.now();
    if (!cap || cap > tNow || tNow - cap > 500) { cap = tNow; }
    this.sendTasksFrame(this.video, tNow, cap);
  },

  // Sends the current camera frame to the worker (one frame at a time).
  sendTasksFrame: function (video, now, captureTime) {
    const worker = this.tracker;
    if (!this.inFlight) { this.sendStart = now; }
    this.inFlight = (this.inFlight || 0) + 1;
    this.busy = this.inFlight >= TASKS_MAX_IN_FLIGHT;
    // Smaller picture = less to copy and prepare; the tracker works on ~200 px crops anyway.
    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 480;
    const w = Math.min(vw, TASKS_INPUT_WIDTH);
    const h = Math.round(w * vh / vw);
    createImageBitmap(video, { resizeWidth: w, resizeHeight: h, resizeQuality: 'medium' }).then(bitmap => {
      if (this.tracker !== worker) { bitmap.close(); return; }
      worker.postMessage({ type: 'frame', bitmap: bitmap, ts: captureTime || now }, [bitmap]);
    }).catch(err => {
      if (this.tracker === worker) { this.frameDone(); }
      console.warn('[webcam-hands] frame grab failed', err);
    });
  },

  // Creates (or re-creates, after a stall) the MediaPipe hand tracker.
  createTracker: function () {
    if (this.trackerKind === 'new' && !this.tasksFailed) {
      this.loadTasksTracker();
      return;
    }
    {
      try {
        this.trackerReady = false;
        this.busy = false;
        this.lastResultAt = performance.now();
        this.tracker = new window.Hands({ locateFile: file => ASSET_PATH + file });
        this.tracker.setOptions({
          maxNumHands: 2,
          modelComplexity: getParam('full') === 'true' ? 1 : 0,
          minDetectionConfidence: 0.5,
          minTrackingConfidence: 0.4, // keep tracking through fast (blurry) movements
          selfieMode: this.facing === 'front' // front camera is shown mirrored, back camera is not
        });
        this.tracker.onResults(results => this.onResults(results));
        this.tracker.initialize().then(() => {
          this.trackerReady = true;
          this.lastResultAt = performance.now();
          this.setStatus('wcTracker', this.tasksFailed ? 'ready · classic (new failed)' : 'ready', true);
        }).catch(err => {
          console.error('[webcam-hands] tracker init failed', err);
          this.setStatus('wcTracker', 'failed', false);
        });
      } catch (err) {
        console.error('[webcam-hands] tracker error', err);
        this.setStatus('wcTracker', 'failed', false);
      }
    }
  },

  // How many pictures a second the game draws (shown next to the tracker speed).
  countGameFps: function (now) {
    this.gameFrames = (this.gameFrames || 0) + 1;
    if (!this.gameFpsStart) { this.gameFpsStart = now; }
    if (now - this.gameFpsStart >= 1000) {
      const fps = Math.round(this.gameFrames * 1000 / (now - this.gameFpsStart));
      this.lastGameFps = fps;
      if (!this.gameFpsEl) { this.gameFpsEl = document.getElementById('wcGameFps'); }
      if (this.gameFpsEl) {
        this.gameFpsEl.textContent = fps + ' fps';
        this.gameFpsEl.className = fps >= 50 ? 'ok' : (fps >= 30 ? '' : 'no');
      }
      this.gameFrames = 0;
      this.gameFpsStart = now;
      this.checkLiteFx(fps);
    }
  },

  // Switch the heavy glow layers off if the game is slow during a song (space background only;
  // the camera background already hides the whole space scene).
  checkLiteFx: function (fps) {
    if (this.liteFx || LITE_PARAM === 'false') { return; }
    const s = this.el.systems.state ? this.el.systems.state.state : {};
    if (LITE_PARAM === 'true') { this.setLiteFx(true); return; }
    if (!s.isPlaying || this.background !== 'space') { this.slowSeconds = 0; return; }
    this.slowSeconds = fps < LITE_FPS ? (this.slowSeconds || 0) + 1 : 0;
    if (this.slowSeconds >= LITE_AFTER_S) { this.setLiteFx(true); }
  },

  setLiteFx: function (on) {
    this.liteFx = on;
    for (const sel of LITE_FX) {
      document.querySelectorAll(sel).forEach(el => { if (el.object3D) { el.object3D.visible = !on; } });
    }
    const side = document.getElementById('sideGlows');
    if (side && on) { side.object3D.visible = false; }
    if (this.gameFpsEl && on) { this.gameFpsEl.title = 'Lite effects on'; }
    const lite = document.getElementById('wcLite');
    if (lite) { lite.textContent = on ? ' · lite effects' : ''; }
    console.log('[webcam-hands] lite effects ' + (on ? 'on' : 'off'));
  },

  // Throws away a stuck tracker and starts a fresh one.
  restartTracker: function (why) {
    if (this.restarting) { return; }
    this.restarting = true;
    console.warn('[webcam-hands] restarting hand tracker:', why);
    this.setStatus('wcTracker', 'restarting…', false);
    const old = this.tracker;
    this.tracker = null;
    this.trackerReady = false;
    const done = () => { this.restarting = false; this.createTracker(); };
    if (old && old.terminate) { old.terminate(); done(); return; } // background worker
    try {
      Promise.resolve(old && old.close()).catch(() => {}).then(done);
    } catch (e) { done(); }
  },

  // Keeps tracking alive during long songs: restarts the camera or the tracker if either stops.
  watchdog: function (now) {
    const since = now - (this.lastWatchdog || 0);
    if (since < 500) { return; }
    // The page was in the background (no animation frames): don't count that as a stall.
    if (since > 2000) { this.lastResultAt = now; this.sendStart = now; }
    this.lastWatchdog = now;
    const video = this.video;
    const track = this.stream && this.stream.getVideoTracks()[0];
    if (this.stream && (!track || track.readyState === 'ended')) {
      this.stream = null;
      this.setStatus('wcCam', 'reconnecting…', false);
      this.startCamera();
      return;
    }
    if (video.srcObject && video.paused) { video.play().catch(() => {}); }
    if (!this.trackerReady || this.restarting) { return; }
    // A frame sent to MediaPipe never came back.
    if (this.busy && now - this.sendStart > 2000) {
      this.restartTracker('frame stuck');
      return;
    }
    // Camera is running but the tracker has produced nothing for a while.
    if (now - this.lastResultAt > 4000 && video.readyState >= 2) {
      this.restartTracker('no results');
    }
  },

  processFrame: function () {
    requestAnimationFrame(this.processFrame);
    const now = performance.now();
    this.watchdog(now);
    const video = this.video;
    if (!this.trackerReady || !this.tracker || this.busy || video.readyState < 2) { return; }
    if (video.currentTime === this.lastVideoTime) { return; }
    this.lastVideoTime = video.currentTime;
    if (this.trackerKind === 'new') {
      // (With requestVideoFrameCallback, onVideoFrame sends the pictures instead.)
      if (!this.videoFrameLoop) { this.sendTasksFrame(video, now, now); }
      return;
    }
    this.busy = true;
    this.sendStart = now;
    const tracker = this.tracker;
    let p;
    try { p = tracker.send({ image: video }); } catch (err) { p = Promise.reject(err); }
    Promise.resolve(p)
      .catch(err => console.warn('[webcam-hands]', err))
      .then(() => { if (this.tracker === tracker) { this.busy = false; } });
  },

  // Called by MediaPipe with the hands it found in the latest frame.
  onResults: function (results) {
    this.lastResultAt = performance.now();
    try {
      this.handleResults(results);
    } catch (err) {
      console.warn('[webcam-hands] results error', err);
    }
  },

  handleResults: function (results) {
    const now = performance.now();
    this.trackedFrames = (this.trackedFrames || 0) + 1;
    if (!this.fpsStart) { this.fpsStart = now; }
    if (now - this.fpsStart > 1000) {
      const fps = Math.round(this.trackedFrames * 1000 / (now - this.fpsStart));
      const el = document.getElementById('wcFps');
      if (el) {
        el.textContent = '(' + fps + ' fps' +
          (this.trackerKind === 'new' && this.tasksMs ? ' · ' + Math.round(this.tasksMs) + ' ms' : '') +
          (this.trackerKind === 'new' && this.tasksDelay ? ' · delay ' + Math.round(this.tasksDelay) + ' ms' : '') + ')';
      }
      this.trackedFrames = 0;
      this.fpsStart = now;
    }
    const all = results.multiHandLandmarks || [];
    const info = results.multiHandedness || [];
    const found = [];
    for (let i = 0; i < all.length; i++) {
      const lm = all[i];
      let x = 0;
      let y = 0;
      if (this.facing === 'back') {
        // Back camera: hit with the index fingertip.
        x = lm[INDEX_TIP].x;
        y = lm[INDEX_TIP].y;
      } else {
        // Front webcam: use the centre of the palm.
        for (const p of PALM_POINTS) { x += lm[p].x; y += lm[p].y; }
        x /= PALM_POINTS.length;
        y /= PALM_POINTS.length;
      }
      // Angle of the hand in the image (wrist → middle knuckle), 0 = fingers pointing up.
      const angle = Math.atan2(lm[9].x - lm[0].x, lm[0].y - lm[9].y);
      // MediaPipe's left/right labels assume a mirrored (selfie) picture, so they are only
      // used with the front camera. With the back camera, the side of the screen decides.
      const label = this.facing === 'back'
        ? (x < 0.5 ? 'left' : 'right')
        : (info[i] && info[i].label === 'Left' ? 'left' : 'right');
      found.push({ x, y, angle, label });
    }
    this.assignHands(found, now, results.captureTime);
  },

  // Decide which detection is the player's left / right hand.
  assignHands: function (found, now, captureTime) {
    const hands = this.hands;
    if (found.length >= 2) {
      // Front camera (mirror) and back camera (your own view): your left hand is on the left.
      found.sort((a, b) => a.x - b.x);
      found[0].label = 'left';
      found[found.length - 1].label = 'right';
      found.length = 2;
    } else if (found.length === 1) {
      const f = found[0];
      const l = hands.left;
      const r = hands.right;
      const lRecent = now - l.seen < 500;
      const rRecent = now - r.seen < 500;
      if (lRecent && rRecent) {
        const dl = Math.hypot(f.x - l.x, f.y - l.y);
        const dr = Math.hypot(f.x - r.x, f.y - r.y);
        f.label = dl < dr ? 'left' : 'right';
      } else if (lRecent || rRecent) {
        // Stay with the hand we were already tracking unless it jumped across the screen.
        const prev = lRecent ? l : r;
        const prevLabel = lRecent ? 'left' : 'right';
        f.label = Math.hypot(f.x - prev.x, f.y - prev.y) < 0.25 ? prevLabel : (f.x < 0.5 ? 'left' : 'right');
      }
    }
    // Background tracker: time samples by when the webcam captured them (exact motion speed and age).
    const capMs = captureTime && captureTime <= now ? captureTime : now;
    const t = capMs / 1000;
    for (const f of found) {
      const h = hands[f.label];
      if (now - h.seen > LOST_TIMEOUT) {
        // Hand (re)appeared: start fresh, no stale velocity.
        h.filterX.reset();
        h.filterY.reset();
        h.vx = h.vy = 0;
        h.x = h.filterX.filter(f.x, t);
        h.y = h.filterY.filter(f.y, t);
      } else {
        const x = h.filterX.filter(f.x, t);
        const y = h.filterY.filter(f.y, t);
        const dt = t - h.sampleT;
        if (dt > 0.001) {
          h.vx = h.vx * 0.3 + ((x - h.x) / dt) * 0.7;
          h.vy = h.vy * 0.3 + ((y - h.y) / dt) * 0.7;
        }
        h.x = x;
        h.y = y;
      }
      h.sampleT = t;
      h.capT = capMs;
      h.measured = !!captureTime;
      if (now - h.seen > LOST_TIMEOUT) {
        h.angle = f.angle;
      } else {
        // Smooth the hand tilt (wrapping around ±180°) so the blade doesn't jitter.
        let da = f.angle - h.angle;
        if (da > Math.PI) { da -= Math.PI * 2; } else if (da < -Math.PI) { da += Math.PI * 2; }
        h.angle += da * ANGLE_SMOOTHING;
      }
      h.seen = now;
    }
  },

  // ---------------------------------------------------------------- scene setup
  setupScene: function () {
    const cameraEl = document.getElementById('camera');
    // The view must stay fixed so the game lines up with the webcam picture.
    cameraEl.setAttribute('look-controls', 'enabled', false);
    cameraEl.setAttribute('wasd-controls', 'acceleration', 0);
    this.handEls = {
      left: document.getElementById('leftHand'),
      right: document.getElementById('rightHand')
    };
    this.rigEl = document.getElementById('controllerRig');
    this.mouseCursor = document.getElementById('mouseCursor');
    this.hideEls = HIDE_IN_CAMERA_MODE.map(sel => document.querySelector(sel)).filter(Boolean);
    this.lasers = Array.from(document.querySelectorAll('.weapon .laser'));
    this.badges = {
      left: { el: document.getElementById('wcLeft'), ok: false },
      right: { el: document.getElementById('wcRight'), ok: false }
    };
    this.cameraEl = cameraEl;
    this.leaderboardEl = document.getElementById('leaderboard'); // hidden: leaderboard removed
    this.newsEl = document.getElementById('news'); // hidden: right-hand introduction panel removed
    this.platformEls = ['#platform', '#platformShadow'].map(sel => document.querySelector(sel)).filter(Boolean);
    this.markers = {};
    for (const side of ['left', 'right']) {
      this.handEls[side].object3D.position.set(0, -10, 0);
      // Bright ring on each hand so you can always see where your fists/sabers are.
      const marker = document.createElement('a-entity');
      marker.setAttribute('geometry', { primitive: 'torus', radius: 0.055, radiusTubular: 0.008, segmentsTubular: 36 });
      marker.setAttribute('material', { shader: 'flat', color: side === 'left' ? '#f971c3' : '#6ff9ea', transparent: true, opacity: 0.95, depthTest: false });
      const dot = document.createElement('a-entity');
      dot.setAttribute('geometry', { primitive: 'sphere', radius: 0.014 });
      dot.setAttribute('material', { shader: 'flat', color: '#ffffff', depthTest: false, transparent: true });
      marker.setAttribute('render-order', 'cursor');
      dot.setAttribute('render-order', 'cursor');
      marker.appendChild(dot);
      this.handEls[side].appendChild(marker);
      this.markers[side] = marker;
    }
    this.ready = true;
  },

  switchCamera: function () {
    this.facing = this.facing === 'back' ? 'front' : 'back';
    this.applyFacingClass();
    if (this.stream) { this.stream.getTracks().forEach(t => t.stop()); }
    this.setStatus('wcCam', 'switching…', false);
    if (this.tracker) { this.tracker.setOptions({ selfieMode: this.facing === 'front' }); }
    for (const side of ['left', 'right']) { this.hands[side].seen = -1e9; }
    this.startCamera();
  },

  applyFacingClass: function () {
    document.body.classList.toggle('webcam-back', this.facing === 'back');
    const btn = document.getElementById('wcCamSwitch');
    if (btn) { btn.textContent = 'Camera: ' + this.facing + ' (C)'; }
    const tip = this.panel && this.panel.querySelector('.tip');
    if (tip) {
      tip.textContent = this.facing === 'back'
        ? 'Reach in front of the back camera: left fingertip = pink, right fingertip = blue. Hover a fingertip on a button for 1 s (or tap it).'
        : 'Hover a hand over a menu button for 1 s to click. Esc = pause.';
    }
  },

  toggleBackground: function () {
    this.background = this.background === 'camera' ? 'space' : 'camera';
    safeSet('moonriderWebcamBg', this.background);
    this.applyBackgroundClass();
  },

  applyBackgroundClass: function () {
    document.body.classList.toggle('webcam-space', this.background === 'space');
    const btn = document.getElementById('wcBg');
    if (btn) { btn.textContent = 'Background: ' + this.background + ' (B)'; }
    if (this.hideEls && this.background === 'space') {
      // Give the scenery back its normal visibility (same rules as the game's own bindings).
      const s = this.el.systems.state ? this.el.systems.state.state : {};
      const rules = {
        tunnelsContainer: s.isPlaying || s.isPaused,
        tube: !!s.isPlaying,
        sideGlows: (s.isPlaying || s.isPaused) && !this.liteFx
      };
      for (const el of this.hideEls) {
        el.object3D.visible = el.id in rules ? !!rules[el.id] : true;
      }
    }
  },

  // ---------------------------------------------------------------- per frame
  tick: function () {
    if (!WEBCAM || !this.ready) { return; }
    const now = performance.now();
    this.countGameFps(now);
    const state = this.el.systems.state ? this.el.systems.state.state : {};
    const mode = state.gameMode || 'classic';
    const camera = this.el.camera;
    if (!camera) { return; }

    const inSong = !!(state.isPlaying || state.isPaused);

    // Step the view back in the menus so everything fits; normal position during songs.
    const camObj = this.cameraEl.object3D;
    const targetZ = inSong ? PLAY_CAMERA_Z : MENU_CAMERA_Z;
    const dz = targetZ - camObj.position.z;
    camObj.position.z = Math.abs(dz) < 0.005 ? targetZ : camObj.position.z + dz * 0.12;

    // Camera background: hide the space scenery every frame (state bindings may turn it back on).
    if (this.background === 'camera') {
      for (const el of this.hideEls) { el.object3D.visible = false; }
    } else {
      // Space background: the floor platform would block the view from the stepped-back menu camera.
      for (const el of this.platformEls) { el.object3D.visible = inSong; }
    }
    for (const laser of this.lasers) { laser.object3D.visible = false; }
    if (this.leaderboardEl) { this.leaderboardEl.object3D.visible = false; }
    if (this.newsEl) { this.newsEl.object3D.visible = false; }

    // Refresh the camera's and hand-rig's world matrices together (the rig moves along the
    // road every frame), so camera space → hand space is converted consistently.
    camera.updateWorldMatrix(true, false);
    this.rigEl.object3D.updateWorldMatrix(true, false);
    const frameDt = Math.min(0.1, Math.max(0.001, (now - (this.lastTickAt || now)) / 1000));
    this.lastTickAt = now;
    const tanV = Math.tan(THREE.Math.degToRad(camera.fov) / 2);
    const tanH = tanV * camera.aspect;
    const depth = HAND_DEPTH[mode] || 0.8;

    for (const side of ['left', 'right']) {
      const h = this.hands[side];
      const el = this.handEls[side];
      const fresh = now - h.seen < LOST_TIMEOUT;
      const badge = this.badges[side];
      if (badge.ok !== fresh) {
        badge.ok = fresh;
        badge.el.className = fresh ? 'ok' : 'no';
        badge.el.textContent = fresh ? '✓' : '✗';
      }

      if (!fresh) {
        // Park the hand far away so it can't hit anything.
        el.object3D.position.set(side === 'left' ? -0.3 : 0.3, -10, 0);
        el.object3D.visible = false;
        h.glide = false;
        continue;
      }

      // Predict slightly ahead (camera + tracking delay) so fast moves don't feel late.
      // (Sword mode looks a little further ahead to make up for the blade's glide smoothing.)
      // Background tracker: the sample's real age (since the webcam took the picture) + screen delay.
      const age = h.measured ? (now - h.capT) / 1000 + DISPLAY_LATENCY_S : (now - h.seen) / 1000 + LATENCY_S;
      const ahead = Math.max(0, Math.min(age + EXTRA_LEAD_S + (mode === 'classic' ? SABER_GLIDE_S : 0), PREDICT_MAX_S));
      const px = h.x + clamp(h.vx * ahead, -PREDICT_MAX_DIST, PREDICT_MAX_DIST);
      const py = h.y + clamp(h.vy * ahead, -PREDICT_MAX_DIST, PREDICT_MAX_DIST);
      const ndc = this.toNdc(px, py);
      let nx = ndc.x;
      let ny = ndc.y;
      let tilt = h.angle;
      if (mode === 'classic') {
        if (!h.glide) {
          h.glide = true;
          h.gx = nx; h.gy = ny; h.ga = tilt;
        } else {
          const k = 1 - Math.exp(-frameDt / SABER_GLIDE_S);
          const ka = 1 - Math.exp(-frameDt / SABER_TILT_GLIDE_S);
          h.gx += (nx - h.gx) * k;
          h.gy += (ny - h.gy) * k;
          let da = tilt - h.ga;
          if (da > Math.PI) { da -= Math.PI * 2; } else if (da < -Math.PI) { da += Math.PI * 2; }
          h.ga += da * ka;
        }
        nx = h.gx; ny = h.gy; tilt = h.ga;
      } else {
        h.glide = false;
      }
      // Point on the camera ray, `depth` metres in front of the camera.
      const p = this.tmpV.set(nx * tanH * depth, ny * tanV * depth, -depth);
      camera.localToWorld(p);
      this.rigEl.object3D.worldToLocal(p);

      el.object3D.position.copy(p);
      const marker = this.markers[side];
      if (mode === 'classic') {
        // Blade stands up from the hand and rolls with the hand's tilt (screen-facing axis).
        const roll = clamp(-tilt, -SABER_ROLL_MAX, SABER_ROLL_MAX);
        el.object3D.rotation.set(SABER_PITCH, 0, roll, 'ZXY');
        el.object3D.scale.setScalar(SABER_SCALE);
        marker.object3D.scale.setScalar(1 / SABER_SCALE);
        marker.object3D.rotation.set(-SABER_PITCH, 0, 0); // keep the ring facing the camera
      } else {
        el.object3D.rotation.set(0, 0, 0, 'XYZ');
        el.object3D.scale.setScalar(1);
        marker.object3D.scale.setScalar(1);
        marker.object3D.rotation.set(0, 0, 0);
      }
      el.object3D.visible = true;
      marker.object3D.visible = inSong && mode !== 'ride';
      const color = side === 'left' ? state.colorPrimary : state.colorSecondary;
      if (color && color !== marker.dataset.color) {
        marker.dataset.color = color;
        marker.setAttribute('material', 'color', color);
      }
    }

    const compact = !!state.isPlaying && !state.isPaused;
    if (compact !== this.compact) {
      this.compact = compact;
      this.panel.classList.toggle('compact', compact);
    }

    this.updateAirCursor(now, state);
  },

  // Normalised (mirrored) image coords → normalised device coords of the game canvas,
  // matching the object-fit: cover video on screen, plus the "reach" boost.
  toNdc: function (u, v) {
    const vw = this.video.videoWidth || 1280;
    const vh = this.video.videoHeight || 720;
    const sw = window.innerWidth;
    const sh = window.innerHeight;
    const scale = Math.max(sw / vw, sh / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    const sx = (sw - dw) / 2 + u * dw;
    const sy = (sh - dh) / 2 + v * dh;
    let x = (sx / sw) * 2 - 1;
    let y = -((sy / sh) * 2 - 1);
    x = clamp(x * REACH, -1.05, 1.05);
    y = clamp((y + 0.1) * REACH - 0.1, -1.05, 1.05);
    return { x, y };
  },

  // ---------------------------------------------------------------- hands-free menu clicking
  updateAirCursor: function (now, state) {
    const menuOpen = !state.isPlaying || state.isPaused;
    const usingMouse = now - this.lastRealMouse < 3000;
    const hand = now - this.hands.right.seen < LOST_TIMEOUT ? this.hands.right
      : now - this.hands.left.seen < LOST_TIMEOUT ? this.hands.left : null;
    const air = this.air;

    if (!menuOpen || usingMouse || !hand) {
      this.airRing.style.display = this.airDot.style.display = 'none';
      air.has = false;
      air.dwellEl = null;
      return;
    }

    const ndc = this.toNdc(hand.x, hand.y);
    const sx = (ndc.x + 1) / 2 * window.innerWidth;
    const sy = (1 - ndc.y) / 2 * window.innerHeight;
    if (!air.has) { air.x = sx; air.y = sy; air.has = true; }
    air.x += (sx - air.x) * 0.35;
    air.y += (sy - air.y) * 0.35;

    const canvas = this.el.canvas;
    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: air.x, clientY: air.y, bubbles: true }));

    this.airDot.style.display = 'block';
    this.airDot.style.left = air.x + 'px';
    this.airDot.style.top = air.y + 'px';

    const cursor = this.mouseCursor.components.cursor;
    const target = cursor && cursor.intersectedEl;
    if (!target || now < air.cooldownUntil) {
      air.dwellEl = null;
      this.airRing.style.display = 'none';
      return;
    }
    if (target !== air.dwellEl) {
      air.dwellEl = target;
      air.dwellStart = now;
    }
    const progress = (now - air.dwellStart) / DWELL_MS;
    this.airRing.style.display = 'block';
    this.airRing.style.left = air.x + 'px';
    this.airRing.style.top = air.y + 'px';
    this.airRing.style.setProperty('--p', Math.min(100, progress * 100) + '%');

    if (progress >= 1) {
      const opts = { clientX: air.x, clientY: air.y, bubbles: true };
      canvas.dispatchEvent(new MouseEvent('mousedown', opts));
      canvas.dispatchEvent(new MouseEvent('mouseup', opts));
      air.dwellEl = null;
      air.cooldownUntil = now + CLICK_COOLDOWN_MS;
      this.airRing.style.display = 'none';
    }
  }
});

/**
 * One-Euro filter (Casiez et al. 2012): adaptive low-pass filter. Smooths jitter when the
 * hand is still, and lets fast movements through with almost no lag.
 */
function OneEuroFilter (minCutoff, beta, dCutoff) {
  this.minCutoff = minCutoff;
  this.beta = beta;
  this.dCutoff = dCutoff;
  this.reset();
}
OneEuroFilter.prototype.reset = function () {
  this.xPrev = null;
  this.dxPrev = 0;
  this.tPrev = 0;
};
OneEuroFilter.prototype.alpha = function (cutoff, dt) {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
};
OneEuroFilter.prototype.filter = function (x, t) {
  if (this.xPrev === null) {
    this.xPrev = x;
    this.tPrev = t;
    return x;
  }
  const dt = Math.max(t - this.tPrev, 1e-3);
  const dx = (x - this.xPrev) / dt;
  const aD = this.alpha(this.dCutoff, dt);
  const dxHat = aD * dx + (1 - aD) * this.dxPrev;
  const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
  const a = this.alpha(cutoff, dt);
  const xHat = a * x + (1 - a) * this.xPrev;
  this.xPrev = xHat;
  this.dxPrev = dxHat;
  this.tPrev = t;
  return xHat;
};

function clamp (v, min, max) { return Math.min(max, Math.max(min, v)); }
function safeGet (key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
function safeSet (key, val) { try { localStorage.setItem(key, val); } catch (e) { /* ignore */ } }
