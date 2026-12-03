/**
 * Score history, connected to the Java backend.
 *
 * On the laptop, the game is served by the Java server (MoonRiderServer.java), which saves scores in
 * an SQLite database through its REST API (/api/scores). In the Android app the Java backend is
 * reached through window.AndroidBackend. If no Java backend is running (e.g. the npm dev server),
 * browser storage (localStorage) is used instead, so the game works the same way everywhere.
 *
 * - Every finished song is saved automatically (score, accuracy, max combo, hits, misses, rank,
 *   mode, difficulty, date). A "Saved · New best!" message appears on the results screen.
 * - "🏆 MY SCORES" (menu) shows recent plays and the best score per song.
 */

// ------------------------------------------------------------------ backend adapters
// Every adapter returns Promises, so all three work the same way for the game.

// 1. Java server on the laptop (REST API, see java-server/src/com/moonrider/server/ScoreApiHandler.java)
const javaServer = {
  request: async function (method, path, body) {
    const res = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store'
    });
    const data = await res.json();
    if (!res.ok) { throw new Error(data && data.error ? data.error : 'HTTP ' + res.status); }
    return data;
  },
  saveScore: function (play) { return this.request('POST', 'api/scores', play); },
  getHistory: function (limit) { return this.request('GET', 'api/scores?limit=' + limit); },
  getBestScores: function (limit) { return this.request('GET', 'api/scores/best?limit=' + limit); },
  clearHistory: function () { return this.request('DELETE', 'api/scores'); }
};

// 2. Java backend inside the Android app (window.AndroidBackend, @JavascriptInterface)
const javaAndroid = {
  call: function (method, arg) {
    const raw = arg === undefined ? window.AndroidBackend[method]() : window.AndroidBackend[method](arg);
    return Promise.resolve(JSON.parse(raw));
  },
  saveScore: function (play) { return this.call('saveScore', JSON.stringify(play)); },
  getHistory: function (limit) { return this.call('getHistory', limit); },
  getBestScores: function (limit) { return this.call('getBestScores', limit); },
  clearHistory: function () { return this.call('clearHistory'); }
};

// 3. Browser storage (fallback when no Java backend is available)
const STORAGE_KEY = 'moonriderPlays';
const browserStore = {
  load: function () {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || []; } catch (e) { return []; }
  },
  store: function (rows) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(rows.slice(-500))); } catch (e) { /* full */ }
  },
  key: function (r) { return r.songId + '|' + r.difficulty + '|' + r.mode; },
  saveScore: async function (play) {
    const rows = this.load();
    const same = rows.filter(r => this.key(r) === this.key(play));
    const previousBest = same.length ? Math.max.apply(null, same.map(r => r.score)) : -1;
    const row = Object.assign({ id: Date.now(), playedAt: Date.now() }, play);
    rows.push(row);
    this.store(rows);
    return { ok: true, id: row.id, previousBest, isNewBest: previousBest < 0 || play.score > previousBest, totalPlays: rows.length };
  },
  getHistory: async function (limit) {
    return this.load().slice().sort((a, b) => b.playedAt - a.playedAt).slice(0, limit);
  },
  getBestScores: async function (limit) {
    const groups = {};
    for (const r of this.load()) {
      const k = this.key(r);
      const g = groups[k] || (groups[k] = {
        songId: r.songId, songName: r.songName, artist: r.artist, difficulty: r.difficulty, mode: r.mode,
        bestScore: 0, bestAccuracy: 0, timesPlayed: 0, lastPlayed: 0
      });
      g.bestScore = Math.max(g.bestScore, r.score);
      g.bestAccuracy = Math.max(g.bestAccuracy, r.accuracy);
      g.timesPlayed++;
      g.lastPlayed = Math.max(g.lastPlayed, r.playedAt);
    }
    return Object.values(groups).sort((a, b) => b.bestScore - a.bestScore).slice(0, limit);
  },
  clearHistory: async function () {
    const n = this.load().length;
    this.store([]);
    return { ok: true, deleted: n };
  }
};

// Pick the backend once: Android app → Java bridge; laptop with the Java server → REST API.
let chosenBackend = null;
function backend () {
  if (chosenBackend) { return Promise.resolve(chosenBackend); }
  if (window.AndroidBackend && typeof window.AndroidBackend.getInfo === 'function') {
    chosenBackend = javaAndroid;
    return Promise.resolve(chosenBackend);
  }
  return fetch('api/info', { cache: 'no-store' })
    .then(r => r.ok ? r.json() : null)
    .then(info => { chosenBackend = info && info.backend === 'java' ? javaServer : browserStore; return chosenBackend; })
    .catch(() => { chosenBackend = browserStore; return chosenBackend; });
}

