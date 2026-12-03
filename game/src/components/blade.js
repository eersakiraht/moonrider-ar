const WEBCAM = AFRAME.utils.getUrlParameter('webcam') !== 'false';

// Webcam sword mode: hits are tested on the screen (what the player sees), because a webcam
// cannot measure how far away the hand is.
const SCREEN_MIN_SPEED = 0.5;   // blade tip speed (screen heights per second) needed to cut
const SCREEN_HIT_SIZE = 0.62;   // note half-size used for hits, as a fraction of its size
const SCREEN_BLADE_SLACK = 0.03; // extra width of the blade on screen
const SCREEN_SPEED_TO_STROKE = 7; // screen speed → strokeSpeed used by the score

function segDist2 (px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx - px;
  const cy = ay + t * dy - py;
  return cx * cx + cy * cy;
}

function pointInTri (px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

/**
 * Blade, swing, strokes.
 */
AFRAME.registerComponent('blade', {
  schema: {
    enabled: {default: false}
  },

  init: function () {
    const el = this.el;
    const data = this.data;

    this.bladeHandle = el.querySelector('.bladeHandleHelper').object3D;
    this.bladeTip = el.querySelector('.bladeTipHelper').object3D;

    this.rigEl = document.getElementById('curveFollowRig');
    this.strokeDirectionVector = new THREE.Vector3();
    this.strokeSpeed = 0;
    this.bladeBottomPosition = new THREE.Vector3();
    this.bladeTipPositions = [
      new THREE.Vector3(), // Oldest.
      new THREE.Vector3(),
      new THREE.Vector3() // Most recent.
    ];
    this.bladeWorldPositions = [
      new THREE.Vector3(), // Current frame tip.
      new THREE.Vector3(), // Current frame handle.
      new THREE.Vector3(), // Last frame tip.
      new THREE.Vector3(), // Last frame handle.
    ];

    this.bladeEl = this.el.querySelector('.blade');

    // Screen-space positions (x scaled by aspect so distances are even): tip, handle, last tip, last handle.
    this.screen = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this.screenSpeed = 0;
    this.screenValid = false;
    this.tmpV = new THREE.Vector3();
  },

  update: function (oldData) {
    if (!oldData.enabled && this.data.enabled) {
      this.bladeEl.emit('drawblade');
    }
  },

  tickBeatSystem: function (time, delta) {
    if (!this.data.enabled) { return; }
    this.updateVelocity(delta);
  },

  updateVelocity: function (delta) {
    const bladeTipPositions = this.bladeTipPositions;
    const bladeWorldPositions = this.bladeWorldPositions;
    const data = this.data;

    /*
    if (this.el.closest('#rightHand')) {
      this.createDebugCube(this.bladeHandle.getWorldPosition(new THREE.Vector3()), 0xFF0000)
      this.createDebugCube(this.blade.getWorldPosition(new THREE.Vector3()), 0x00FF00)
    }
    */

    // Previous frame.
    bladeWorldPositions[2].copy(bladeWorldPositions[0]);
    bladeWorldPositions[3].copy(bladeWorldPositions[1]);

    // Current frame.
    this.bladeTip.getWorldPosition(bladeWorldPositions[0]);
    this.bladeHandle.getWorldPosition(bladeWorldPositions[1]);
    bladeTipPositions[2].copy(bladeWorldPositions[0]);

    // Cover to rig to calculate stroke direction.
    this.rigEl.object3D.worldToLocal(bladeTipPositions[2]);

    // Distance covered but the blade tip in one frame.
    this.strokeDirectionVector.copy(bladeTipPositions[2]).sub(bladeTipPositions[0]);
    const distance = this.strokeDirectionVector.length();
    this.strokeSpeed = distance / (delta / 1000);

    this.strokeDirectionVector.z = 0;
    this.strokeDirectionVector.normalize();

    // Move down the queue. Calculate direction through several frames for less noise.
    const oldest = bladeTipPositions.shift();
    bladeTipPositions.push(oldest);

    if (WEBCAM) { this.updateScreen(delta); }
  },

  // Webcam: blade on screen, its swipe direction and speed.
  updateScreen: function (delta) {
    const camera = this.el.sceneEl.camera;
    if (!camera) { return; }
    const scr = this.screen;
    const aspect = camera.aspect || 1;
    scr[2].copy(scr[0]);
    scr[3].copy(scr[1]);
    for (let i = 0; i < 2; i++) {
      scr[i].copy(this.bladeWorldPositions[i]).project(camera);
      scr[i].x *= aspect;
    }
    if (!this.screenValid) {
      // First frame after (re)appearing: no swipe yet.
      scr[2].copy(scr[0]);
      scr[3].copy(scr[1]);
      this.screenValid = true;
    }
    // NDC spans 2 units of screen height.
    const dx = scr[0].x - scr[2].x;
    const dy = scr[0].y - scr[2].y;
    const dist = Math.sqrt(dx * dx + dy * dy) / 2;
    const speed = dist / Math.max(delta / 1000, 0.001);
    // Smooth a little: tracking updates come at ~25 fps while the game runs faster.
    this.screenSpeed = this.screenSpeed * 0.4 + speed * 0.6;
    if (dist > 0.002) {
      this.strokeDirectionVector.set(dx, dy, 0).normalize();
    }
    this.strokeSpeed = this.screenSpeed * SCREEN_SPEED_TO_STROKE;
    // Parked (hand lost) → reset, so reappearing doesn't count as a swipe.
    if (this.el.object3D.position.y < -5 || !this.el.object3D.visible) { this.screenValid = false; }
  },

  // Did the blade sweep across the beat on screen since the last frame?
  checkCollisionScreen: function (beat) {
    if (!this.screenValid || this.screenSpeed < SCREEN_MIN_SPEED) { return false; }
    const camera = this.el.sceneEl.camera;
    const v = this.tmpV;
    beat.el.object3D.getWorldPosition(v);
    v.applyMatrix4(camera.matrixWorldInverse);
    const depth = -v.z;
    if (depth < 0.15) { return false; } // behind or inside the camera
    v.applyMatrix4(camera.projectionMatrix);
    const aspect = camera.aspect || 1;
    const px = v.x * aspect;
    const py = v.y;
    // Note radius on screen (NDC height units).
    const tanV = Math.tan(THREE.Math.degToRad(camera.fov) / 2);
    const size = (beat.beatSystem && beat.beatSystem.size) || 0.48;
    const r = (size * SCREEN_HIT_SIZE) / (depth * tanV) + SCREEN_BLADE_SLACK;
    const r2 = r * r;

    const s = this.screen;
    // Blade now, blade last frame, and the paths of its tip and handle.
    if (segDist2(px, py, s[1].x, s[1].y, s[0].x, s[0].y) < r2) { return true; }
    if (segDist2(px, py, s[3].x, s[3].y, s[2].x, s[2].y) < r2) { return true; }
    if (segDist2(px, py, s[2].x, s[2].y, s[0].x, s[0].y) < r2) { return true; }
    if (segDist2(px, py, s[3].x, s[3].y, s[1].x, s[1].y) < r2) { return true; }
    // Area swept between the two blade positions.
    if (pointInTri(px, py, s[1].x, s[1].y, s[0].x, s[0].y, s[2].x, s[2].y)) { return true; }
    if (pointInTri(px, py, s[1].x, s[1].y, s[2].x, s[2].y, s[3].x, s[3].y)) { return true; }
    return false;
  },

  checkCollision: (function () {
    const bbox = new THREE.Box3();
    const bladeLocalPositions = [new THREE.Vector3(), new THREE.Vector3(),
      new THREE.Vector3(), new THREE.Vector3()];
    const bladeLocalTriangle = new THREE.Triangle();
    const LEFT = 'left';
    const RIGHT = 'right';

    return function (beat) {
      if (WEBCAM) { return this.checkCollisionScreen(beat); }
      if (this.strokeSpeed < 1) { return false; }

      // Convert points to beat space.
      for (let i = 0; i < 3; i++) {
        bladeLocalPositions[i].copy(this.bladeWorldPositions[i]);
        beat.blockEl.object3D.worldToLocal(bladeLocalPositions[i]);
        bladeLocalPositions[i].multiplyScalar(1.75);
      }

      // Current frame triangle.
      bladeLocalTriangle.set(
        bladeLocalPositions[0],
        bladeLocalPositions[1],
        bladeLocalPositions[2]);

      // Increase hitbox for high beats.
      bbox.copy(beat.bbox);
      bbox.expandByScalar(0.02);
      if (beat.horizontalPosition === LEFT || beat.horizontalPosition === RIGHT) {
        bbox.expandByScalar(0.07);
      }

      if (bbox.intersectsTriangle(bladeLocalTriangle)) { return true; }

      // Previous frame triangle.
      // Only checked if the current frame triangle does not intersect.
      bladeLocalPositions[3].copy(this.bladeWorldPositions[3]);
      beat.blockEl.object3D.worldToLocal(bladeLocalPositions[3]);
      bladeLocalTriangle.set(bladeLocalPositions[2], bladeLocalPositions[3],
        bladeLocalPositions[0]);
      if (bbox.intersectsTriangle(bladeLocalTriangle)) { return true; }

      return false;
    };
  })(),

  createDebugCube: function (v, color) {
    const geo = new THREE.BoxGeometry(0.05, 0.05, 0.05);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({color: color, side: THREE.DoubleSide}));
    mesh.position.copy(v);
    this.el.sceneEl.object3D.add(mesh);
  }
});
