/**
 * Moon Rider AR: turns any BeatSaver map (beatmap format v2, v3 or v4) into the v2 shape
 * the game understands ({ _notes, _obstacles, _events, _beatsPerMinute }).
 *
 * The original Moon Rider only read v2 maps and some v3 maps, so many newer songs played
 * with no notes (or never loaded). This handles:
 *  - Info.dat v2 (_difficultyBeatmapSets) and v4 (difficultyBeatmaps)
 *  - difficulty files v2 (_notes), v3 (colorNotes/bombNotes/obstacles) and v4 (index + *Data arrays)
 *  - BPM changes (v2 events/_BPMChanges, v3 bpmEvents, v4 AudioData.dat), so notes stay in sync
 *  - Mapping Extensions positions, odd cut directions, missing arrays, NaN values
 */

const DIFFICULTY_NAMES = ['Easy', 'Normal', 'Hard', 'Expert', 'ExpertPlus'];

function num (v, def) {
  const n = Number(v);
  return isFinite(n) ? n : (def === undefined ? 0 : def);
}

function arr (v) { return Array.isArray(v) ? v : []; }

// Mapping Extensions store precise positions as 1000+ / -1000- values.
function lane (v, max) {
  v = num(v);
  if (v >= 1000) { v = (v - 1000) / 1000; } else if (v <= -1000) { v = (v + 1000) / 1000; }
  v = Math.round(v);
  return Math.min(max, Math.max(0, v));
}

function cut (d) {
  d = num(d, 8);
  return d >= 0 && d <= 8 && Math.floor(d) === d ? d : 8;
}

/**
 * Reads Info.dat and returns { bpm, songFilename, audioDataFilename, difficulties: [{characteristic, difficulty, filename}] }.
 */
function readInfo (info) {
  const out = { bpm: 0, songFilename: '', audioDataFilename: '', difficulties: [] };
  if (!info || typeof info !== 'object') { return out; }
  if (Array.isArray(info.difficultyBeatmaps)) {
    // Info.dat v4
    const audio = info.audio || {};
    out.bpm = num(audio.bpm);
    out.songFilename = audio.songFilename || '';
    out.audioDataFilename = audio.audioDataFilename || '';
    for (const d of info.difficultyBeatmaps) {
      out.difficulties.push({
        characteristic: d.characteristic || 'Standard',
        difficulty: d.difficulty,
        filename: d.beatmapDataFilename || ''
      });
    }
  } else {
    // Info.dat v2
    out.bpm = num(info._beatsPerMinute);
    out.songFilename = info._songFilename || '';
    for (const set of arr(info._difficultyBeatmapSets)) {
      for (const d of arr(set._difficultyBeatmaps)) {
        out.difficulties.push({
          characteristic: set._beatmapCharacteristicName || 'Standard',
          difficulty: d._difficulty,
          filename: d._beatmapFilename || ''
        });
      }
    }
  }
  out.difficulties = out.difficulties.filter(d => d.difficulty && DIFFICULTY_NAMES.indexOf(d.difficulty) !== -1);
  return out;
}

/**
 * Builds a function that converts a beat number of the map into "beats at the base BPM",
 * which is the time unit the game uses everywhere.
 */