function esc (s) {
  return String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ------------------------------------------------------------------ game integration
AFRAME.registerSystem('score-backend', {
  init: function () {
    this.wasVictory = false;
    this.tab = 'recent';
    this.buildDom();
    window.__scoreBackend = this; // for debugging
  },

  buildDom: function () {
    const style = document.createElement('style');
    style.textContent = `
      #scoresBtn { position: fixed; left: 16px; bottom: 16px; z-index: 30; display: none;
        font: bold 13px monospace; letter-spacing: 1px; color: #14052e; background: #fff568;
        border: 0; border-radius: 18px; padding: 9px 14px; cursor: pointer; box-shadow: 0 0 12px #fff56888; }
      body.wc-menu #scoresBtn { display: block; }
      #scoresPanel { position: fixed; inset: 0; z-index: 45; display: none; align-items: center; justify-content: center;
        background: rgba(5, 2, 18, 0.82); font-family: monospace; color: #f0f0f0; }
      #scoresPanel.open { display: flex; }
      #scoresBox { width: min(760px, 94vw); max-height: 88vh; display: flex; flex-direction: column;
        background: rgba(20, 8, 50, 0.96); border: 1px solid #6ff9ea88; border-radius: 14px; padding: 14px 16px; }
      #scoresBox h2 { margin: 0 0 4px; font-size: 18px; color: #6ff9ea; letter-spacing: 3px; }
      #scoresBox h2 { margin-bottom: 10px; }
      .scoresTabs { display: flex; gap: 8px; margin-bottom: 8px; }
      .scoresTabs button, .scoresFoot button { font: bold 12px monospace; border-radius: 8px; border: 1px solid #ffffff44;
        background: rgba(255, 255, 255, 0.08); color: #fff; padding: 6px 12px; cursor: pointer; }
      .scoresTabs button.on { background: #f971c3; color: #14052e; border-color: #ffd3ee; }
      #scoresList { overflow-y: auto; flex: 1; }
      #scoresList table { width: 100%; border-collapse: collapse; font-size: 12px; }
      #scoresList th { text-align: left; color: #fff568; font-weight: normal; padding: 4px; position: sticky; top: 0; background: #140832; }
      #scoresList td { padding: 5px 4px; border-top: 1px solid #ffffff14; }
      #scoresList td.num { text-align: right; }
      #scoresList .song { color: #fff; } #scoresList .artist { color: #9a93bd; font-size: 10px; }
      #scoresList .rank { font-weight: bold; color: #fff568; text-align: center; }
      .scoresEmpty { padding: 30px; text-align: center; color: #c9c3e6; }
      .scoresFoot { display: flex; justify-content: space-between; margin-top: 10px; }
      #scoresClear.armed { background: #ff6b6b; color: #14052e; }
      #scoreToast { position: fixed; left: 50%; top: 18%; transform: translateX(-50%); z-index: 44; display: none;
        font: bold 18px monospace; color: #14052e; background: #8dffb0; border-radius: 12px; padding: 10px 18px;
        box-shadow: 0 0 20px #8dffb088; text-align: center; }
      #scoreToast.best { background: #fff568; box-shadow: 0 0 24px #fff568; }
      /* Live score while playing (the game's own 3D score display only exists in VR). */
      #liveScore { position: fixed; top: 12px; right: 12px; z-index: 30; display: none; min-width: 170px;
        font: 13px/1.35 monospace; color: #fff; background: rgba(10, 4, 32, 0.72);
        border: 1px solid rgba(111, 249, 234, 0.5); border-radius: 10px; padding: 8px 14px; text-align: right;
        pointer-events: none; }
      #liveScore.on { display: block; }
      #liveScore .big { font-size: 26px; font-weight: bold; color: #6ff9ea; letter-spacing: 1px; }
      #liveScore .row { color: #d9d4f5; }
      #liveScore .streak { color: #f971c3; font-weight: bold; }
      @media (max-width: 900px), (max-height: 500px) {
        #liveScore { top: 6px; right: 6px; padding: 5px 9px; min-width: 120px; font-size: 10px; }
        #liveScore .big { font-size: 18px; }
      }
    `;
    document.head.appendChild(style);

    this.btn = document.createElement('button');
    this.btn.id = 'scoresBtn';
    this.btn.textContent = '🏆 MY SCORES';
    this.btn.addEventListener('click', evt => { evt.stopPropagation(); this.open(); });
    document.body.appendChild(this.btn);

    this.panel = document.createElement('div');
    this.panel.id = 'scoresPanel';
    this.panel.innerHTML =
      '<div id="scoresBox">' +
      '<h2>MY SCORES</h2>' +
      '<div class="scoresTabs"><button data-tab="recent" class="on">Recent plays</button><button data-tab="best">Best per song</button></div>' +
      '<div id="scoresList"></div>' +
      '<div class="scoresFoot"><button id="scoresClear">Clear history</button><button id="scoresClose">Close</button></div>' +
      '</div>';
    document.body.appendChild(this.panel);
    // Keep touches inside the panel from reaching the game behind it.
    ['click', 'mousedown', 'touchstart'].forEach(t => this.panel.addEventListener(t, e => e.stopPropagation()));
    this.panel.querySelectorAll('.scoresTabs button').forEach(b => b.addEventListener('click', () => {
      this.tab = b.dataset.tab;
      this.render();
    }));
    this.panel.querySelector('#scoresClose').addEventListener('click', () => this.close());
    const clearBtn = this.panel.querySelector('#scoresClear');
    clearBtn.addEventListener('click', () => {
      if (!clearBtn.classList.contains('armed')) {
        clearBtn.classList.add('armed');
        clearBtn.textContent = 'Tap again to delete all';
        setTimeout(() => { clearBtn.classList.remove('armed'); clearBtn.textContent = 'Clear history'; }, 3000);
        return;
      }
      clearBtn.classList.remove('armed');
      clearBtn.textContent = 'Clear history';
      backend().then(be => be.clearHistory()).catch(e => console.error('[scores]', e)).then(() => this.render());
    });

    this.toast = document.createElement('div');
    this.toast.id = 'scoreToast';
    document.body.appendChild(this.toast);

    this.live = document.createElement('div');
    this.live.id = 'liveScore';
    this.live.innerHTML = '<div class="label row">SCORE</div><div class="big" id="liveScoreValue">0</div>' +
      '<div class="row"><span class="streak" id="liveStreak">STREAK 0</span> · <span id="liveAcc">100%</span></div>';
    document.body.appendChild(this.live);
    this.liveValue = this.live.querySelector('#liveScoreValue');
    this.liveStreak = this.live.querySelector('#liveStreak');
    this.liveAcc = this.live.querySelector('#liveAcc');
    this.liveKey = '';
  },

  // Live score in the top-right corner during a song (Punch and Sword mode).
  updateLiveScore: function (state) {
    const show = !!(state.isPlaying || state.isPaused) && state.gameMode !== 'ride';
    this.live.classList.toggle('on', show);
    if (!show) { return; }
    const sc = state.score || {};
    const score = Math.round(Number(sc.score) || 0);
    const combo = Number(sc.combo) || 0;
    const acc = Math.round(Number(sc.accuracy !== undefined ? sc.accuracy : 100) || 0);
    const key = score + '|' + combo + '|' + acc;
    if (key === this.liveKey) { return; }
    this.liveKey = key;
    this.liveValue.textContent = score.toLocaleString();
    this.liveStreak.textContent = 'STREAK ' + combo;
    this.liveAcc.textContent = acc + '%';
  },

  open: function () {
    this.panel.classList.add('open');
    this.render();
  },

  close: function () {
    this.panel.classList.remove('open');
  },

  render: async function () {
    this.panel.querySelectorAll('.scoresTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === this.tab));
    const list = this.panel.querySelector('#scoresList');
    const tab = this.tab;
    let rows;
    try {
      const be = await backend();
      rows = tab === 'recent' ? await be.getHistory(50) : await be.getBestScores(50);
      if (tab !== this.tab) { return; } // user switched tabs meanwhile
    } catch (e) {
      console.error('[scores]', e);
      list.innerHTML = '<div class="scoresEmpty">Could not read scores: ' + esc(e.message) + '</div>';
      return;
    }
    if (!Array.isArray(rows)) {
      list.innerHTML = '<div class="scoresEmpty">Could not read scores' + (rows && rows.error ? ': ' + esc(rows.error) : '') + '</div>';
      return;
    }
    if (!rows.length) {
      list.innerHTML = '<div class="scoresEmpty">No scores yet. Finish a song and it will appear here.</div>';
      return;
    }
    const song = r => '<div class="song">' + esc(r.songName || r.songId) + '</div><div class="artist">' + esc(r.artist) + '</div>';
    const when = t => {
      const d = new Date(t);
      return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ' ' +
        d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    };
    if (this.tab === 'recent') {
      list.innerHTML = '<table><tr><th>Song</th><th>Mode</th><th>Level</th><th class="num">Score</th><th class="num">Acc.</th><th class="num">Combo</th><th>Rank</th><th>When</th></tr>' +
        rows.map(r => '<tr><td>' + song(r) + '</td><td>' + esc(r.mode) + '</td><td>' + esc(r.difficulty) + '</td>' +
          '<td class="num">' + Number(r.score).toLocaleString() + '</td><td class="num">' + Number(r.accuracy).toFixed(1) + '%</td>' +
          '<td class="num">' + esc(r.maxCombo) + '</td><td class="rank">' + esc(r.rank) + '</td><td>' + when(r.playedAt) + '</td></tr>').join('') +
        '</table>';
    } else {
      list.innerHTML = '<table><tr><th>Song</th><th>Mode</th><th>Level</th><th class="num">Best score</th><th class="num">Best acc.</th><th class="num">Plays</th></tr>' +
        rows.map(r => '<tr><td>' + song(r) + '</td><td>' + esc(r.mode) + '</td><td>' + esc(r.difficulty) + '</td>' +
          '<td class="num">' + Number(r.bestScore).toLocaleString() + '</td><td class="num">' + Number(r.bestAccuracy).toFixed(1) + '%</td>' +
          '<td class="num">' + esc(r.timesPlayed) + '</td></tr>').join('') +
        '</table>';
    }
  },

  showToast: function (text, best) {
    this.toast.textContent = text;
    this.toast.className = best ? 'best' : '';
    this.toast.style.display = 'block';
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toast.style.display = 'none'; }, 5000);
  },

  saveFinishedSong: function (state) {
    const c = state.challenge || {};
    const s = state.score || {};
    if (!c.id) { return null; }
    const play = {
      songId: String(c.id),
      songName: c.songName || '',
      artist: c.songSubName || (c.metadata && (c.metadata.songAuthorName || c.metadata.songSubName)) || c.author || '',
      difficulty: c.difficulty || '',
      characteristic: c.beatmapCharacteristic || '',
      mode: state.gameMode || '',
      score: Math.round(Number(s.score) || 0),
      accuracy: Number(s.finalAccuracy !== undefined ? s.finalAccuracy : s.accuracy) || 0,
      maxCombo: Number(s.maxCombo) || 0,
      beatsHit: Number(s.beatsHit) || 0,
      beatsMissed: Number(s.beatsMissed) || 0,
      rank: s.rank || ''
    };
    backend().then(be => be.saveScore(play)).then(result => {
      this.lastResult = result;
      this.showSaved(result, play);
    }).catch(e => {
      console.error('[scores] save failed', e);
      this.showToast('Could not save the score: ' + e.message, false);
    });
    return play;
  },

  showSaved: function (result, play) {
    if (result && result.ok) {
      const mode = play && play.mode === 'classic' ? 'Sword' : play && play.mode === 'punch' ? 'Punch' : '';
      const head = 'Score ' + Number(play ? play.score : 0).toLocaleString() + (mode ? ' (' + mode + ')' : '') + ' saved';
      if (result.isNewBest && result.previousBest >= 0) {
        this.showToast(head + ' · NEW BEST! (was ' + Number(result.previousBest).toLocaleString() + ')', true);
      } else if (result.isNewBest) {
        this.showToast(head + ' · first play of this song!', true);
      } else {
        this.showToast(head + ' · best is ' + Number(result.previousBest).toLocaleString(), false);
      }
    }
  },

  tick: function () {
    const state = this.el.systems.state ? this.el.systems.state.state : null;
    if (!state) { return; }
    // Show the "My scores" button only in the menus (not while a song is playing).
    const inMenu = !state.isPlaying && !state.isPaused && !state.isLoading;
    document.body.classList.toggle('wc-menu', inMenu);
    if (!inMenu && this.panel.classList.contains('open')) { this.close(); }
    this.updateLiveScore(state);
    // A finished song shows the victory screen: save it once.
    if (state.isVictory && !this.wasVictory) { this.saveFinishedSong(state); }
    this.wasVictory = !!state.isVictory;
  }
});
