var window = self;

var unzip = require('unzip-js');
var normalize = require('../lib/beatmap-normalize');

// Some BeatSaver files start with a BOM or junk bytes before the JSON.
function parseJson (str) {
  str = str.replace(/^﻿/, '').replace(/\u0000/g, '').trim();
  if (str[0] !== '{') { str = str.substring(str.indexOf('{')); }
  return JSON.parse(str);
}

function baseName (name) {
  return name.split('/').pop().split('\\').pop();
}

// Fetch and unzip, then convert every difficulty to the format the game reads.
addEventListener('message', function (evt) {
  const version = evt.data.version;
  const hash = evt.data.hash;
  const apiBpm = Number(evt.data.bpm) || 0;

  function fail (why) {
    console.error('[zip] ' + why);
    postMessage({ message: 'error', version: version, hash: hash });
  }

  unzip(evt.data.directDownload, function (err, zipFile) {
    if (err) { return fail(err); }

    zipFile.readEntries(function (err, entries) {
      if (err) { return fail(err); }

      const files = {};   // lower-case file name -> Buffer
      let remaining = entries.length;
      if (!remaining) { return fail('empty zip'); }

      function entryDone () {
        remaining--;
        if (remaining === 0) { build(); }
      }

      entries.forEach(function (entry) {
        const name = baseName(entry.name).toLowerCase();
        const wanted = name.endsWith('.dat') || name.endsWith('.egg') || name.endsWith('.ogg') ||
          name.endsWith('.wav') || name.endsWith('.mp3');
        if (!name || !wanted) { entryDone(); return; }
        const chunks = [];
        zipFile.readEntryData(entry, false, function (err, readStream) {
          if (err) { console.warn('[zip]', err); entryDone(); return; }
          readStream.on('data', function (chunk) { chunks.push(chunk); });
          readStream.on('error', function () { entryDone(); });
          readStream.on('end', function () {
            files[name] = Buffer.concat(chunks);
            entryDone();
          });
        });
      });

      function build () {
        try {
          if (!files['info.dat']) { return fail('Info.dat missing'); }
          const info = normalize.readInfo(parseJson(files['info.dat'].toString('utf8')));
          const bpm = info.bpm > 0 ? info.bpm : apiBpm;
          if (!(bpm > 0)) { return fail('no BPM'); }

          // Audio: the file named in Info.dat, otherwise any audio file in the zip.
          let audioName = (info.songFilename || '').toLowerCase();
          if (!files[audioName]) {
            audioName = Object.keys(files).find(f => /\.(egg|ogg|wav|mp3)$/.test(f));
          }
          if (!audioName) { return fail('audio missing'); }
          const data = {
            audio: URL.createObjectURL(new Blob([files[audioName]])),
            beats: {}
          };

          let audioData = null;
          if (info.audioDataFilename && files[info.audioDataFilename.toLowerCase()]) {
            try { audioData = parseJson(files[info.audioDataFilename.toLowerCase()].toString('utf8')); } catch (e) { /* ignore */ }
          }

          for (const d of info.difficulties) {
            const id = d.characteristic + '-' + d.difficulty;
            if (data.beats[id]) { continue; }
            const buf = files[(d.filename || '').toLowerCase()];
            if (!buf) { console.warn('[zip] missing', d.filename); continue; }
            try {
              const beats = normalize.normalizeDifficulty(parseJson(buf.toString('utf8')), bpm, audioData);
              if (beats) { data.beats[id] = beats; } else { console.warn('[zip] no notes in', d.filename); }
            } catch (e) {
              console.warn('[zip] could not read', d.filename, e);
            }
          }

          postMessage({ message: 'load', data: data, version: version, hash: hash });
        } catch (e) {
          fail(e);
        }
      }
    });
  });
});
