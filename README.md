# Moon Rider AR – Webcam-Based AR Rhythm Game Using Real-Time Hand Tracking

### Play now: **https://eersakiraht.github.io/moonrider-ar/**
Open the link in **Google Chrome** or **Microsoft Edge** on a laptop with a webcam, click **Allow** for the
camera, stand 1.5–2 m away and raise your hands. Songs load from beatsaver.com (internet needed).

Moon Rider is an open-source VR rhythm game that normally needs a VR headset and two controllers.
This project turns it into an **augmented-reality game played with your bare hands**: the webcam picture is
shown behind the game, **Google MediaPipe** tracks your hands in real time, and Moon Rider's own fists/sabers
follow your hands to hit the beats. A **Java backend server** stores every finished song in an **SQLite** database.

## Credits – based on the original Moon Rider
This project is a **modified version of [Moon Rider](https://github.com/supermedium/moonrider)**, the open-source
VR rhythm game made by **[Supermedium](https://supermedium.com)** (Diego Marcos, Kevin Ngo and contributors).
All the original gameplay, graphics, music visualisation and game code belong to them – my work is the webcam/AR
hand tracking, the menu changes and the Java backend listed below.

- Original game: https://github.com/supermedium/moonrider · https://moonrider.xyz
- License: **MIT**, Copyright © 2018 Supermedium – the original license is kept in [`game/LICENSE`](game/LICENSE)
- Songs and beatmaps: streamed from [BeatSaver](https://beatsaver.com), made by their community mappers

## What was changed from the original Moon Rider
| Change | Where |
|---|---|
| **Webcam hand tracking** (MediaPipe Hands, 21 points per hand, runs in the browser) drives Moon Rider's left/right hands | `game/src/components/webcam-hands.js` |
| **AR view**: mirrored webcam picture behind the game (press **B** to switch to the space background) | `webcam-hands.js` |
| **Hits without VR**: the game treats tracked hands like VR controllers, so real hit detection, combos and the results screen work | `game/src/state/index.js` |
| **Smoother, faster tracking**: One-Euro filter + motion prediction (~60 ms ahead) to reduce lag on quick moves | `webcam-hands.js` |
| **Every song has notes**: new beatmap loader reads all BeatSaver formats (v2, v3 and the newest v4), BPM changes, maps in sub-folders and odd files, and falls back to another difficulty if one can't be read; "Lightshow" (no-note) difficulties are hidden | `game/src/lib/beatmap-normalize.js`, `game/src/workers/zip.js` |
| **Always starts with notes**: the game starts in Punch mode and never remembers Ride mode (Ride has no notes by design) | `game/src/components/menu-mode.js`, `game/src/state/index.js` |
| **Sword mode for webcams**: blades stand up out of your hands and tilt with them; a note is cut when your blade visibly swipes across it on screen (a webcam can't measure depth); any swipe direction cuts (following the arrow scores more); a still hand never cuts; no giant trail streaks when a hand is lost and found again | `game/src/components/blade.js`, `trail.js`, `beat.js`, `webcam-hands.js` |
| **Live score + smooth sword**: score, streak and accuracy shown in the top-right corner while playing (Moon Rider's own score display only exists in VR); the save message shows the score and mode; in Sword mode the blade glides between camera frames so swings look smooth | `game/src/components/score-backend.js`, `webcam-hands.js` |
| **Performance tools**: the panel shows camera, tracker and game fps; webcams that can do 60 fps are used at 60; the heavy glow layers of the space background switch off automatically if the game drops below 45 fps (`?lite=true` / `?lite=false`); hand tracking runs in a **background worker** (MediaPipe Hand Landmarker, Google's lite hand model, bundled) so the game draws at full speed instead of waiting for the tracker; the first time on a computer it times the CPU and the graphics chip and remembers the faster (`?delegate=cpu|gpu|auto`); pictures are sent the moment the webcam delivers them (newest picture only), each picture's real age is measured from its capture time and the hands are predicted that far ahead plus 60 ms, which felt best in play testing (`?lead=ms` to change); pictures are scaled to 480 px; falls back to the classic tracker automatically (`?tracker=classic` to force it) | `webcam-hands.js`, `vendor/mediapipe-tasks/hand-worker.mjs` |
| **Colour rule**: pink beats can only be hit by the left hand and blue beats only by the right hand – the wrong hand passes through | `game/src/components/beat.js` |
| **Self-healing tracking**: if hand tracking or the camera stalls during a long song, it restarts automatically within a few seconds | `webcam-hands.js` |
| **Glowing hand markers** (pink left / blue right) so you can see where your hands are | `webcam-hands.js` |
| **Hands-free menus**: hold a hand over a button for 1 s to click it (mouse works too) | `webcam-hands.js` |
| **Phone support**: on a phone, the back camera is used and you hit with your index fingertips | `webcam-hands.js` |
| **Cleaner menu**: news banner, leaderboard and introduction panel removed; menu view zoomed out to fit the screen | `game/index.html`, `webcam-hands.js` |
| **Score history** screen (**🏆 MY SCORES**): every finished song with score, accuracy, combo, rank and date | `game/src/components/score-backend.js` |
| **Java backend server**: serves the game and a REST API that saves scores in SQLite (JDBC) | `java-server/` |
| Works offline after loading: A-Frame and the hand-tracking model are bundled in `game/vendor/` | `game/vendor/` |
| Bug fix in the original project: missing `;` in a GLSL shader that broke the "super cut" effect | `game/src/components/supercutfx-shader.js` |

## How to play
| Action | How |
|---|---|
| Pick a mode | **Punch** (recommended), **Classic** (sabers) or **Ride** |
| Click a menu button | Hold your hand still over it for ~1 s (or use the mouse) |
| Hit **pink** beats | Left hand |
| Hit **blue** beats | Right hand |
| Avoid | Yellow mines |
| Pause | **Esc** |
| Camera / space background | **B** |
| See your scores | **🏆 MY SCORES** (bottom left of the menu) |

Tips: bright room, plain background, both hands inside the camera picture.

## Architecture
```
 Browser (Chrome / Edge)                          Java backend (java-server/)
 ┌──────────────────────────────┐   HTTP     ┌───────────────────────────────────────────┐
 │ Game (JavaScript, A-Frame)   │ ─────────▶ │ MoonRiderServer   (main, HttpServer)       │
 │  - webcam + hand tracking    │  GET /     │   ├─ StaticFileHandler  → game files       │
 │  - notes, scoring            │            │   └─ ScoreApiHandler    → REST API (JSON)  │
 │  - "My Scores" screen        │ ◀───────── │          │ Play (model + validation)       │
 │    (score-backend.js)        │  JSON      │          │ Json (JSON reader/writer)       │
 └──────────────────────────────┘ /api/...   │          ▼                                 │
                                             │   ScoreDatabase (JDBC) → moonrider_scores.db│
                                             └───────────────────────────────────────────┘
```
Layers: **presentation** (game in the browser) → **controller** (`ScoreApiHandler`) → **model**
(`Play`) → **data access** (`ScoreDatabase`, JDBC + SQLite).

## Run it with the Java backend (Windows)
**You need Java** (Java 8 or newer, the same as Eclipse uses). Node.js and npm are **not** needed: the game is already built.

**Option A – double-click:** `START-GAME.bat`
The server starts and the game opens at **http://localhost:3000**. Keep the black window open.

**Option B – from Eclipse:**
1. File → Import → General → **Existing Projects into Workspace** → Next.
2. Select root directory: the **`java-server`** folder → Finish.
3. Open `src/com/moonrider/server/MoonRiderServer.java` → **Run As → Java Application**.
   (Or right-click `Run MoonRider Server.launch` → Run As → *Run MoonRider Server*.)
4. Open **http://localhost:3000** in Chrome or Edge.

The Console shows `MOON RIDER - Java backend server is running`, and a line
`[api] saved: <song> | <mode> <difficulty> | score ... | <rank>` every time a song is finished.

Then: allow the camera, stand 1.5–2 m from the laptop, pick a song, press Play. After the song,
"Score saved" appears. Open **🏆 MY SCORES** (bottom left of the menu) to see the history.

## Java classes (`java-server/src/com/moonrider/server/`)
| Class | Role |
|---|---|
| `MoonRiderServer` | `main()`: opens the database, starts `com.sun.net.httpserver.HttpServer` on port 3000 with a thread pool, registers the handlers. |
| `StaticFileHandler` | Serves the game files with correct content types (HTML, JS, WASM, images, sounds). Blocks paths outside the game folder. |
| `ScoreApiHandler` | REST API controller: routes GET/POST/DELETE, reads the JSON body, returns JSON, HTTP status codes 200/400/404/500. |
| `Play` | Model of one finished song + input validation (required id, number ranges, text length). |
| `ScoreDatabase` | JDBC data layer: creates the table, `INSERT`, `SELECT MAX(score)`, `ORDER BY`, `GROUP BY`, all with `PreparedStatement`. |
| `Json` | Small JSON parser/writer written in plain Java (no external library). |

Library: `lib/sqlite-jdbc-3.41.2.2.jar` (SQLite JDBC driver, Apache-2.0).

## REST API
| Method | URL | Body / result |
|---|---|---|
| GET | `/api/info` | `{"backend":"java","database":"sqlite","javaVersion":"…","plays":N}` |
| POST | `/api/scores` | body `{songId, songName, artist, difficulty, characteristic, mode, score, accuracy, maxCombo, beatsHit, beatsMissed, rank}` → `{"ok":true,"id":12,"previousBest":5400,"isNewBest":true,"totalPlays":30}` |
| GET | `/api/scores?limit=50` | recent plays, newest first |
| GET | `/api/scores/best?limit=50` | best score / accuracy / times played per song, difficulty and mode |
| DELETE | `/api/scores` | deletes all scores → `{"ok":true,"deleted":N}` |

Try it in the browser: http://localhost:3000/api/scores

## Database (`java-server/moonrider_scores.db`, table `plays`)
| Column | Type |
|---|---|
| id | INTEGER PRIMARY KEY AUTOINCREMENT |
| song_id, song_name, artist | TEXT |
| difficulty, characteristic, mode | TEXT |
| score, max_combo, beats_hit, beats_missed | INTEGER |
| accuracy | REAL (0–100) |
| rank | TEXT (S, A, B, C, D, F) |
| played_at | INTEGER (milliseconds since 1970) |

## Run with Docker
The Java backend (`moonrider-server.jar`) is packaged in a **Docker image** together with Java, the SQLite
JDBC driver and the game files, so the full version runs anywhere with one command – no Java or Eclipse setup.

```
docker run -p 3000:3000 -v moonrider-data:/app/data ghcr.io/eersakiraht/moonrider-ar
```
Then open http://localhost:3000 in Chrome or Edge. Scores are saved by the Java server in SQLite
(`moonrider_scores.db`, kept in the `moonrider-data` volume).

- **`Dockerfile`** – starts from a Java 17 runtime image, copies `moonrider-server.jar`, `lib/` and the game,
  and runs `java -jar moonrider-server.jar /app/game 3000`.
- **`.github/workflows/docker.yml`** – on every push GitHub builds the image, publishes it to
  GitHub Packages (`ghcr.io/eersakiraht/moonrider-ar`) and checks that the container starts.
- Build it yourself: `docker build -t moonrider-ar .` then `docker run -p 3000:3000 moonrider-ar`.
- GitHub Pages can only host files, so the game at the github.io link runs in the browser (scores kept in the
  browser); the Docker image / `.jar` is the version with the Java backend and database.
- The server reads two optional settings: `MOONRIDER_HOST` (default `localhost`; `0.0.0.0` in Docker) and
  `MOONRIDER_DATA` (folder for the database; `/app/data` in Docker).

## Rebuild the jar (optional)
```
cd java-server
javac --release 8 -cp lib/sqlite-jdbc-3.41.2.2.jar -d bin src/com/moonrider/server/*.java
jar cfe moonrider-server.jar com.moonrider.server.MoonRiderServer -C bin .
```
(The manifest also needs `Class-Path: lib/sqlite-jdbc-3.41.2.2.jar`; the included jar already has it.)

## Game folder (`game/`)
The Moon Rider game (open source, MIT) with webcam hand tracking added (`src/components/webcam-hands.js`)
and the score screen (`src/components/score-backend.js`). The ready-built files are in `game/build/`.
To change the JavaScript and rebuild it you need Node.js: `cd game`, `npm install --legacy-peer-deps --ignore-scripts`, `npm run build:webcam`.

## Credits & licenses
| Project | Author | License |
|---|---|---|
| [Moon Rider](https://github.com/supermedium/moonrider) (the original game) | Supermedium – Diego Marcos, Kevin Ngo & contributors | MIT ([`game/LICENSE`](game/LICENSE)) |
| [A-Frame](https://aframe.io) / [three.js](https://threejs.org) | A-Frame & three.js authors | MIT |
| [MediaPipe Hands](https://github.com/google/mediapipe) | Google | Apache-2.0 |
| [SQLite JDBC](https://github.com/xerial/sqlite-jdbc) | xerial | Apache-2.0 |
| Songs & beatmaps | [BeatSaver](https://beatsaver.com) community mappers | owned by their creators |

Moon Rider AR (webcam hand tracking, AR view, score history and Java backend) is built on top of Moon Rider
and is released under the same MIT license.