function makeTempoMap (baseBpm, changes, audioData) {
  // v4 AudioData.dat: regions of samples ↔ beats.
  if (audioData && Array.isArray(audioData.bpmData) && audioData.bpmData.length && num(audioData.songFrequency)) {
    const freq = num(audioData.songFrequency);
    const regions = audioData.bpmData.slice().sort((a, b) => num(a.sb) - num(b.sb));
    return function (beat) {
      let r = regions[0];
      for (const reg of regions) { if (beat >= num(reg.sb)) { r = reg; } }
      const sb = num(r.sb); const eb = num(r.eb); const si = num(r.si); const ei = num(r.ei);
      const samplesPerBeat = eb > sb ? (ei - si) / (eb - sb) : freq * 60 / baseBpm;
      const seconds = (si + (beat - sb) * samplesPerBeat) / freq;
      return seconds * baseBpm / 60;
    };
  }
  const list = changes
    .filter(c => isFinite(c.beat) && c.bpm > 0)
    .sort((a, b) => a.beat - b.beat);
  if (!list.length) { return beat => beat; }
  // Build segments: [startBeat, bpm, secondsAtStart]
  const segs = [];
  let bpm = baseBpm;
  let lastBeat = 0;
  let seconds = 0;
  if (list[0].beat <= 0) { bpm = list[0].bpm; }
  segs.push({ beat: 0, bpm, seconds: 0 });
  for (const c of list) {
    if (c.beat <= 0) { segs[0].bpm = c.bpm; bpm = c.bpm; continue; }
    seconds += (c.beat - lastBeat) * 60 / bpm;
    lastBeat = c.beat;
    bpm = c.bpm;
    segs.push({ beat: c.beat, bpm, seconds });
  }
  return function (beat) {
    let s = segs[0];
    for (const seg of segs) { if (beat >= seg.beat) { s = seg; } else { break; } }
    const sec = s.seconds + (beat - s.beat) * 60 / s.bpm;
    return sec * baseBpm / 60;
  };
}

/**
 * Converts one difficulty file into the v2 shape. Returns null if it has no notes at all.
 */
