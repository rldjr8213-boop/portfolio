/* Procedural BGM + SFX via Web Audio API. Unlocked on the first Start tap (iOS). */
(function (global) {
  "use strict";

  var ctx = null;
  var master = null;
  var musicGain = null;
  var sfxGain = null;
  var muted = false;
  var musicOn = true;
  var unlocked = false;
  var musicTimer = null;
  var step = 0;

  function ensure() {
    if (ctx) return ctx;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.7;
    master.connect(ctx.destination);
    musicGain = ctx.createGain();
    musicGain.gain.value = 0.18;
    musicGain.connect(master);
    sfxGain = ctx.createGain();
    sfxGain.gain.value = 0.55;
    sfxGain.connect(master);
    return ctx;
  }

  function unlock() {
    ensure();
    if (!ctx) return Promise.resolve();
    var p = ctx.resume ? ctx.resume() : Promise.resolve();
    return Promise.resolve(p).then(function () {
      unlocked = true;
      if (musicOn && !muted) startMusic();
    });
  }

  function envGain(duration, peak, attack, release) {
    var g = ctx.createGain();
    var t = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + (attack || 0.02));
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    return g;
  }

  function tone(freq, dur, type, peak, dest) {
    if (!ctx || muted) return;
    var o = ctx.createOscillator();
    o.type = type || "sine";
    o.frequency.value = freq;
    var g = envGain(dur, peak || 0.2, 0.01, dur);
    o.connect(g);
    g.connect(dest || sfxGain);
    o.start();
    o.stop(ctx.currentTime + dur + 0.05);
  }

  function noiseBurst(dur, peak, filterFreq, q) {
    if (!ctx || muted) return;
    var n = ctx.createBufferSource();
    var len = Math.floor(ctx.sampleRate * dur);
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    n.buffer = buf;
    var f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = filterFreq || 800;
    f.Q.value = q || 0.7;
    var g = envGain(dur, peak || 0.3, 0.005, dur);
    n.connect(f);
    f.connect(g);
    g.connect(sfxGain);
    n.start();
  }

  function click() {
    if (!ensure() || muted) return;
    tone(880, 0.06, "triangle", 0.15);
    tone(1320, 0.04, "sine", 0.08);
  }

  function snap() {
    if (!ensure() || muted) return;
    var o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(240, ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(90, ctx.currentTime + 0.18);
    var g = envGain(0.2, 0.22, 0.005);
    o.connect(g);
    g.connect(sfxGain);
    o.start();
    o.stop(ctx.currentTime + 0.22);
    noiseBurst(0.08, 0.12, 1800);
  }

  function stamp() {
    if (!ensure() || muted) return;
    slam();
  }

  function slam() {
    if (!ensure() || muted) return;
    noiseBurst(0.22, 0.7, 220, 0.45);
    noiseBurst(0.08, 0.4, 1800, 0.3);
    tone(70, 0.28, "sine", 0.55);
    tone(42, 0.36, "triangle", 0.4);
    tone(110, 0.12, "square", 0.12);
  }

  function whoosh() {
    if (!ensure() || muted) return;
    var t0 = ctx.currentTime;
    var o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(880, t0);
    o.frequency.exponentialRampToValueAtTime(180, t0 + 0.22);
    var g = envGain(0.24, 0.16, 0.01);
    o.connect(g);
    g.connect(sfxGain);
    o.start(t0);
    o.stop(t0 + 0.26);
    noiseBurst(0.18, 0.18, 1200, 0.4);
  }

  function heartbeat() {
    if (!ensure() || muted) return;
    tone(70, 0.1, "sine", 0.32);
    setTimeout(function () { tone(58, 0.14, "sine", 0.26); }, 90);
  }

  function combo(level) {
    if (!ensure() || muted) return;
    var base = 440 * Math.pow(1.122, Math.max(0, (level || 1) - 1));
    [0, 1, 2].forEach(function (i) {
      setTimeout(function () {
        tone(base * (i === 2 ? 2 : 1 + i * 0.5), 0.16, "triangle", 0.14 + i * 0.03);
      }, i * 55);
    });
  }

  var tenseOn = false;
  var tenseTimer = null;
  function tenseBeat() {
    if (!tenseOn || !ctx || muted || !musicOn) return;
    tone(98, 0.12, "triangle", 0.05);
    tone(147, 0.08, "sine", 0.03);
    tenseTimer = setTimeout(tenseBeat, 240);
  }
  function setTense(v) {
    v = !!v;
    if (v === tenseOn) return;
    tenseOn = v;
    if (tenseTimer) { clearTimeout(tenseTimer); tenseTimer = null; }
    if (tenseOn && !muted && musicOn) tenseBeat();
  }


  function safeClick() {
    if (!ensure() || muted) return;
    tone(180, 0.05, "square", 0.08);
    tone(420, 0.04, "triangle", 0.07);
  }
  function uvHum() {
    if (!ensure() || muted) return;
    noiseBurst(0.7, 0.12, 900, 0.8);
    tone(180, 0.6, "sine", 0.06);
    tone(540, 0.5, "sine", 0.04);
  }
  function doorUnlock() {
    if (!ensure() || muted) return;
    tone(220, 0.08, "square", 0.1);
    setTimeout(function () { tone(330, 0.1, "square", 0.1); }, 90);
    setTimeout(function () { chime(); }, 200);
    setTimeout(function () { if (typeof whoosh === "function") whoosh(); }, 280);
  }

  function success() {
    if (!ensure() || muted) return;
    [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) {
      setTimeout(function () {
        tone(f, 0.28, "triangle", 0.16);
      }, i * 90);
    });
  }

  function chime() {
    if (!ensure() || muted) return;
    tone(660, 0.2, "sine", 0.16);
    setTimeout(function () {
      tone(880, 0.28, "sine", 0.14);
    }, 90);
  }

  function caution() {
    if (!ensure() || muted) return;
    tone(311, 0.18, "triangle", 0.18);
    setTimeout(function () {
      tone(247, 0.22, "triangle", 0.16);
    }, 140);
  }

  /* Gentle investigative pulse: pentatonic ostinato + soft chord pad. */
  var SCALE = [196, 220, 261.63, 293.66, 329.63, 392, 440];
  var CHORDS = [
    [196, 246.94, 293.66],
    [174.61, 220, 261.63],
    [164.81, 196, 246.94],
    [146.83, 196, 246.94],
  ];

  function startMusic() {
    if (!ensure() || !musicOn || muted) return;
    stopMusicTimer();
    function beat() {
      if (!ctx || !musicOn || muted) return;
      var t = ctx.currentTime;
      var chord = CHORDS[Math.floor(step / 8) % CHORDS.length];
      chord.forEach(function (f, i) {
        var o = ctx.createOscillator();
        o.type = i === 0 ? "sine" : "triangle";
        o.frequency.value = f / (i === 0 ? 1 : 1);
        var g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.07 - i * 0.015, t + 0.08);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
        o.connect(g);
        g.connect(musicGain);
        o.start(t);
        o.stop(t + 1.55);
      });
      var note = SCALE[step % SCALE.length];
      if (step % 2 === 0) {
        var m = ctx.createOscillator();
        m.type = "sine";
        m.frequency.value = note * 2;
        var mg = ctx.createGain();
        mg.gain.setValueAtTime(0.0001, t);
        mg.gain.exponentialRampToValueAtTime(0.09, t + 0.02);
        mg.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
        m.connect(mg);
        mg.connect(musicGain);
        m.start(t);
        m.stop(t + 0.3);
      }
      step++;
      musicTimer = setTimeout(beat, 520);
    }
    beat();
  }

  function stopMusicTimer() {
    if (musicTimer) {
      clearTimeout(musicTimer);
      musicTimer = null;
    }
  }

  function stopMusic() {
    stopMusicTimer();
  }

  function setMuted(v) {
    muted = !!v;
    if (master) master.gain.value = muted ? 0 : 0.7;
    if (muted) { stopMusic(); setTense(false); }
    else if (musicOn && unlocked) startMusic();
    persist();
  }

  function setMusic(v) {
    musicOn = !!v;
    if (!musicOn) stopMusic();
    else if (unlocked && !muted) startMusic();
    persist();
  }

  function persist() {
    try {
      localStorage.setItem(
        "g1r-audio",
        JSON.stringify({ muted: muted, musicOn: musicOn })
      );
    } catch (e) {}
  }

  function restore() {
    try {
      var s = JSON.parse(localStorage.getItem("g1r-audio") || "{}");
      if (typeof s.muted === "boolean") muted = s.muted;
      if (typeof s.musicOn === "boolean") musicOn = s.musicOn;
    } catch (e) {}
  }


  function scheduleTone(ac, dest, when, freq, dur, type, peak) {
    var o = ac.createOscillator();
    o.type = type || "sine";
    o.frequency.value = freq;
    var g = ac.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(peak || 0.2, when + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    o.connect(g);
    g.connect(dest);
    o.start(when);
    o.stop(when + dur + 0.05);
  }

  function scheduleNoise(ac, dest, when, dur, peak, filterFreq, q) {
    var n = ac.createBufferSource();
    var len = Math.max(1, Math.floor(ac.sampleRate * dur));
    var buf = ac.createBuffer(1, len, ac.sampleRate);
    var d = buf.getChannelData(0);
    var i;
    for (i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    n.buffer = buf;
    var f = ac.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = filterFreq || 800;
    f.Q.value = q || 0.7;
    var g = ac.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(peak || 0.3, when + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    n.connect(f);
    f.connect(g);
    g.connect(dest);
    n.start(when);
  }

  function scheduleCue(ac, dest, when, kind) {
    if (kind === "click") {
      scheduleTone(ac, dest, when, 880, 0.06, "triangle", 0.15);
      scheduleTone(ac, dest, when, 1320, 0.04, "sine", 0.08);
    } else if (kind === "snap") {
      var o = ac.createOscillator();
      o.type = "sawtooth";
      o.frequency.setValueAtTime(240, when);
      o.frequency.exponentialRampToValueAtTime(90, when + 0.18);
      var g = ac.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(0.22, when + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 0.2);
      o.connect(g);
      g.connect(dest);
      o.start(when);
      o.stop(when + 0.22);
      scheduleNoise(ac, dest, when, 0.08, 0.12, 1800);
    } else if (kind === "stamp") {
      scheduleNoise(ac, dest, when, 0.16, 0.45, 280, 0.5);
      scheduleTone(ac, dest, when, 80, 0.22, "sine", 0.4);
      scheduleTone(ac, dest, when, 52, 0.28, "triangle", 0.25);
    } else if (kind === "success") {
      [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) {
        scheduleTone(ac, dest, when + i * 0.09, f, 0.28, "triangle", 0.16);
      });
    } else if (kind === "chime") {
      scheduleTone(ac, dest, when, 660, 0.2, "sine", 0.16);
      scheduleTone(ac, dest, when + 0.09, 880, 0.28, "sine", 0.14);
    } else if (kind === "caution") {
      scheduleTone(ac, dest, when, 311, 0.18, "triangle", 0.18);
      scheduleTone(ac, dest, when + 0.14, 247, 0.22, "triangle", 0.16);
    } else if (kind === "whoosh") {
      scheduleTone(ac, dest, when, 880, 0.22, "sine", 0.16);
      scheduleNoise(ac, dest, when, 0.18, 0.18, 1200, 0.4);
    } else if (kind === "heartbeat") {
      scheduleTone(ac, dest, when, 70, 0.1, "sine", 0.32);
      scheduleTone(ac, dest, when + 0.09, 58, 0.14, "sine", 0.26);
    } else if (kind === "combo") {
      scheduleTone(ac, dest, when, 440, 0.16, "triangle", 0.14);
      scheduleTone(ac, dest, when + 0.055, 660, 0.16, "triangle", 0.16);
      scheduleTone(ac, dest, when + 0.11, 880, 0.18, "triangle", 0.18);
    } else if (kind === "slam") {
      scheduleNoise(ac, dest, when, 0.22, 0.7, 220, 0.45);
      scheduleNoise(ac, dest, when, 0.08, 0.4, 1800, 0.3);
      scheduleTone(ac, dest, when, 70, 0.28, "sine", 0.55);
      scheduleTone(ac, dest, when, 42, 0.36, "triangle", 0.4);
    } else if (kind === "safeClick") {
      scheduleTone(ac, dest, when, 180, 0.05, "square", 0.08);
      scheduleTone(ac, dest, when, 420, 0.04, "triangle", 0.07);
    } else if (kind === "uvHum") {
      scheduleNoise(ac, dest, when, 0.7, 0.12, 900, 0.8);
      scheduleTone(ac, dest, when, 180, 0.6, "sine", 0.06);
      scheduleTone(ac, dest, when, 540, 0.5, "sine", 0.04);
    } else if (kind === "doorUnlock") {
      scheduleTone(ac, dest, when, 220, 0.08, "square", 0.1);
      scheduleTone(ac, dest, when + 0.09, 330, 0.1, "square", 0.1);
      scheduleTone(ac, dest, when + 0.2, 660, 0.2, "sine", 0.16);
      scheduleTone(ac, dest, when + 0.29, 880, 0.28, "sine", 0.14);
    }
  }

  function scheduleMusic(ac, dest, duration, opts) {
    var beat = (opts && opts.beat) || 0.52;
    var padPeak = (opts && opts.padPeak) || 0.07;
    var leadPeak = (opts && opts.leadPeak) || 0.09;
    var t = 0;
    var stepN = 0;
    while (t < duration) {
      var chord = CHORDS[Math.floor(stepN / 8) % CHORDS.length];
      chord.forEach(function (f, i) {
        var o = ac.createOscillator();
        o.type = i === 0 ? "sine" : "triangle";
        o.frequency.value = f;
        var g = ac.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(Math.max(0.0002, padPeak - i * 0.015), t + 0.08);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
        o.connect(g);
        g.connect(dest);
        o.start(t);
        o.stop(t + 1.55);
      });
      if (stepN % 2 === 0) {
        var note = SCALE[stepN % SCALE.length];
        var m = ac.createOscillator();
        m.type = "sine";
        m.frequency.value = note * 2;
        var mg = ac.createGain();
        mg.gain.setValueAtTime(0.0001, t);
        mg.gain.exponentialRampToValueAtTime(leadPeak, t + 0.02);
        mg.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
        m.connect(mg);
        mg.connect(dest);
        m.start(t);
        m.stop(t + 0.3);
      }
      stepN++;
      t += beat;
    }
  }

  function audioBufferToWav(ab) {
    var numCh = ab.numberOfChannels;
    var sr = ab.sampleRate;
    var samples = ab.length;
    var buf = new ArrayBuffer(44 + samples * numCh * 2);
    var view = new DataView(buf);
    function ws(off, s) {
      var i;
      for (i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    }
    ws(0, "RIFF");
    view.setUint32(4, 36 + samples * numCh * 2, true);
    ws(8, "WAVE");
    ws(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numCh, true);
    view.setUint32(24, sr, true);
    view.setUint32(28, sr * numCh * 2, true);
    view.setUint16(32, numCh * 2, true);
    view.setUint16(34, 16, true);
    ws(36, "data");
    view.setUint32(40, samples * numCh * 2, true);
    var ch = [];
    var c;
    for (c = 0; c < numCh; c++) ch.push(ab.getChannelData(c));
    var i, o = 44, s, v;
    for (i = 0; i < samples; i++) {
      for (c = 0; c < numCh; c++) {
        s = Math.max(-1, Math.min(1, ch[c][i]));
        v = s < 0 ? s * 0x8000 : s * 0x7fff;
        view.setInt16(o, v, true);
        o += 2;
      }
    }
    return new Blob([buf], { type: "audio/wav" });
  }

  function renderOffline(durationSec, cues, fadeFrom, opts) {
    opts = opts || {};
    var Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Off) return Promise.reject(new Error("OfflineAudioContext 없음"));
    var sr = 44100;
    var dur = Math.max(1, Number(durationSec) || 60);
    var ac = new Off(2, Math.ceil(sr * dur), sr);
    var master = ac.createGain();
    var masterPeak = opts.masterGain != null ? opts.masterGain : 0.7;
    master.gain.setValueAtTime(masterPeak, 0);
    if (typeof fadeFrom === "number" && fadeFrom < dur) {
      master.gain.setValueAtTime(masterPeak, fadeFrom);
      master.gain.linearRampToValueAtTime(0.0001, dur);
    }
    master.connect(ac.destination);
    var musicGain = ac.createGain();
    musicGain.gain.value = opts.musicGain != null ? opts.musicGain : 0.18;
    musicGain.connect(master);
    var sfxGain = ac.createGain();
    sfxGain.gain.value = opts.sfxGain != null ? opts.sfxGain : 0.55;
    sfxGain.connect(master);
    scheduleMusic(ac, musicGain, dur, opts);
    (cues || []).forEach(function (cue) {
      if (!cue || cue.t >= dur) return;
      scheduleCue(ac, sfxGain, Math.max(0, cue.t), cue.kind);
    });
    return ac.startRendering().then(function (buf) {
      return audioBufferToWav(buf);
    });
  }

  restore();

  global.AudioCtl = {
    unlock: unlock,
    click: click,
    snap: snap,
    stamp: stamp,
    slam: slam,
    whoosh: whoosh,
    heartbeat: heartbeat,
    combo: combo,
    setTense: setTense,
    success: success,
    chime: chime,
    safeClick: safeClick,
    uvHum: uvHum,
    doorUnlock: doorUnlock,
    caution: caution,
    setMuted: setMuted,
    setMusic: setMusic,
    isMuted: function () {
      return muted;
    },
    isMusicOn: function () {
      return musicOn;
    },
    isUnlocked: function () {
      return unlocked;
    },
    renderOffline: renderOffline,
    audioBufferToWav: audioBufferToWav,
  };
})(window);
