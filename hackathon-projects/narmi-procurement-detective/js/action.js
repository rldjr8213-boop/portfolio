/* Real-time action layer: timer, drag-thread, scan, combo, boss, stamp timing. */
(function (global) {
  "use strict";

  var timer = { max: 30, left: 30, paused: true, beating: false, lastBeat: 0, urgent: false };
  var combo = { n: 0, mul: 1, fever: false };
  var locked = [];
  var need = 1;
  var phase = 1;
  var boss = false;
  var current = null;
  var drag = null;
  var mid = { x: 0, y: 0 };
  var stampGauge = { on: false, t: 0, dir: 1, lockedVal: -1 };
  var scanning = false;
  var lens = { x: 220, y: 220, down: false, id: null };
  var ended = false;
  var hooks = {};
  var strings = []; /* live svg extras handled in draw */

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function isPairCorrect(a, b) {
    var pairs = (current && current.correctEvidencePairs) || [];
    var i;
    for (i = 0; i < pairs.length; i++) {
      if ((pairs[i][0] === a && pairs[i][1] === b) || (pairs[i][0] === b && pairs[i][1] === a)) return true;
    }
    return false;
  }

  function isBoss(cs, state) {
    if (!cs) return false;
    if (cs.boss) return true;
    var bid = window.CASE_BANK && CASE_BANK.meta && CASE_BANK.meta.bossId;
    if (state && state.mode === "round" && bid && cs.id === bid && state.index === state.total - 1) return true;
    if (state && state.mode === "round" && bid && cs.id === bid) return true;
    return false;
  }

  function durationFor(cs, isBossCase) {
    /* v6: 기본 시간 + 추가 흔적·판단 메모 분량만큼 여유. 자료·메모 창이 열려 있는 동안 시계는 멈춥니다. */
    var links = (cs && cs.linksNeeded) || 1;
    var steps = (cs && cs.steps && cs.steps.length) || 0;
    var base = cs && cs.tutorial ? 40 : isBossCase ? 45 : 32;
    /* v6.1: ②·③ 검토 단계에서는 시계가 멈추므로 메모 수는 시간에 더하지 않습니다 */
    return base + Math.max(0, links - 1) * 12 + (steps ? 0 : 0);
  }

  function setCombo(n) {
    combo.n = Math.max(0, n);
    combo.mul = combo.n >= 6 ? 3 : combo.n >= 3 ? 2 : 1;
    var was = combo.fever;
    combo.fever = combo.mul >= 3;
    document.body.classList.toggle("is-fever", combo.fever);
    var wrap = $("#combo-wrap");
    var num = $("#combo-num");
    var bar = $("#combo-bar");
    if (wrap) {
      wrap.hidden = combo.n <= 0;
      wrap.classList.toggle("is-fever", combo.fever);
    }
    if (num) num.textContent = "x" + combo.mul;
    if (bar) bar.style.width = (combo.n <= 0 ? 0 : Math.min(100, (combo.n % 6) / 6 * 100 || 100)) + "%";
    if (combo.fever && !was) {
      if (global.FX) {
        FX.react("narmi", "bounce");
        FX.react("dali", "bounce");
        FX.flash("rgba(196,163,90,0.28)", 160);
      }
      if (global.AudioCtl && AudioCtl.combo) AudioCtl.combo(3);
    }
  }

  function bumpCombo(ok, at) {
    if (ok) {
      setCombo(combo.n + 1);
      if (global.FX && at) {
        FX.popup(at.x, at.y, (combo.mul > 1 ? "콤보 x" + combo.mul : "연결!") , combo.fever ? "#C4A35A" : "#D92B2B");
        FX.glowBurst(at.x, at.y, combo.fever ? "#ffe08a" : "#ff6b6b");
      }
      if (global.AudioCtl && AudioCtl.combo) AudioCtl.combo(combo.mul);
    } else {
      setCombo(0);
    }
  }

  function paintTimer() {
    var read = $("#timer-read");
    var fg = $("#timer-fg");
    var wrap = $("#timer-wrap");
    var sec = Math.max(0, timer.left);
    if (read) read.textContent = String(Math.ceil(sec));
    if (fg) {
      var c = 2 * Math.PI * 15.5;
      var k = timer.max > 0 ? Math.max(0, Math.min(1, sec / timer.max)) : 0;
      fg.style.strokeDasharray = c.toFixed(2);
      fg.style.strokeDashoffset = (c * (1 - k)).toFixed(2);
    }
    if (wrap) {
      wrap.classList.toggle("is-urgent", sec <= 8 && !timer.paused);
      wrap.classList.toggle("is-paused", timer.paused);
    }
    if (global.AudioCtl && AudioCtl.setTense) AudioCtl.setTense(sec <= 8 && !timer.paused && !ended);
  }

  function timeout() {
    if (ended) return;
    ended = true;
    timer.paused = true;
    timer.left = 0;
    paintTimer();
    setCombo(0);
    if (global.FX) {
      FX.react("dali", "shake");
      FX.flash("rgba(217,43,43,0.18)", 140);
    }
    if (global.AudioCtl && AudioCtl.caution) AudioCtl.caution();
    if (hooks.onTimeout) hooks.onTimeout();
  }

  function tick(dt) {
    if (timer.paused || ended) return;
    timer.left -= dt / 1000;
    if (timer.left <= 0) {
      timer.left = 0;
      paintTimer();
      timeout();
      return;
    }
    paintTimer();
    if (timer.left <= 6) {
      timer.lastBeat += dt;
      var gap = timer.left <= 3 ? 420 : 700;
      if (timer.lastBeat >= gap) {
        timer.lastBeat = 0;
        if (global.AudioCtl && AudioCtl.heartbeat) AudioCtl.heartbeat();
        if (global.FX) FX.react("narmi", "shake");
      }
    }
    updateDrag(dt);
    updateStampGauge(dt);
    updateScanReveal();
  }

  function evCenter(el) {
    if (!el || !global.FX) return { x: 0, y: 0 };
    var r = el.getBoundingClientRect();
    return FX.toStage(r.left + r.width / 2, r.top + r.height / 2);
  }

  function deskPoint(el) {
    var desk = $(".col-desk");
    if (!desk || !el) return { x: 0, y: 0 };
    var d = desk.getBoundingClientRect();
    var r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2 - d.left, y: r.top + r.height / 2 - d.top };
  }

  function evFromPoint(x, y) {
    var el = document.elementFromPoint(x, y);
    if (!el) return null;
    var row = el.closest ? el.closest(".ev-row.is-clickable") : null;
    if (!row) return null;
    if (row.classList.contains("is-veiled")) return null;
    return row;
  }

  /* ---------- drag thread ---------- */
  function bindCards() {
    var row = $("#cards-row");
    if (!row || row._actionBound) return;
    row._actionBound = true;
    row.addEventListener("pointerdown", onPointerDown);
  }

  function onPointerDown(e) {
    if (ended || e.button) return;
    var t = e.target;
    if (t && t.getAttribute && t.getAttribute("data-zoom")) return;
    var row = t && t.closest ? t.closest(".ev-row.is-clickable") : null;
    if (!row || row.classList.contains("is-veiled")) return;
    e.preventDefault();
    try { row.setPointerCapture(e.pointerId); } catch (err) {}
    var id = row.getAttribute("data-eid");
    /* v6.3.3: one string per evidence — a used row never starts a new string; a tap gives the hint / unlink */
    if (global.UI && UI.isUsed && UI.isUsed(id)) { if (UI.toggleEvidence) UI.toggleEvidence(id); return; }
    var start = { x: e.clientX, y: e.clientY };
    drag = {
      from: id,
      el: row,
      pointer: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      sx: start.x,
      sy: start.y,
      dragging: false,
      end: evCenter(row)
    };
    mid = evCenter(row);
    row.classList.add("is-drag-src");
    document.addEventListener("pointermove", onPointerMove);
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("pointercancel", onPointerUp);
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.pointer) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    var dist = Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy);
    if (!drag.dragging && dist > 8) {
      drag.dragging = true;
      if (global.AudioCtl && AudioCtl.whoosh) AudioCtl.whoosh();
    }
    if (drag.dragging && global.UI && UI.drawString) UI.drawString();
    e.preventDefault();
  }

  function onPointerUp(e) {
    if (!drag || (e.pointerId != null && e.pointerId !== drag.pointer)) return;
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("pointerup", onPointerUp);
    document.removeEventListener("pointercancel", onPointerUp);
    var src = drag.el;
    if (src) src.classList.remove("is-drag-src");
    var wasDrag = drag.dragging;
    var from = drag.from;
    var target = evFromPoint(e.clientX, e.clientY);
    var to = target && target.getAttribute("data-eid");
    drag = null;
    if (wasDrag && to && to !== from) {
      connectPair(from, to, target);
    } else if (!wasDrag && from) {
      if (global.UI && UI.toggleEvidence) UI.toggleEvidence(from);
    } else if (global.UI && UI.drawString) UI.drawString();
  }

  function updateDrag(dt) {
    if (!drag || !drag.dragging) return;
    var dest = global.FX ? FX.toStage(drag.x, drag.y) : { x: drag.x, y: drag.y };
    var k = 1 - Math.pow(0.001, dt / 160);
    drag.end.x += (dest.x - drag.end.x) * k;
    drag.end.y += (dest.y - drag.end.y) * k;
    var ael = document.querySelector('.ev-row[data-eid="' + drag.from + '"]');
    var a = ael && global.FX ? FX.toStage(
      ael.getBoundingClientRect().left + ael.getBoundingClientRect().width / 2,
      ael.getBoundingClientRect().top + ael.getBoundingClientRect().height / 2
    ) : mid;
    var mx = (a.x + drag.end.x) / 2;
    var my = (a.y + drag.end.y) / 2 + 18;
    mid.x += (mx - mid.x) * 0.4;
    mid.y += (my - mid.y) * 0.4 + Math.sin(performance.now() / 90) * 0.6;
    if (global.UI && UI.drawString) UI.drawString();
  }

  function connectPair(a, b, targetEl) {
    if (ended) return;
    if (global.UI && UI.locked) {}
    var already = locked.some(function (lk) {
      return (lk.a === a && lk.b === b) || (lk.a === b && lk.b === a);
    });
    if (already) return;
    if (global.UI && UI.isUsed && (UI.isUsed(a) || UI.isUsed(b))) {   /* v6.3.3: one string per evidence */
      if (global.UI.clearSelection) UI.clearSelection();
      if (global.UI.setBubble) UI.setBubble("이 증거는 이미 실로 이어졌어요. 다른 증거를 골라 보세요.");
      if (global.FX && FX.popup) { var uat = targetEl ? evCenter(targetEl) : { x: 800, y: 450 }; FX.popup(uat.x, uat.y, "이미 연결됨", "#5C6570"); }
      drag = null;
      if (global.UI && UI.drawString) UI.drawString();
      return;
    }
    if (!isPairCorrect(a, b)) {
      /* v5: a wrong link is rejected — it neither locks nor unlocks the stamps */
      var wat = targetEl && global.FX ? evCenter(targetEl) : { x: 800, y: 450 };
      bumpCombo(false, wat);
      if (global.FX) {
        FX.popup && FX.popup(wat.x, wat.y, "흔적이 다릅니다", "#5C6570");
        FX.react("narmi", "shake");
        FX.shake && FX.shake(4, 220);
      }
      if (global.UI && UI.clearSelection) UI.clearSelection();
      if (global.UI && UI.setBubble) UI.setBubble("두 단서의 흔적이 같지 않아요. 같은 번호·같은 오타·같은 간격을 찾아보세요.");
      if (global.AudioCtl && AudioCtl.buzz) AudioCtl.buzz();
      drag = null;
      return;
    }
    if (global.UI && UI.lockPair) UI.lockPair(a, b);
    else {
      /* fallback: toggle two */
      if (global.UI && UI.toggleEvidence) {
        UI.clearSelection && UI.clearSelection();
        UI.toggleEvidence(a);
        UI.toggleEvidence(b);
      }
    }
    var ok = isPairCorrect(a, b);
    var at = targetEl && global.FX
      ? evCenter(targetEl)
      : { x: 800, y: 450 };
    bumpCombo(ok, at);
    if (global.FX) {
      FX.burst(at.x, at.y, 22, "#D92B2B", 300);
      FX.shockwave(at.x, at.y, "rgba(217,43,43,0.7)");
      FX.react("narmi", ok ? "bounce" : "shake");
    }
    if (global.AudioCtl && AudioCtl.snap) AudioCtl.snap();
    locked.push({ a: a, b: b, ok: ok });
    afterLink();
  }

  function afterLink() {
    var n = (global.UI && UI.lockedCount) ? UI.lockedCount() : locked.length;
    if (boss && n === 2 && phase === 1) {
      phase = 2;
      startPhaseTwo();
    }
    if (global.Casework && Casework.render) Casework.render();
    if (n >= need) {
      if (global.Casework && Casework.has && Casework.has()) {
        Casework.linksDone();
        return;
      }
      if (global.UI && UI.unlockStamps) UI.unlockStamps();
      startStampGauge();
      if (global.UI && UI.setBubble) UI.setBubble("타이밍에 맞춰 도장을 힘껏 찍으세요!");
    } else if (n > 0 && global.UI && UI.setBubble && !boss) {
      UI.setBubble("좋아요! 흔적을 " + (need - n) + "쌍 더 이으세요.");
    }
  }

  function startPhaseTwo() {
    if (global.FX) {
      FX.flash("rgba(0,56,96,0.25)", 180);
      FX.react("dali", "squash");
      FX.shake(7, 240);
    }
    if (global.AudioCtl && AudioCtl.chime) AudioCtl.chime();
    showBanner("2단계 — 남은 흔적을 더 이으세요!");
    $all(".ev-row.is-veiled").forEach(function (el) {
      el.classList.add("tut-glow");
    });
  }

  function showBanner(text) {
    var el = $("#action-banner");
    if (!el) return;
    el.hidden = false;
    el.textContent = text;
    el.classList.add("is-on");
    setTimeout(function () { el.classList.remove("is-on"); el.hidden = true; }, 1600);
  }

  /* ---------- scan ---------- */
  function placeLens(cs) {
    var sc = $("#scanner");
    if (!sc) return;
    sc.hidden = false;
    /* v5: park the lens in the empty space of the 나르미 column (below the speech
       bubble) so it never covers the dossier summary or card text. */
    var col = $(".col-narmi");
    var bub = $("#narmi-bubble");
    var st;
    if (col && global.FX) {
      var cr = col.getBoundingClientRect();
      var br = bub ? bub.getBoundingClientRect() : null;
      if (!br || !br.height) { var pf = col.querySelector(".portrait-frame"); br = pf ? pf.getBoundingClientRect() : cr; }
      var a = FX.toStage(cr.left + cr.width / 2, br.bottom);
      var b = FX.toStage(cr.left, cr.bottom);
      var rad = (sc.offsetWidth || 112) / 2;
      st = { x: a.x, y: Math.max(a.y + rad + 8, Math.min(a.y + 80, b.y - rad - 50)) };
    } else st = { x: 110, y: 470 };
    lens.x = st.x;
    lens.y = st.y;
    moveLensEl();
    if (!sc._bound) {
      sc._bound = true;
      sc.addEventListener("pointerdown", function (e) {
        if (e.button) return;
        lens.down = true;
        lens.id = e.pointerId;
        try { sc.setPointerCapture(e.pointerId); } catch (err) {}
        e.preventDefault();
        e.stopPropagation();
      });
      sc.addEventListener("pointermove", function (e) {
        if (!lens.down || e.pointerId !== lens.id) return;
        var p = global.FX ? FX.toStage(e.clientX, e.clientY) : { x: e.clientX, y: e.clientY };
        lens.x = p.x;
        lens.y = p.y;
        moveLensEl();
        updateScanReveal();
        e.preventDefault();
      });
      function up(e) {
        if (e.pointerId != null && lens.id != null && e.pointerId !== lens.id) return;
        var was = lens.down;
        lens.down = false;
        /* v6.1: a released lens glides back to its parking spot so it never sits on top of
           the clue it just revealed (players could not click that row before). */
        if (was) setTimeout(function () { if (!lens.down && current && !ended) placeLens(current); }, 350);
      }
      sc.addEventListener("pointerup", up);
      sc.addEventListener("pointercancel", up);
    }
  }

  function moveLensEl() {
    var sc = $("#scanner");
    if (!sc) return;
    sc.style.left = lens.x + "px";
    sc.style.top = lens.y + "px";
  }

  function hideLens() {
    var sc = $("#scanner");
    if (sc) sc.hidden = true;
    lens.down = false;
  }

  function veilClues(cs) {
    var evs = (cs.evidencePoints || []).slice();
    var pick = evs.filter(function (e) {
      if (cs.verdict === "clean") return e.role === "exculpatory";
      return e.role === "incriminating" || e.zoomable || e.clueType === "sameTypo";
    });
    if (!pick.length) pick = evs;
    var n = boss ? 4 : cs.tutorial ? 2 : 2;
    pick.slice(0, n).forEach(function (e) {
      var el = document.querySelector('.ev-row[data-eid="' + e.id + '"]');
      if (el) el.classList.add("is-veiled");
    });
  }

  function updateScanReveal() {
    var sc = $("#scanner");
    if (!sc || sc.hidden) return;
    var lr = sc.getBoundingClientRect();
    var lx = lr.left + lr.width / 2;
    var ly = lr.top + lr.height / 2;
    var rad = lr.width * 0.42;
    $all(".ev-row.is-veiled").forEach(function (el) {
      var r = el.getBoundingClientRect();
      var cx = r.left + r.width / 2;
      var cy = r.top + r.height / 2;
      if (Math.hypot(cx - lx, cy - ly) < rad + Math.min(r.width, r.height) * 0.25) {
        revealClue(el);
      }
    });
  }

  function revealClue(el) {
    if (!el || !el.classList.contains("is-veiled")) return;
    el.classList.remove("is-veiled");
    el.classList.add("is-revealed", "tut-glow");
    var p = evCenter(el);
    if (global.FX) {
      FX.glowBurst(p.x, p.y, "#7ec8ff");
      FX.react("dali", "bounce");
    }
    if (global.AudioCtl && AudioCtl.chime) AudioCtl.chime();
    setTimeout(function () { if (!el.hasAttribute("data-tut")) el.classList.remove("tut-glow"); }, 900);
  }

  function revealAll() {
    $all(".ev-row.is-veiled").forEach(revealClue);
  }

  /* ---------- stamp timing ---------- */
  function startStampGauge() {
    if (stampGauge.on) {
      var g0 = $("#stamp-gauge");
      if (g0) g0.hidden = false;
      return;
    }
    stampGauge.on = true;
    stampGauge.t = 0.15;
    stampGauge.dir = 1;
    stampGauge.lockedVal = -1;
    var g = $("#stamp-gauge");
    if (g) g.hidden = false;
  }

  function stopStampGauge() {
    stampGauge.on = false;
    var g = $("#stamp-gauge");
    if (g) g.hidden = true;
  }

  function updateStampGauge(dt) {
    if (!stampGauge.on || stampGauge.lockedVal >= 0) return;
    stampGauge.t += stampGauge.dir * (dt / 700);
    if (stampGauge.t >= 1) { stampGauge.t = 1; stampGauge.dir = -1; }
    if (stampGauge.t <= 0) { stampGauge.t = 0; stampGauge.dir = 1; }
    var needle = $("#sg-needle");
    if (needle) needle.style.left = (stampGauge.t * 100) + "%";
  }

  function timingScore(forced) {
    var t = typeof forced === "number" ? forced : stampGauge.t;
    /* sweet zone 0.42–0.58 */
    var dist = Math.abs(t - 0.5);
    if (dist <= 0.06) return 50;
    if (dist <= 0.14) return 20;
    return 0;
  }

  function handleStamp(kind, ev) {
    if (ended) return;
    if (ev && ev.preventDefault) ev.preventDefault();
    var stamps = $all(".stamp");
    var ready = stamps.some(function (b) { return !b.disabled && b.getAttribute("data-stamp") === kind; });
    if (!ready && !(global.UI && UI.stampsReady && UI.stampsReady())) return;
    var bonus = timingScore();
    stampGauge.lockedVal = stampGauge.t;
    slam(kind, bonus);
  }

  function slam(kind, bonus, skipAnim) {
    if (ended) return;
    ended = true;
    timer.paused = true;
    stopStampGauge();
    hideLens();
    var btn = document.querySelector('.stamp[data-stamp="' + kind + '"]');
    var p = btn && global.FX ? evCenter(btn) : { x: cwGuess().x, y: cwGuess().y };
    if (!skipAnim && global.FX) {
      FX.hitStop(bonus >= 50 ? 110 : 70);
      FX.shake(bonus >= 50 ? 18 : 11, 340);
      FX.ink(p.x, p.y, kind === "clean" ? "#1F7A4D" : kind === "referral" ? "#1e4f8a" : "#1a1a28");
      FX.shockwave(p.x, p.y, "rgba(255,220,160,0.9)");
      FX.flash("rgba(255,255,255,0.4)", 70);
      FX.react("narmi", "squash");
      if (bonus >= 50) FX.popup(p.x, p.y - 40, "완벽 +50", "#C4A35A");
      else if (bonus >= 20) FX.popup(p.x, p.y - 40, "보너스 +20", "#fff");
    }
    if (global.AudioCtl && AudioCtl.slam) AudioCtl.slam();
    else if (global.AudioCtl && AudioCtl.stamp) AudioCtl.stamp();
    var wait = skipAnim ? 0 : 280;
    setTimeout(function () {
      if (hooks.onStamp) hooks.onStamp(kind, { timingBonus: bonus, combo: combo.mul, fever: combo.fever });
    }, wait);
  }

  function cwGuess() {
    var st = document.getElementById("stage");
    return { x: (st && st.clientWidth) ? st.clientWidth * 0.7 : 1100, y: (st && st.clientHeight) ? st.clientHeight * 0.86 : 780 };
  }

  /* ---------- boss intro ---------- */
  function playBossIntro(cs, done) {
    var el = $("#cutin");
    if (!el) { if (done) done(); return; }
    el.hidden = false;
    el.classList.add("is-on");
    var title = el.querySelector(".cutin-title");
    var sub = el.querySelector(".cutin-sub");
    if (title) title.textContent = cs.title || "최종 사건";
    if (sub) sub.textContent = "흔적 세 쌍을 이으세요";
    if (global.FX) {
      FX.shake(8, 400);
      FX.react("narmi", "bounce");
      FX.react("dali", "bounce");
    }
    if (global.AudioCtl && AudioCtl.whoosh) AudioCtl.whoosh();
    if (global.AudioCtl && AudioCtl.chime) setTimeout(function () { AudioCtl.chime(); }, 200);
    showBanner("최종 사건");
    setTimeout(function () {
      el.classList.remove("is-on");
      el.hidden = true;
      if (done) done();
    }, 1700);
  }

  function wipe(done) {
    var el = $("#wipe");
    if (!el) { if (done) done(); return; }
    el.hidden = false;
    el.classList.remove("is-out");
    el.classList.add("is-on");
    setTimeout(function () {
      if (done) done();
      el.classList.add("is-out");
      setTimeout(function () { el.classList.remove("is-on", "is-out"); el.hidden = true; }, 380);
    }, 280);
  }

  function dealCards() {
    $all(".firm-card").forEach(function (c, i) {
      c.classList.remove("deal-in");
      void c.offsetWidth;
      c.style.animationDelay = (i * 0.08) + "s";
      c.classList.add("deal-in");
    });
  }

  /* ---------- case lifecycle ---------- */
  function beginCase(cs, state, opts) {
    opts = opts || {};
    current = cs;
    ended = false;
    locked = [];
    phase = 1;
    boss = !!(opts.boss || isBoss(cs, state));
    need = Math.max(boss ? 3 : 1, (cs && cs.linksNeeded) || 1);
    if (global.Casework && Casework.begin) Casework.begin(cs);
    stampGauge.on = false;
    stampGauge.lockedVal = -1;
    stopStampGauge();
    if (global.UI && UI.setLinksNeeded) UI.setLinksNeeded(need);
    if (global.UI && UI.clearLocks) UI.clearLocks();
    veilClues(cs);
    bindCards();
    placeLens(cs);
    dealCards();
    timer.max = opts.timer || durationFor(cs, boss);
    timer.left = timer.max;
    timer.lastBeat = 0;
    paintTimer();
    if (boss && !opts.skipIntro) {
      timer.paused = true;
      playBossIntro(cs, function () {
        timer.paused = !!opts.paused;
        paintTimer();
        if (global.UI && UI.setBubble) UI.setBubble("세 쌍의 흔적을 잇고, 사건기록함 자료와 판단 메모를 거쳐 도장을 찍으세요.");
      });
    } else {
      timer.paused = !!opts.paused;
    }
    if (global.UI && UI.setBubble && !boss) {
      UI.setBubble(cs.tutorial
        ? "돋보기로 숨은 단서를 찾고, 끌어다 이으세요."
        : need > 1
          ? "돋보기로 스캔하고, 흔적 " + need + "쌍을 끌어 이으세요."
          : "돋보기로 스캔하고, 흔적을 끌어 이으세요.");
    }
  }

  function stopAll() {
    timer.paused = true;
    ended = true;
    drag = null;
    hideLens();
    stopStampGauge();
    var cut = $("#cutin");
    if (cut) { cut.hidden = true; cut.classList.remove("is-on"); }
  }

  function pause() { timer.paused = true; paintTimer(); }
  function resume() { if (!ended) { timer.paused = false; paintTimer(); } }

  function init(h) {
    hooks = h || {};
    if (global.FX && FX.onUpdate) FX.onUpdate(tick);
    var qbtn = $("#btn-quality");
    if (qbtn) {
      qbtn.addEventListener("click", function () {
        var next = FX.getQuality() === "high" ? "low" : "high";
        FX.setQuality(next);
      });
      FX.setQuality(FX.getQuality());
    }
  }

  /* demo helpers */
  function dragConnect(a, b, cb, dur, ease) {
    var ea = document.querySelector('.ev-row[data-eid="' + a + '"]');
    var eb = document.querySelector('.ev-row[data-eid="' + b + '"]');
    if (!ea || !eb) { if (cb) cb(); return; }
    revealClue(ea);
    revealClue(eb);
    var ra = ea.getBoundingClientRect();
    var rb = eb.getBoundingClientRect();
    var from = { x: ra.left + ra.width / 2, y: ra.top + ra.height / 2 };
    var to = { x: rb.left + rb.width / 2, y: rb.top + rb.height / 2 };
    drag = {
      from: a, el: ea, pointer: -1,
      x: from.x, y: from.y, sx: from.x, sy: from.y,
      dragging: true, end: evCenter(ea)
    };
    mid = evCenter(ea);
    if (global.AudioCtl && AudioCtl.whoosh) AudioCtl.whoosh();
    if (!global.FX) { connectPair(a, b, eb); if (cb) cb(); return; }
    FX.tween(0, 1, dur || 520, ease || "cubicOut", function (v) {
      if (!drag) return;
      drag.x = from.x + (to.x - from.x) * v;
      drag.y = from.y + (to.y - from.y) * v;
    }, function () {
      connectPair(a, b, eb);
      if (cb) cb();
    });
  }


  /* v6.3.3: undo one string (only while strings are still being collected) so a dead end can be fixed */
  function unlinkEvidence(id) {
    var n = (global.UI && UI.lockedCount) ? UI.lockedCount() : locked.length;
    if (ended || n >= need || (boss && phase === 2)) return false;
    var before = locked.length;
    locked = locked.filter(function (lk) { return lk.a !== id && lk.b !== id; });
    if (global.UI && UI.unlockPairOf) UI.unlockPairOf(id);
    if (global.Casework && Casework.render) Casework.render();
    return locked.length < before;
  }
  function canUnlink() {
    var n = (global.UI && UI.lockedCount) ? UI.lockedCount() : locked.length;
    return !ended && n < need && !(boss && phase === 2);
  }

  function tapConnect(a, b) {
    var el = document.querySelector('.ev-row[data-eid="' + b + '"]');
    connectPair(a, b, el);
  }

  global.Action = {

    init: init,
    beginCase: beginCase,
    stopAll: stopAll,
    pause: pause,
    resume: resume,
    handleStamp: handleStamp,
    slam: slam,
    dragConnect: dragConnect,
    tapConnect: tapConnect,
    unlinkEvidence: unlinkEvidence,
    canUnlink: canUnlink,
    revealAll: revealAll,
    revealClue: revealClue,
    playBossIntro: playBossIntro,
    wipe: wipe,
    dealCards: dealCards,
    setCombo: setCombo,
    bumpCombo: bumpCombo,
    comboMul: function () { return combo.mul; },
    comboState: function () { return { n: combo.n, mul: combo.mul, fever: combo.fever }; },
    setTimer: function (sec, max) {
      timer.left = sec;
      if (max) timer.max = max;
      ended = false;
      paintTimer();
    },
    timerLeft: function () { return timer.left; },
    getDrag: function () { return drag; },
    getMid: function () { return mid; },
    locked: function () { return locked.slice(); },
    linksNeeded: function () { return need; },
    isBoss: function () { return boss; },
    isEnded: function () { return ended; },
    timingScore: timingScore,
    forceTiming: function (v) { stampGauge.t = v; stampGauge.lockedVal = -1; },
    startStampGauge: startStampGauge,
    paintTimer: paintTimer,
    showBanner: showBanner
  };
})(window);