function normalizeDifficulty (raw, baseBpm, audioData) {
  if (!raw || typeof raw !== 'object') { return null; }
  const notes = [];
  const obstacles = [];
  const events = [];
  const bpmChanges = [];
  let toBase;

  if (Array.isArray(raw.colorNotes) && Array.isArray(raw.colorNotesData)) {
    // ---- v4: objects point into shared *Data arrays.
    toBase = makeTempoMap(baseBpm, [], audioData);
    const cData = arr(raw.colorNotesData);
    for (const n of raw.colorNotes) {
      const d = cData[num(n.i)] || {};
      notes.push({ _time: num(n.b, NaN), _lineIndex: d.x, _lineLayer: d.y, _type: num(d.c), _cutDirection: d.d });
    }
    const bData = arr(raw.bombNotesData);
    for (const n of arr(raw.bombNotes)) {
      const d = bData[num(n.i)] || {};
      notes.push({ _time: num(n.b, NaN), _lineIndex: d.x, _lineLayer: d.y, _type: 3, _cutDirection: 8 });
    }
    const oData = arr(raw.obstaclesData);
    for (const o of arr(raw.obstacles)) {
      const d = oData[num(o.i)] || {};
      obstacles.push({ _time: num(o.b, NaN), _duration: num(d.d), _lineIndex: d.x, _width: num(d.w, 1), _type: num(d.y) >= 2 ? 1 : 0 });
    }
  } else if (Array.isArray(raw.colorNotes) || Array.isArray(raw.bombNotes) ||
             (typeof raw.version === 'string' && raw.version.charAt(0) === '3')) {
    // ---- v3
    for (const e of arr(raw.bpmEvents)) { bpmChanges.push({ beat: num(e.b, NaN), bpm: num(e.m) }); }
    toBase = makeTempoMap(baseBpm, bpmChanges, audioData);
    for (const n of arr(raw.colorNotes)) {
      notes.push({ _time: num(n.b, NaN), _lineIndex: n.x, _lineLayer: n.y, _type: num(n.c), _cutDirection: n.d });
    }
    for (const n of arr(raw.bombNotes)) {
      notes.push({ _time: num(n.b, NaN), _lineIndex: n.x, _lineLayer: n.y, _type: 3, _cutDirection: 8 });
    }
    for (const o of arr(raw.obstacles)) {
      obstacles.push({ _time: num(o.b, NaN), _duration: num(o.d), _lineIndex: o.x, _width: num(o.w, 1), _type: num(o.y) >= 2 ? 1 : 0 });
    }
    for (const e of arr(raw.basicBeatmapEvents)) {
      events.push({ _time: num(e.b, NaN), _type: num(e.et), _value: num(e.i), _floatValue: num(e.f, 1) });
    }
    for (const e of arr(raw.colorBoostBeatmapEvents)) {
      events.push({ _time: num(e.b, NaN), _type: 5, _value: e.o ? 1 : 0, _floatValue: 1 });
    }
  } else {
    // ---- v2 (or older)
    for (const e of arr(raw._events)) {
      if (num(e._type) === 100) { bpmChanges.push({ beat: num(e._time, NaN), bpm: num(e._floatValue) }); }
    }
    const custom = raw._customData || {};
    for (const c of arr(custom._BPMChanges || custom._bpmChanges)) {
      bpmChanges.push({ beat: num(c._time, NaN), bpm: num(c._BPM || c._bpm) });
    }
    toBase = makeTempoMap(baseBpm, bpmChanges, audioData);
    for (const n of arr(raw._notes)) {
      notes.push({ _time: num(n._time, NaN), _lineIndex: n._lineIndex, _lineLayer: n._lineLayer, _type: num(n._type, -1), _cutDirection: n._cutDirection });
    }
    for (const o of arr(raw._obstacles)) {
      obstacles.push({ _time: num(o._time, NaN), _duration: num(o._duration), _lineIndex: o._lineIndex, _width: num(o._width, 1), _type: num(o._type) === 1 ? 1 : 0 });
    }
    for (const e of arr(raw._events)) {
      if (num(e._type) >= 100) { continue; }
      events.push({ _time: num(e._time, NaN), _type: num(e._type), _value: num(e._value), _floatValue: num(e._floatValue, 1) });
    }
  }

  const outNotes = [];
  for (const n of notes) {
    if (!isFinite(n._time) || n._time < 0) { continue; }
    if (n._type !== 0 && n._type !== 1 && n._type !== 3) { continue; }
    outNotes.push({
      _time: toBase(n._time),
      _lineIndex: lane(n._lineIndex, 3),
      _lineLayer: lane(n._lineLayer, 2),
      _type: n._type,
      _cutDirection: n._type === 3 ? 8 : cut(n._cutDirection)
    });
  }
  // Drop exact duplicates (same time, same spot) – they would spawn two beats inside each other.
  outNotes.sort((a, b) => a._time - b._time);
  const seen = {};
  const dedup = outNotes.filter(n => {
    const k = n._time.toFixed(3) + ':' + n._lineIndex + ':' + n._lineLayer;
    if (seen[k]) { return false; }
    seen[k] = true;
    return true;
  });

  const outObstacles = [];
  for (const o of obstacles) {
    if (!isFinite(o._time) || o._duration <= 0 || o._width <= 0) { continue; }
    const start = toBase(o._time);
    outObstacles.push({
      _time: start,
      _duration: toBase(o._time + o._duration) - start,
      _lineIndex: lane(o._lineIndex, 3),
      _width: Math.min(4, Math.max(1, Math.round(o._width))),
      _type: o._type
    });
  }

  const outEvents = [];
  for (const e of events) {
    if (!isFinite(e._time)) { continue; }
    outEvents.push({ _time: e._time < 0 ? e._time : toBase(e._time), _type: e._type, _value: e._value, _floatValue: e._floatValue });
  }

  if (!dedup.some(n => n._type === 0 || n._type === 1)) { return null; }

  return {
    _version: '2.6.0',
    _beatsPerMinute: baseBpm,
    _notes: dedup,
    _obstacles: outObstacles.sort((a, b) => a._time - b._time),
    _events: outEvents.sort((a, b) => a._time - b._time)
  };
}

module.exports = { readInfo, normalizeDifficulty, makeTempoMap };
