# Moon Rider – Webcam Edition

This is [Moon Rider](https://github.com/supermedium/moonrider), the open-source VR rhythm game, modified so you
can play it on a **laptop with just a webcam**. No VR headset, controllers or phone needed.

The webcam watches you, **MediaPipe Hands** finds your hands, and Moon Rider's own sabers (Classic mode) or fists
(Punch mode) follow your hands on screen. Your webcam picture is shown behind the game like a mirror, so the beats
fly into your room (augmented reality).

---

## ▶️ How to run it (Windows)

### One-time setup
1. Install **Node.js LTS** from https://nodejs.org (click the big LTS button, then Next → Next → Install).
2. **Restart the laptop.**
3. Extract `moonrider-webcam.zip` somewhere easy, for example `Desktop\moonrider-webcam`.

### Start the game
**Easiest:** double-click **`START-WEBCAM.bat`** in the folder.
- The first time, it installs packages (1–5 minutes, needs internet).
- It then starts the game and opens **http://localhost:3000** in your browser after about 25 seconds.
- **Keep the black window open while you play.**

**Or by hand** (Command Prompt in the folder):
```
npm install --legacy-peer-deps --ignore-scripts
npm run start:webcam
```
Then open **http://localhost:3000** in **Google Chrome** or **Microsoft Edge**.

### In the browser
1. When the browser asks to use the camera, click **Allow**.
2. Wait for the panel at the top left to show `Camera: on` and `Tracker: ready`.
3. Stand about **1.5–2 m** from the laptop, so your upper body and both hands are in the picture.
4. Raise your hands. The panel shows `Left hand ✓  Right hand ✓`.

## 🎮 How to play
| Action | How |
|---|---|
| Click a menu button / pick a song | **Hold your hand still over it for about 1 second.** A yellow ring fills up, then it clicks. (The mouse works too.) |
| Choose the game mode | Main menu → **Punch** (recommended for webcam) or **Classic** (sabers) |
| Hit pink beats | **Left** hand |
| Hit blue beats | **Right** hand |
| Punch mode | Move your fist onto the beat as it reaches you |
| Classic mode | **Swipe** your hand through the beat (it needs some speed) |
| Pause | **Esc** key |
| Switch background (camera ↔ space) | **B** key, or the button in the panel |

Avoid the yellow mines.

### Tips for good tracking
- Use a **bright room** with light on your face and hands. Avoid a bright window behind you.
- A plain background behind you helps.
- Keep both hands **inside the camera picture**. Sleeves pulled back helps.
- If hands feel hard to reach, open `http://localhost:3000/?reach=1.4` (bigger number = less arm movement needed).
- The game uses the fast hand model by default. On a powerful laptop you can try `http://localhost:3000/?full=true` (more accurate, but slower).
- Start with **Easy** or **Normal** difficulty.

## 🛠️ Troubleshooting
| Problem | Fix |
|---|---|
| `'npm' is not recognized` | Node.js isn't installed or the laptop wasn't restarted after installing it. |
| `Camera: blocked` | Click the camera icon 📷 in the address bar → **Allow** → reload the page (F5). |
| `Camera: blocked` and it says the camera is in use | Close Zoom, Teams, the Camera app, OBS and so on, then reload. |
| Camera works only on `localhost` | Browsers allow the webcam only on `http://localhost:3000`. Don't use the laptop's IP address. |
| Songs don't load | The song list and songs come from beatsaver.com, so you need internet. |
| Hands show ✗ | More light, step back so your hands are in view, and face the camera. |
| Black window closes immediately / `EADDRINUSE` | Port 3000 is in use. Close the other black window (or restart the laptop) and try again. |
| `npm install` fails | Check the internet connection, delete the `node_modules` folder, and run `START-WEBCAM.bat` again. |

---

## 📱 Phone mode: back camera + fingertips (phone on a stand)

The phone shows the game over its **back-camera** view, and you hit the beats with your **index fingertips**
in front of the back camera. **Left fingertip = pink beats, right fingertip = blue beats.**

**Setup:** put the phone on a stand in **landscape**, with the back camera facing away from you. Stand behind
the phone so you can see its screen, and reach both hands forward into the camera's view.

### Run it
1. The laptop and the phone must be on the **same Wi-Fi**. If you have no Wi-Fi, turn on the phone's hotspot and connect the laptop to it.
2. On the laptop, double-click **`START-PHONE.bat`** (or run `npm run start:phone`).
   - If Windows Firewall asks about Node.js, tick **Private networks** and click **Allow**.
   - The black window shows an address like **`https://192.168.1.7:3000`**. Wait until it says **Compiled**.
3. On the phone, open **Chrome** and type that **https://** address.
4. Chrome warns **"Your connection is not private"**. Tap **Advanced → Proceed to 192.168.x.x (unsafe)**.
   This is expected: the game uses its own test certificate, which phones require before they'll open the camera.
5. Tap **Allow** for the camera. The panel shows `Camera: on (back)` and `Tracker: ready`.
6. Choose **Punch** mode and a song. Tap the screen or hover a fingertip on a button for 1 s.

| Problem on the phone | Fix |
|---|---|
| Page doesn't load | Same Wi-Fi? Firewall allowed? Use the exact address from the black window, including `https://` and `:3000`. |
| `Camera: blocked` | Chrome ⋮ → Settings → Site settings → Camera → allow the site, then reload. |
| It opens the front camera | Tap the **Camera: … (C)** button in the panel to switch. |
| Slow on the phone | Close other apps, keep the phone charged, use the **camera** background (button B), and turn the brightness up. |
| Fingertips not detected | Good light, keep hands 30–60 cm from the camera, and keep fingers spread so the index finger is clearly visible. |

URL options: `?camera=back` / `?camera=front` force a camera (the default is back on phones, front on laptops).

To play the **original** Moon Rider without the webcam: `http://localhost:3000/?webcam=false`

---

## 🔧 What was changed in the Moon Rider code (for your report)

| File | Change |
|---|---|
| `src/components/webcam-hands.js` | **New.** Webcam + MediaPipe hand tracking. Moves Moon Rider's `#leftHand` / `#rightHand` entities to your hands (with One-Euro smoothing and motion prediction), adds glowing pink/blue hand markers, shows the mirrored webcam behind the game, hides the space scenery in camera mode, steps the view back in the menus so everything fits, and adds hands-free "hover to click" for the menus. |
| `src/state/index.js` | In webcam mode the game treats your hands like VR controllers (`hasVR`). This enables the Classic/Punch modes, real hit detection (instead of the desktop "viewer" auto-hit), the combo/miss logic and the end-of-song results screen. |
| `vendor/mediapipe-hands/` | MediaPipe Hands (Apache-2.0) model + WebAssembly files, bundled so tracking works offline. |
| `vendor/aframe-1.3.0-2c4509a.min.js` | The exact A-Frame build Moon Rider uses, bundled instead of loading it from a CDN. |
| `index.html` | Loads the bundled A-Frame. Removed the "v3.0 …" news banner. |
| `src/components/supercutfx-shader.js` | Fixed a bug in the original project (missing `;` in a GLSL shader that broke the "super cut" effect). |
| `package.json` | `start:webcam`, `start:phone` (HTTPS) and `build:webcam` scripts that work on current Node.js versions. |
| `START-WEBCAM.bat` | One-click installer/launcher for Windows (laptop webcam). |
| `START-PHONE.bat`, `print-phone-url.js` | Starts the game over **HTTPS** for phones and prints the address to open on the phone. |

### How it works
1. **Capture:** `getUserMedia()` opens the webcam (1280×720). The video is shown full-screen, mirrored, *behind* the transparent WebGL canvas.
2. **Hand tracking:** each new video frame (640×480) is sent to **MediaPipe Hands** (lite model), a palm detector plus a 21-landmark hand model running in WebAssembly/WebGL in the browser. `selfieMode` mirrors the result to match the video.
3. **Left/right:** with two hands visible, the hand on the left of the mirror image is your left hand. With one hand, the game keeps following the hand it was already tracking.
4. **2D → 3D:** the palm centre (average of landmarks 0, 5, 9, 13, 17) is converted to the screen position where it appears in the video, then cast as a ray from the game camera to a fixed depth (0.8 m for fists, 0.75 m for sabers) where the beats pass the player. That 3D point is converted into the controller-rig coordinates and assigned to Moon Rider's hand entity.
   - **Reducing lag:** each hand position goes through a **One-Euro filter**, which smooths jitter when the hand is still but barely filters fast movement. The hand's velocity is then used to **predict its position ~60 ms ahead**, covering the camera and tracking delay. In a simulation of fast up/down movements this reduced the distance between your real hand and the on-screen fist by about 35% (fast moves) and 58% (slow moves), compared with the first version.
5. **Hitting:** Moon Rider's own `beat-system` collision code runs unchanged. Sabers must cross the beat with a stroke speed of at least 1 m/s; fists must overlap the beat's box. Score, combo, multiplier and accuracy are Moon Rider's originals.
6. **Back camera (phone):** the rear camera is requested with `facingMode: environment`, the picture is not mirrored, and the **index fingertip** (landmark 8) is used instead of the palm centre. Left/right is decided by which side of the screen the hand is on, because MediaPipe's handedness labels assume a mirrored selfie picture.
7. **Menus:** the tracked hand drives Moon Rider's mouse raycaster cursor. Hovering over the same button for 1.1 s sends a click.

### Testing done
- The game builds and runs. The webcam stream and MediaPipe tracker load and run.
- Full songs were played automatically with simulated hand positions: **Punch 31/31 hits, Classic 34/34 hits**. With no hands, 0 hits (all beats missed, as expected).
- Hands-free menu clicking selected a song successfully.

Credits: Moon Rider by Supermedium (MIT). MediaPipe by Google (Apache-2.0). A-Frame (MIT).
