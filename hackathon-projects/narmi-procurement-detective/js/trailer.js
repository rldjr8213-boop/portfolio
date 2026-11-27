/* Slow, readable trailer (?trailer=2). Driven only by the virtual clock. */
(function (global) {
  "use strict";
  function param(name) {
    try { return new URLSearchParams(location.search || "").get(name); }
    catch (e) { return null; }
  }
  if (param("trailer") !== "2") return;

  var DURATION = 60;
  var fired = {};
  var started = false;
  var lastT = -1;

  var CAPTIONS = [
    { t0: 0.8, t1: 7.4, text: "들러리를 찾아라!", hook: true },
    { t0: 8.8, t1: 15.6, text: "수사본부를 살펴보세요" },
    { t0: 16.8, t1: 24.6, text: "두 회사 전화번호가 같습니다" },
    { t0: 25.8, t1: 32.6, text: "같은 전화를 붉은 실로 잇습니다" },
    { t0: 33.8, t1: 40.6, text: "근거를 보며 바로 확인합니다" },
    { t0: 41.6, t1: 45.8, text: "공정위에 조사를 의뢰합니다" },
    { t0: 46.4, t1: 50.8, text: "재입찰로 세금을 지켰습니다" },
    { t0: 51.6, t1: 56.6, text: "조달청 누리집에서 신고하세요", top: true }
  ];

  var CAM = [
    { t: 0.0, x: 800, y: 450, s: 1.00 },
    { t: 8.0, x: 800, y: 430, s: 1.05 },
    { t: 8.8, x: 800, y: 450, s: 1.00 },
    { t: 15.6, x: 880, y: 400, s: 1.06 },
    { t: 16.8, x: 800, y: 450, s: 1.00 },
    { t: 33.4, x: 800, y: 450, s: 1.00 },   /* v6.3.3: no zoom on the desk, so the gauge label stays in frame */
    { t: 46.6, x: 800, y: 450, s: 1.03 },
    { t: 51.2, x: 800, y: 450, s: 1.00 },
    { t: 60.0, x: 800, y: 450, s: 1.00 }
  ];

  var CUES = [
    { t: 8.2, kind: "whoosh" },
    { t: 16.4, kind: "whoosh" },
    { t: 26.2, kind: "whoosh" },
    { t: 28.0, kind: "snap" },
    { t: 33.2, kind: "whoosh" },
    { t: 36.8, kind: "chime" },
    { t: 39.0, kind: "chime" },
    { t: 41.1, kind: "whoosh" },
    { t: 45.0, kind: "stamp" },
    { t: 47.2, kind: "success" },
    { t: 51.8, kind: "chime" },
    { t: 57.2, kind: "chime" }
  ];

  function easeInOut(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }

  function once(key, t, at, fn) {
    if (t >= at && !fired[key]) {
      fired[key] = true;
      try { fn(); } catch (e) { console.error("trailer", key, e); }
    }
  }

  function $(id) { return document.getElementById(id); }

  function ensureUi() {
    if ($("trailer-ui")) return;
    var stage = $("stage") || document.body;
    var ui = document.createElement("div");
    ui.id = "trailer-ui";
    ui.innerHTML =
      '<div id="trailer-fade"></div>' +
      '<div id="trailer-spot" hidden></div>' +
      '<div id="trailer-ring" hidden></div>' +
      '<div id="trailer-cursor" hidden><i></i></div>' +
      '<div id="trailer-caption" hidden></div>';
    stage.appendChild(ui);
  }

  function setFade(a) {
    var el = $("trailer-fade");
    if (!el) return;
    el.style.opacity = String(clamp(a, 0, 1));
    el.classList.toggle("is-on", a > 0.02);
  }

  function setCaption(t) {
    var el = $("trailer-caption");
    if (!el) return;
    var cur = null;
    for (var i = 0; i < CAPTIONS.length; i++) {
      if (t >= CAPTIONS[i].t0 && t < CAPTIONS[i].t1) { cur = CAPTIONS[i]; break; }
    }
    if (!cur) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    var fade = 0.45;
    var a = 1;
    if (t < cur.t0 + fade) a = (t - cur.t0) / fade;
    else if (t > cur.t1 - fade) a = (cur.t1 - t) / fade;
    el.hidden = false;
    el.textContent = cur.text;
    el.classList.toggle("is-hook", !!cur.hook);
    el.style.top = cur.top ? "26px" : ""; el.style.bottom = cur.top ? "auto" : "";   /* ending: caption above the card, CTA/credit stay clear */
    el.style.opacity = String(clamp(a, 0, 1));
  }

  function camAt(t) {
    var a = CAM[0], b = CAM[CAM.length - 1], i;
    for (i = 0; i < CAM.length - 1; i++) {
      if (t >= CAM[i].t && t <= CAM[i + 1].t) { a = CAM[i]; b = CAM[i + 1]; break; }
      if (t > CAM[i].t) { a = CAM[i]; b = CAM[i + 1]; }
    }
    var span = Math.max(0.001, b.t - a.t);
    var k = easeInOut(clamp((t - a.t) / span, 0, 1));
    return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), s: lerp(a.s, b.s, k) };
  }

  function applyCam(t) {
    var world = $("world");
    if (!world) return;
    var c = camAt(t);
    var s = Math.max(1, c.s);
    var minX = 800 / s, maxX = 1600 - 800 / s;
    var minY = 450 / s, maxY = 900 - 450 / s;
    c.x = clamp(c.x, minX, maxX);
    c.y = clamp(c.y, minY, maxY);
    var tx = 800 - c.x * s;
    var ty = 450 - c.y * s;
    world.style.transformOrigin = "0 0";
    world.style.transform = "translate(" + tx.toFixed(2) + "px," + ty.toFixed(2) + "px) scale(" + s.toFixed(4) + ")";
  }

  function fadeCurve(t) {
    /* 0.7s cross-dissolves at scene joins */
    function bump(at) {
      var d = Math.abs(t - at);
      if (d >= 0.7) return 0;
      /* peak 0.7 at the cut, ease in and out */
      var u = 1 - d / 0.7;
      return 0.72 * (u * u * (3 - 2 * u));
    }
    if (t < 0.7) return 1 - t / 0.7;
    return Math.max(bump(8.35), bump(16.35), bump(33.15), bump(41.0), bump(51.15), bump(56.85));
  }

  function elBox(sel) {
    var el = typeof sel === "string" ? document.querySelector(sel) : sel;
    var stage = $("stage");
    if (!el || !stage) return null;
    var r = el.getBoundingClientRect();
    var s = stage.getBoundingClientRect();
    var k = s.width / 1600;
    return {
      x: (r.left - s.left) / k,
      y: (r.top - s.top) / k,
      w: r.width / k,
      h: r.height / k,
      cx: (r.left + r.width / 2 - s.left) / k,
      cy: (r.top + r.height / 2 - s.top) / k
    };
  }

  function setRing(sel, on) {
    var ring = $("trailer-ring");
    var spot = $("trailer-spot");
    if (!ring || !spot) return;
    if (!on || !sel) {
      ring.hidden = true;
      spot.hidden = true;
      return;
    }
    var b = elBox(sel);
    if (!b) { ring.hidden = true; spot.hidden = true; return; }
    ring.hidden = false;
    ring.style.left = b.x - 10 + "px";
    ring.style.top = b.y - 10 + "px";
    ring.style.width = b.w + 20 + "px";
    ring.style.height = b.h + 20 + "px";
    var tt = (performance.now() || 0) / 1000;
    spot.hidden = tt >= 33;   /* v6.3.3: no glare over the puzzle, stamp picker and result text */
    spot.style.setProperty("--sx", b.cx + "px");
    spot.style.setProperty("--sy", b.cy + "px");
  }

  function setCursor(x, y, on) {
    var cur = $("trailer-cursor");
    if (!cur) return;
    if (!on) { cur.hidden = true; return; }
    cur.hidden = false;
    cur.style.left = x + "px";
    cur.style.top = y + "px";
  }

  function phoneSel(id) {
    return '.firm-card[data-id="' + id + '"] .ev-row[data-eid="' + idToPhone(id) + '"], .ev-row[data-eid="' + idToPhone(id) + '"]';
  }
  function idToPhone(letter) {
    return letter === "A" ? "e4" : letter === "B" ? "e5" : "e6";
  }

  function applyLook(t) {
    /* spotlight / cursor by scene, positions in stage px */
    if (t >= 13.2 && t < 16.0) {
      setRing('[data-qa="mon-0101"], .mon-case.is-open', true);
    } else if (t >= 18.0 && t < 25.2) {
      var first = document.querySelector('.ev-row[data-eid="e4"]') || document.querySelector('.ev-row[data-eid="e1"]');
      setRing(first, true);
    } else if (t >= 25.6 && t < 28.4) {
      setRing('.ev-row[data-eid="e4"]', true);
    } else if (t >= 34.2 && t < 36.6) {
      setRing('#puzzle-layer .pz-evid', true);
    } else if (t >= 36.6 && t < 40.6) {
      setRing('#puzzle-layer .sort-now, #puzzle-layer .pz-fb', true);
    } else if (t >= 42.0 && t < 45.0) {
      setRing('[data-qa="stamp-pick-referral"]', true);
    } else if (t >= 47.0 && t < 50.8) {
      setRing(".outcome-box, .result-card", true);
    } else if (t >= 52.0 && t < 56.4) {
      setRing(".cta-box", true);
    } else {
      setRing(null, false);
    }

    if (t >= 25.8 && t <= 28.2) {
      var a = elBox('.ev-row[data-eid="e4"]');
      var b = elBox('.ev-row[data-eid="e5"]');
      if (a && b) {
        var k = easeInOut(clamp((t - 26.0) / 1.9, 0, 1));
        setCursor(lerp(a.cx, b.cx, k), lerp(a.cy, b.cy, k), true);
      } else setCursor(0, 0, false);
    } else if (t >= 35.8 && t <= 39.2) {
      var ok = elBox('#puzzle-layer .sort-put.ok');
      if (ok) setCursor(ok.cx, ok.cy + 6, true); else setCursor(0, 0, false);
    } else if (t >= 43.0 && t <= 45.0) {
      var st = elBox('[data-qa="stamp-pick-referral"]');
      if (st) setCursor(st.x + st.w - 34, st.y + st.h - 26, true);   /* lower-right corner, off the label */
      else setCursor(0, 0, false);
    } else {
      setCursor(0, 0, false);
    }
  }

  function enterRoom() {
    if (window.G1R && G1R.startRound) G1R.startRound();
    else if (window.Room) Room.enter();
    var hud = $("escape-hud");
    if (hud) hud.hidden = false;
  }

  function openFirstCase() {
    if (window.UI) UI.hideTutorial();
    if (window.G1R && G1R.openCaseById) G1R.openCaseById("0101");
    else if (window.G1R && G1R.startPractice) G1R.startPractice("0101");
    setTimeout(function () {
      if (window.UI) UI.hideTutorial();
      if (window.Action) {
        Action.revealAll();
        Action.setTimer(40, 40);
        Action.pause();
      }
      if (window.Room && Room.pauseTimer) Room.pauseTimer();
      var hud = $("escape-hud");
      if (hud) hud.hidden = true;
    }, 40);
  }

  function connectPhones() {
    if (window.Action && Action.dragConnect) {
      Action.dragConnect("e4", "e5", function () {}, 1900, "cubicInOut");
    }
  }

  function showDali() {
    if (!window.Engine || !window.UI || !window.G1R) return;
    var st = G1R.getState && G1R.getState();
    var cs = st && st.queue ? st.queue[st.index] : Engine.caseById(G1R.bank, "0101");
    if (!cs) return;
    var report = Engine.analyze(cs, G1R.bank);
    UI.showDaliAnalysis(report, 3);
  }

  /* v6.3.3 trailer: the guided sort puzzle (evidence auto-shown, instant ✅/❌) */
  function openPuzzle() {
    if (window.UI) UI.closeModal();
    var layer = $("puzzle-layer");
    if (layer && window.Puzzles && Puzzles.mount) Puzzles.mount(layer, "sort-0103", {});
  }
  function answerFact() {
    var b = document.querySelector('#puzzle-layer .sort-put.ok');
    if (b) b.click();
  }
  function closePuzzle() {
    var layer = $("puzzle-layer");
    if (layer) { layer.classList.remove("is-on"); layer.innerHTML = ""; }
  }
  /* the separate '🔨 도장 찍기' step: the same three-stamp picker the game shows */
  function openStampPick() {
    closePuzzle();
    if (!window.UI) return;
    var S = [["clean", "정상 낙찰", "문제 없음", "✅"], ["referral", "공정위 조사의뢰", "담합 의심", "🔍"], ["sanction", "제재·환수", "계약 위반", "⚖️"]];
    UI.openModal('<div class="stamp-pick"><span class="ds-kind">🔨 도장</span><h2>어떤 도장을 찍을까요?</h2>' +
      '<p class="sp-note">타이밍은 보너스일 뿐이에요.</p><div class="sp-grid">' + S.map(function (x, i) {
        return '<button type="button" class="sp-btn ' + x[0] + '" data-qa="stamp-pick-' + x[0] + '"><kbd>' + (i + 1) + '</kbd><i class="sp-ico" aria-hidden="true">' + x[3] + "</i><b>" + x[1] + "</b><small>" + x[2] + "</small></button>";
      }).join("") + "</div></div>");
    var box = $("modal-box"); if (box) box.classList.add("is-stamp");
  }

  var judgedScore = 100;

  function hideScanner() {
    var sc = $("scanner");
    if (sc) sc.hidden = true;
    var g = $("stamp-gauge");
    if (g) g.hidden = true;
  }

  function judgeReferral() {
    if (!window.Engine || !window.G1R) return { points: 100, correct: true };
    var cs = Engine.caseById(G1R.bank, "0101");
    /* Correct 공정위 조사의뢰, combo x1, no timing bonus → Engine.judge = 100. */
    return Engine.judge(cs, "referral", { combo: 1, timingBonus: 0 });
  }

  function softStamp() {
    if (window.UI) UI.closeModal();
    hideScanner();
    if (window.FX) {
      FX.shake(5, 320);
    }
    var judged = judgeReferral();
    judgedScore = judged.points;
    if (window.G1R && G1R.onStamp) G1R.onStamp("referral", { combo: 1, timingBonus: 0 });
    var pts = document.getElementById("result-points");
    if (pts) pts.textContent = String(judgedScore);
  }

  function showEnd() {
    if (window.UI) UI.closeModal();
    var hud = $("escape-hud");
    if (hud) hud.hidden = true;
    hideScanner();
    if (window.UI && UI.showEnding) {
      UI.showEnding({
        score: judgedScore, correct: 1, total: 1, taxSaved: 1.8,
        outcomes: [{ title: "◇◇공단 보안관제 용역", winner: "가상 해솔보안 주식회사", taxSavedEok: 1.8 }]
      }, function () {}, function () {}, function () {});
    }
  }

  function showTitleClose() {
    if (window.UI) {
      UI.closeModal();
      UI.showScreen("screen-title");
    }
    var hud = $("escape-hud");
    if (hud) hud.hidden = true;
  }

  function showMade() {
    var ov = $("made-ai-overlay");
    if (ov) ov.hidden = false;
  }

  function tick() {
    var t = (performance.now() || 0) / 1000;
    if (t === lastT) {
      requestAnimationFrame(tick);
      return;
    }
    lastT = t;
    setFade(fadeCurve(t));
    setCaption(t);
    applyCam(t);
    applyLook(t);

    once("room", t, 8.35, enterRoom);
    once("case", t, 16.35, openFirstCase);
    once("link", t, 26.0, connectPhones);
    once("puzzle", t, 33.15, openPuzzle);
    once("ans1", t, 36.8, answerFact);
    once("ans2", t, 39.0, answerFact);
    once("pick", t, 41.0, openStampPick);
    once("stamp", t, 45.0, softStamp);
    once("end", t, 51.15, showEnd);
    once("title", t, 56.85, showTitleClose);
    once("made", t, 57.0, showMade);

    var ov = $("made-ai-overlay");
    if (ov && t >= 57.0) {
      ov.hidden = false;
      ov.style.opacity = String(clamp((t - 57.0) / 0.5, 0, 1));
    }

    if (t < DURATION + 0.2) requestAnimationFrame(tick);
  }

  function bootTrailer() {
    if (started) return;
    started = true;
    document.body.classList.add("trailer-v2", "demo-mode", "demo-force-stage");
    ensureUi();
    if (window.UI && UI.scaleStage) UI.scaleStage();
    var ov = $("made-ai-overlay");
    if (ov) { ov.hidden = true; ov.style.opacity = "0"; }
    if (window.AudioCtl) {
      if (AudioCtl.setMuted) AudioCtl.setMuted(true);
    }
    hideScanner();
    if (window.FX) {
      FX.confetti = function () {};
      FX.flash = function () {};
      FX.ink = function () {};
      FX.hitStop = function () {};
      if (FX.burst) {
        var burst = FX.burst;
        FX.burst = function (x, y, n, c, s) { burst(x, y, Math.min(8, n || 6), c, s); };
      }
      if (FX.tween) {
        FX.tween = function (from, to, dur, ease, onupd, ondone) {
          if (onupd) onupd(to);
          if (ondone) ondone(to);
          return { live: false };
        };
      }
    }
    requestAnimationFrame(tick);
    global.__trailerReady = true;
  }

  function waitBoot() {
    if (window.G1R && document.getElementById("screen-title")) bootTrailer();
    else setTimeout(waitBoot, 0);
  }

  global.G1RTrailer = {
    duration: DURATION,
    plannedCues: CUES,
    audioOpts: { beat: 0.82, padPeak: 0.055, leadPeak: 0.055, musicGain: 0.16, sfxGain: 0.32, masterGain: 0.68 },
    fadeFrom: 57,
    captions: CAPTIONS
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", waitBoot);
  else waitBoot();
})(window);
