/* Escape-room "수사본부": hotspots, inventory, stage clock, endings. */
(function (global) {
  "use strict";

  var data = null;
  var hooks = {};
  var st = null;
  var tickTimer = null;
  var selectedItem = null;

  function RD() {
    return data || global.ROOM_DATA || {};
  }
  function $(id) {
    return document.getElementById(id);
  }
  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function itemById(id) {
    var list = RD().items || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return { id: id, name: id, desc: "" };
  }
  function hasItem(id) {
    return st && st.inventory.indexOf(id) >= 0;
  }
  function give(id, silent) {
    if (!st || hasItem(id)) return;
    st.inventory.push(id);
    if (!silent && global.AudioCtl) AudioCtl.chime();
    paintInv();
    say(itemById(id).name + "을(를) 얻었습니다.");
  }
  function takeFromScene(id) {
    give(id);
  }

  function toast(msg) {
    var el = $("room-toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.hidden = true; }, 2400);
  }

  /* v5: one message location only (top brief bar). The center toast is reserved
     for hint / skip notices so the same sentence is never shown twice. */
  function say(msg) {
    var el = $("room-brief");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("is-new");
    void el.offsetWidth;
    el.classList.add("is-new");
  }

  function persistBest() {
    try {
      var rec = {
        stars: st.stars,
        clearMs: st.clearMs,
        ending: st.ending,
        at: Date.now()
      };
      var prev = JSON.parse(localStorage.getItem("g1r-escape-best") || "null");
      var better =
        !prev ||
        rec.stars > (prev.stars || 0) ||
        (rec.stars === prev.stars && rec.clearMs && (!prev.clearMs || rec.clearMs < prev.clearMs));
      if (better) localStorage.setItem("g1r-escape-best", JSON.stringify(rec));
    } catch (e) {}
  }

  function formatClock(sec) {
    sec = Math.max(0, Math.ceil(sec));
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s;
  }

  function paintClock() {
    var el = $("stage-clock");
    if (!el || !st) return;
    el.textContent = formatClock(st.remaining);
    el.classList.toggle("is-low", st.remaining <= 120);
    el.classList.toggle("is-crit", st.remaining <= 30);
    if (global.AudioCtl && AudioCtl.setTense) AudioCtl.setTense(st.remaining <= 120 && st.running);
  }

  function paintInv() {
    var bar = $("inv-bar");
    if (!bar || !st) return;
    if (!st.inventory.length) {
      bar.innerHTML = '<span class="inv-empty">소지품 없음</span>';
      return;
    }
    bar.innerHTML = st.inventory
      .map(function (id) {
        var it = itemById(id);
        return (
          '<button type="button" class="inv-item' +
          (selectedItem === id ? " is-on" : "") +
          '" data-id="' +
          id +
          '" data-qa="inv-' +
          id +
          '" title="' +
          escapeHtml(it.desc) +
          '">' +
          escapeHtml(it.name) +
          "</button>"
        );
      })
      .join("");
    bar.querySelectorAll(".inv-item").forEach(function (b) {
      b.onclick = function () {
        var id = b.getAttribute("data-id");
        if (selectedItem === id) selectedItem = null;
        else selectedItem = id;
        paintInv();
        say(itemById(id).desc);
      };
    });
  }

  function paintHud() {
    var hud = $("escape-hud");
    if (!hud) return;
    hud.hidden = !st || st.ended;
    paintClock();
    paintInv();
    var hint = $("hint-left");
    if (hint) hint.textContent = st ? String(Math.max(0, (RD().meta.hintMax || 3) - st.hintsUsed)) : "0";
    var rec = $("escape-record");
    if (rec) {
      try {
        var prev = JSON.parse(localStorage.getItem("g1r-escape-best") || "null");
        rec.textContent = prev
          ? "최고 " + (prev.stars || 0) + "별" + (prev.clearMs ? " · " + formatClock(prev.clearMs / 1000) : "")
          : "기록 없음";
      } catch (e) {
        rec.textContent = "";
      }
    }
  }

  function caseUnlocked(id) {
    return !!(st && st.casesUnlocked[id]);
  }
  function caseDone(id) {
    return !!(st && st.casesDone[id]);
  }
  function solved(id) {
    return !!(st && st.solved[id]);
  }

  function canOpen(puzzleId) {
    if (puzzleId === "safe") return solved("uv-envelope") || caseDone("0101");
    if (puzzleId === "uv-envelope") return hasItem("uv-lamp") && hasItem("sealed-bid");
    if (puzzleId === "timeline") return st.flags.cabinetOpen || hasItem("brass-key");
    if (puzzleId === "graph-0101") return caseDone("0101");
    if (puzzleId === "sort-0103") return caseUnlocked("0103");
    if (puzzleId === "labels-0104") return caseUnlocked("0104");
    if (puzzleId === "sort-0107") return caseUnlocked("0107");
    if (puzzleId === "numberline") return caseUnlocked("0114");
    if (puzzleId === "deduction") return caseDone("0114") && solved("numberline");
    if (puzzleId === "exit") return solved("deduction") && hasItem("digit-91") && hasItem("digit-04");
    return true;
  }

  function gatePuzzle(caseId) {
    var map = {
      "0103": "sort-0103",
      "0104": "labels-0104",
      "0107": "sort-0107",
      "0114": "numberline"
    };
    return map[caseId] || null;
  }

  function hotspotState(h) {
    if (h.id === "lamp") return hasItem("uv-lamp") ? "done" : "ready";
    if (h.id === "drawer") return hasItem("sealed-bid") ? "done" : "ready";
    if (h.id === "safe") return solved("safe") ? "done" : "ready";
    if (h.id === "cabinet") return solved("timeline") ? "done" : hasItem("brass-key") ? "ready" : "locked";
    if (h.id === "cork") return solved("graph-0101") ? "done" : caseDone("0101") ? "ready" : "wait";
    if (h.id === "door") return solved("exit") ? "done" : solved("deduction") ? "ready" : "locked";
    if (h.id === "monitor") return "ready";
    return "ready";
  }

  function paintScene() {
    var scene = $("room-scene");
    if (!scene || !st) return;
    var spots = (RD().hotspots || [])
      .map(function (h) {
        var cls = "hotspot hs-" + h.id + " is-" + hotspotState(h);
        return (
          '<button type="button" class="' +
          cls +
          '" data-hs="' +
          h.id +
          '" data-qa="hs-' +
          h.id +
          '" style="left:' +
          h.x +
          "%;top:" +
          h.y +
          "%;width:" +
          h.w +
          "%;height:" +
          h.h +
          '%"><span>' +
          escapeHtml(h.name) +
          "</span></button>"
        );
      })
      .join("");
    var cases = (RD().meta.round || [])
      .map(function (id) {
        var done = caseDone(id);
        var open = caseUnlocked(id);
        return (
          '<button type="button" class="mon-case' +
          (done ? " is-done" : open ? " is-open" : " is-lock") +
          '" data-case="' +
          id +
          '" data-qa="mon-' +
          id +
          '" ' +
          (open ? "" : "disabled") +
          ">#" +
          id +
          (done ? " ✓" : open ? "" : " 🔒") +
          "</button>"
        );
      })
      .join("");
    scene.querySelector(".hotspot-layer").innerHTML = spots;
    var mon = scene.querySelector(".monitor-face");
    if (mon) mon.innerHTML = '<p>사건 모니터</p><div class="mon-list">' + cases + "</div>";
    scene.classList.toggle("safe-open", solved("safe"));
    scene.classList.toggle("cabinet-open", !!st.flags.cabinetOpen);
    scene.classList.toggle("door-open", solved("exit"));
    scene.querySelectorAll(".hotspot").forEach(function (b) {
      b.onclick = function () { onHotspot(b.getAttribute("data-hs")); };
    });
    scene.querySelectorAll(".mon-case").forEach(function (b) {
      b.onclick = function (e) {
        e.stopPropagation();
        requestCase(b.getAttribute("data-case"));
      };
    });
    var rec = $("room-clock-face");
    if (rec) rec.textContent = formatClock(st.remaining);
  }

  function refresh() {
    paintHud();
    paintScene();
  }

  function onHotspot(id) {
    if (!st || st.ended) return;
    if (global.AudioCtl) AudioCtl.click();
    if (id === "lamp") {
      if (!hasItem("uv-lamp")) {
        takeFromScene("uv-lamp");
        say("자외선 램프를 집어 들었습니다.");
      } else {
        if (!(hasItem("sealed-bid") && !solved("uv-envelope"))) { itemReview("uv-lamp"); return; }
        say("램프는 이미 소지품에 있습니다. 봉투와 조합해 보세요.");
      }
      maybeUv();
      refresh();
      return;
    }
    if (id === "drawer") {
      if (!hasItem("sealed-bid")) {
        takeFromScene("sealed-bid");
        say("봉인된 투찰 봉투를 꺼냈습니다.");
      } else {
        if (solved("uv-envelope")) { reviewPuzzle("uv-envelope"); return; }
        if (!hasItem("uv-lamp")) { itemReview("sealed-bid"); return; }
        say("서랍은 비었습니다.");
      }
      maybeUv();
      refresh();
      return;
    }
    if (id === "safe") {
      if (solved("safe")) {
        reviewPuzzle("safe");
        return;
      }
      if (!canOpen("safe")) {
        say("단서가 더 필요합니다. 먼저 보안관제 사건을 보거나 봉투에 램프를 비추세요.");
        return;
      }
      openPuzzle("safe");
      return;
    }
    if (id === "cabinet") {
      if (!hasItem("brass-key") && !st.flags.cabinetOpen) {
        say("캐비닛이 잠겨 있습니다. 작은 열쇠 구멍이 보입니다.");
        return;
      }
      if (selectedItem === "brass-key" || hasItem("brass-key") || st.flags.cabinetOpen) {
        st.flags.cabinetOpen = true;
        if (global.AudioCtl && AudioCtl.doorUnlock) AudioCtl.doorUnlock();
        else if (global.AudioCtl) AudioCtl.whoosh && AudioCtl.whoosh();
        if (!solved("timeline")) {
          say("참고철이 나왔습니다. 연도별 낙찰 순서를 맞춰 보세요.");
          openPuzzle("timeline");
        } else { reviewPuzzle("timeline"); return; }
        refresh();
        return;
      }
      return;
    }
    if (id === "cork") {
      if (!caseDone("0101")) {
        say("코르크 보드에 미션이 붙어 있습니다. 먼저 모니터의 #0101 보안관제 용역을 여세요.");
        showCorkBrief();
        return;
      }
      if (!solved("graph-0101")) openPuzzle("graph-0101");
      else reviewPuzzle("graph-0101");
      return;
    }
    if (id === "monitor") {
      say("열린 사건을 모니터에서 고르세요.");
      return;
    }
    if (id === "door") {
      if (solved("exit")) {
        completeEscape();
        return;
      }
      if (!canOpen("exit")) {
        say("출입문을 열려면 추론 보드와 숫자 카드 두 장이 필요합니다.");
        if (solved("deduction")) say("숫자 카드 91과 04를 이은 네 자리를 입력하세요.");
        return;
      }
      openPuzzle("exit");
    }
  }

  function showCorkBrief() {
    var el = $("room-brief");
    if (el) {
      el.textContent =
        "미션: 11분 안에 다섯 사건을 판단하고 출입 암호를 맞히세요. 담합 의심은 공정위, 계약 이행 위반은 조달청입니다.";
    }
  }

  function maybeUv() {
    if (hasItem("uv-lamp") && hasItem("sealed-bid") && !solved("uv-envelope")) {
      if (selectedItem === "uv-lamp" || selectedItem === "sealed-bid") {
        openPuzzle("uv-envelope");
      } else {
        say("램프와 봉투가 모였습니다. 소지품에서 하나를 고른 뒤 다른 쪽을 누르거나, 램프 거치대를 다시 누르세요.");
      }
    }
  }

  /* v6.2: everything already done stays clickable and opens a read-only '다시 보기' */
  function reviewPuzzle(id) {
    var layer = $("puzzle-layer");
    if (!layer || !global.Puzzles) return;
    pauseTimer();
    Puzzles.mount(layer, id, { review: true, state: st.solved[id], onClose: function () { resumeTimer(); refresh(); } });
  }

  function infoCard(title, html, bind) {
    var layer = $("puzzle-layer");
    if (!layer || !global.Puzzles) return;
    pauseTimer();
    Puzzles.mountInfo(layer, title, html, { onClose: function () { resumeTimer(); refresh(); }, bind: bind });
  }

  function itemReview(id, extra) {
    var it = itemById(id);
    infoCard(it.name + " · ✓ 확보함",
      '<p class="pz-done-line"><span class="pz-done">✓ 완료</span> 소지품에 있습니다.</p><p>' + escapeHtml(it.desc) + "</p>" + (extra || ""));
  }

  function caseReview(id) {
    var d = st.casesDone[id] || {};
    var cs = (global.CASE_BANK && CASE_BANK.cases || []).filter(function (c) { return c.id === id; })[0] || {};
    var lab = { clean: "정상 낙찰", referral: "공정위 조사의뢰", sanction: "제재·환수" };
    infoCard("#" + id + " " + (cs.title || "") + " · 다시 보기",
      '<p class="pz-done-line"><span class="pz-done">✓ 완료</span> 찍은 도장: <b>' + escapeHtml(lab[d.stamp] || d.stamp || "") + "</b> · 교육용 정답: <b>" +
      escapeHtml(lab[cs.verdict] || "") + "</b> " + (d.correct ? "(정확)" : "(오답)") + "</p>" +
      (d.chain || "<p>이 사건의 증거 요약이 없습니다.</p>"));
  }

  function notebook() {
    var P = RD().puzzles || {};
    var items = st.inventory.map(function (id) { var it = itemById(id); return "<li><b>" + escapeHtml(it.name) + "</b> — " + escapeHtml(it.desc) + "</li>"; }).join("");
    var pz = Object.keys(st.solved).map(function (id) {
      return '<li><span class="pz-done">✓</span> ' + escapeHtml((P[id] || {}).title || id) +
        ' <button type="button" class="btn ghost nb-re" data-pz="' + id + '" data-qa="nb-pz-' + id + '">다시 보기</button></li>';
    }).join("");
    var cs = Object.keys(st.casesDone).map(function (id) {
      return '<li><span class="pz-done">✓</span> 사건 #' + id +
        ' <button type="button" class="btn ghost nb-case" data-case="' + id + '" data-qa="nb-case-' + id + '">다시 보기</button></li>';
    }).join("");
    infoCard("📒 수사 수첩 · 지금까지 모은 것",
      "<h3>소지품</h3><ul class='nb-list'>" + (items || "<li>아직 없음</li>") + "</ul>" +
      "<h3>푼 퍼즐</h3><ul class='nb-list'>" + (pz || "<li>아직 없음</li>") + "</ul>" +
      "<h3>끝난 사건</h3><ul class='nb-list'>" + (cs || "<li>아직 없음</li>") + "</ul>",
      function (r) {
        r.querySelectorAll(".nb-re").forEach(function (b) { b.onclick = function () { reviewPuzzle(b.getAttribute("data-pz")); }; });
        r.querySelectorAll(".nb-case").forEach(function (b) { b.onclick = function () { caseReview(b.getAttribute("data-case")); }; });
      });
  }

  function openPuzzle(id) {
    if (solved(id) && id !== "exit") {
      reviewPuzzle(id);
      return;
    }
    var layer = $("puzzle-layer");
    if (!layer || !global.Puzzles) return;
    pauseTimer();
    Puzzles.mount(layer, id, {
      startFails: (st.fails[id] || 0),
      onSolved: function (pid, payload) { onSolved(pid, payload); },
      onFail: function (pid, n) {
        st.fails[pid] = n;
      },
      onSkip: function (pid) {
        st.skips += 1;
        st.mistakes += 1;
        st.remaining = Math.max(0, st.remaining - (RD().meta.skipTimeCost || 30));
        paintClock();
        toast("건너뛰기 (−30초). 실수로 기록됩니다.");
      },
      onHint: function (pid) { useHint(pid); },
      onClose: function () { resumeTimer(); refresh(); }
    });
  }

  function onSolved(id, payload) {
    if (!st.solved[id]) st.solved[id] = payload || true;
    if (payload && payload.skipped) st.solved[id] = { skipped: true };
    if (id === "uv-envelope") {
      say("워터마크 4410이 드러났습니다. 금고 다이얼에 넣어 보세요.");
    }
    if (id === "safe") {
      give("brass-key");
      say("금고에서 황동 열쇠를 꺼냈습니다. 캐비닛을 열어 보세요.");
    }
    if (id === "timeline") {
      st.flags.cabinetOpen = true;
      st.casesUnlocked["0103"] = true;
      say("참고철을 정리했습니다. 모니터에 #0103 급식 쌀 사건이 열렸습니다.");
    }
    if (id === "graph-0101") {
      say("같은 회선 02-718-4410. 끝자리 4410을 금고에 써 보세요.");
    }
    if (id === "sort-0103") {
      if (hooks.onOpenCase) hooks.onOpenCase("0103");
    }
    if (id === "labels-0104") {
      if (hooks.onOpenCase) hooks.onOpenCase("0104");
    }
    if (id === "sort-0107") {
      if (hooks.onOpenCase) hooks.onOpenCase("0107");
    }
    if (id === "numberline") {
      give("digit-04");
      say("미래담·한길 두 회사가 정확히 0.4%p 차이입니다. 숫자 카드 04를 얻었습니다. 본 사건을 수사하세요.");
      if (hooks.onOpenCase) hooks.onOpenCase("0114");
    }
    if (id === "deduction") {
      say("추론 보드가 맞았습니다. 숫자 카드 두 장으로 출입 암호를 만드세요.");
    }
    if (id === "exit") {
      if (global.AudioCtl && AudioCtl.doorUnlock) AudioCtl.doorUnlock();
      else if (global.AudioCtl && AudioCtl.success) AudioCtl.success();
      var door = document.querySelector(".hs-door");
      if (door) door.classList.add("unlocking");
      say("출입문이 열렸습니다!");
      setTimeout(completeEscape, 700);
      refresh();
      return;
    }
    resumeTimer();
    refresh();
  }

  function requestCase(id) {
    if (!caseUnlocked(id)) {
      say("아직 잠긴 사건입니다.");
      return;
    }
    if (caseDone(id)) {
      caseReview(id);
      return;
    }
    var gate = gatePuzzle(id);
    if (gate && !solved(gate)) {
      openPuzzle(gate);
      return;
    }
    if (hooks.onOpenCase) hooks.onOpenCase(id);
  }

  function useHint(puzzleId) {
    if (!st) return;
    var max = RD().meta.hintMax || 3;
    if (st.hintsUsed >= max) {
      toast("달이 힌트를 모두 썼습니다.");
      return;
    }
    st.hintsUsed += 1;
    st.remaining = Math.max(0, st.remaining - (RD().meta.hintTimeCost || 15));
    paintClock();
    paintHud();
    var tier = Math.min(3, st.hintsUsed);
    if (puzzleId && st.fails[puzzleId] >= 2) tier = 3;
    var text = global.Puzzles ? Puzzles.hintText(puzzleId || "safe", tier, st) : "";
    if (global.AudioCtl) AudioCtl.chime();
    toast("달이 힌트 (" + tier + "/3, −15초): " + text);
    var box = $("dali-hint-box");
    if (box) {
      box.hidden = false;
      box.innerHTML = "<strong>달이 AI 분석</strong><p>" + escapeHtml(text) + "</p>";
    }
  }

  function onCaseComplete(result, caseObj) {
    if (!st || !caseObj) return;
    st.casesDone[caseObj.id] = {
      correct: !!(result && result.correct),
      stamp: result && (result.stamp || result.chosen),
      chain: global.Casework && Casework.chainHtml ? Casework.chainHtml() : ""
    };
    if (!(result && result.correct)) st.mistakes += 1;
    if (caseObj.id === "0101") {
      say("같은 전화의 끝 네 자리를 기억하세요. 코르크 보드와 봉투를 살피세요.");
    }
    if (caseObj.id === "0103") {
      st.casesUnlocked["0104"] = true;
      say("#0104 투수콘크리트 사건이 모니터에 열렸습니다.");
    }
    if (caseObj.id === "0104") {
      give("digit-91");
      st.casesUnlocked["0107"] = true;
      say("낙찰예정 정수 91 카드를 얻었습니다. #0107이 열렸습니다.");
    }
    if (caseObj.id === "0107") {
      st.casesUnlocked["0114"] = true;
      say("최종 사건 #0114 시설공사가 열렸습니다.");
    }
    if (caseObj.id === "0114") {
      say("투찰 등차를 확인했다면 추론 보드로 소관 기관을 가리세요.");
      if (solved("numberline") && !solved("deduction")) {
        /* board waits on cork/desk after return */
      }
    }
    refresh();
  }

  function afterResultReturn() {
    if (!st || st.ended) return;
    showRoom();
    resumeTimer();
    if (caseDone("0114") && solved("numberline") && !solved("deduction")) {
      openPuzzle("deduction");
    }
  }

  function showRoom() {
    if (global.UI) UI.showScreen("screen-room");
    var hud = $("escape-hud");
    if (hud) hud.hidden = false;
    refresh();
  }

  function tick() {
    if (!st || !st.running || st.ended) return;
    st.remaining -= 0.25;
    if (st.remaining <= 0) {
      st.remaining = 0;
      paintClock();
      timeOver();
      return;
    }
    paintClock();
    var face = $("room-clock-face");
    if (face) face.textContent = formatClock(st.remaining);
  }

  function startTimer() {
    stopTimer();
    st.running = true;
    tickTimer = setInterval(tick, 250);
    paintClock();
  }
  function stopTimer() {
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = null;
    if (st) st.running = false;
  }
  function pauseTimer() {
    if (st) st.running = false;
  }
  function resumeTimer() {
    if (st && !st.ended) st.running = true;
  }

  function grade() {
    var used = ((RD().meta.stageSeconds || 660) - st.remaining) * 1000;
    st.clearMs = Math.max(0, Math.round(used));
    var allCorrect = (RD().meta.round || []).every(function (id) {
      return st.casesDone[id] && st.casesDone[id].correct;
    });
    if (st.ending === "timeover") {
      st.stars = 0;
      return;
    }
    if (allCorrect && st.mistakes === 0 && st.skips === 0) {
      st.ending = "perfect";
      st.stars = 3;
    } else if (st.mistakes <= 1) {
      st.ending = "mistakes";
      st.stars = 2;
    } else {
      st.ending = "mistakes";
      st.stars = 1;
    }
  }

  function completeEscape() {
    if (!st || st.ended) return;
    stopTimer();
    st.ended = true;
    if (!st.ending) st.ending = "perfect";
    grade();
    persistBest();
    if (hooks.onEnd) hooks.onEnd(st);
  }

  function timeOver() {
    if (!st || st.ended) return;
    stopTimer();
    st.ended = true;
    st.ending = "timeover";
    st.stars = 0;
    st.clearMs = (RD().meta.stageSeconds || 660) * 1000;
    persistBest();
    say("제한 시간이 끝났습니다.");
    if (hooks.onEnd) hooks.onEnd(st);
  }

  function fresh() {
    var meta = RD().meta || {};
    return {
      remaining: meta.stageSeconds || 660,
      running: false,
      inventory: [],
      flags: { cabinetOpen: false },
      casesUnlocked: { "0101": true },
      casesDone: {},
      solved: {},
      fails: {},
      hintsUsed: 0,
      skips: 0,
      mistakes: 0,
      startedAt: Date.now(),
      ended: false,
      ending: null,
      stars: 0,
      clearMs: 0
    };
  }

  function ensureDom() {
    /* screens and hud are in index.html */
  }

  function enter() {
    data = global.ROOM_DATA;
    st = fresh();
    selectedItem = null;
    showRoom();
    showCorkBrief();
    startTimer();
    if (global.AudioCtl && AudioCtl.setTense) AudioCtl.setTense(false);
    refresh();
    say("수사본부에 들어왔습니다. 램프와 서랍부터 살피세요.");
  }

  function stop() {
    stopTimer();
    if (global.Puzzles) Puzzles.unmount();
    var hud = $("escape-hud");
    if (hud) hud.hidden = true;
    st = null;
  }

  function init(h) {
    hooks = h || {};
    data = global.ROOM_DATA;
    ensureDom();
    var btnN = $("btn-room-notebook");
    if (btnN) btnN.onclick = function () { if (st && !st.ended) notebook(); };
    var btnH = $("btn-room-hint");
    if (btnH) btnH.onclick = function () {
      var pid = global.Puzzles && Puzzles.current();
      if (!pid) {
        if (!solved("uv-envelope") && hasItem("uv-lamp") && hasItem("sealed-bid")) pid = "uv-envelope";
        else if (!solved("safe") && (solved("uv-envelope") || caseDone("0101"))) pid = "safe";
        else if (hasItem("brass-key") && !solved("timeline")) pid = "timeline";
        else if (caseDone("0114") && !solved("deduction")) pid = "deduction";
        else if (solved("deduction") && !solved("exit")) pid = "exit";
        else pid = "safe";
      }
      useHint(pid);
    };
    var back = $("btn-back-room");
    if (back) back.onclick = function () {
      if (global.AudioCtl) AudioCtl.click();
      if (global.Action && Action.stopAll) Action.stopAll();
      if (global.Puzzles) Puzzles.unmount();
      afterResultReturn();
    };
    document.addEventListener("click", function (e) {
      var t = e.target.closest && e.target.closest(".inv-item");
      if (!t || !st) return;
      /* combine: if one selected and click another */
      var id = t.getAttribute("data-id");
      if (selectedItem && selectedItem !== id) {
        var a = [selectedItem, id].sort().join("+");
        if (a === "sealed-bid+uv-lamp" && !solved("uv-envelope")) {
          e.stopPropagation();
          openPuzzle("uv-envelope");
        }
      }
    }, true);
  }

  global.Room = {
    init: init,
    enter: enter,
    stop: stop,
    refresh: refresh,
    pauseTimer: pauseTimer,
    resumeTimer: resumeTimer,
    onCaseComplete: onCaseComplete,
    afterResultReturn: afterResultReturn,
    requestCase: requestCase,
    openPuzzle: openPuzzle,
    showRoom: showRoom,
    give: give,
    hasItem: hasItem,
    solved: function (id) { return solved(id); },
    notebook: function () { notebook(); },
    getState: function () { return st; },
    formatClock: formatClock,
    useHint: useHint,
    /* QA helpers — still go through the same solvers */
    qaSolve: function (id) {
      if (!st) return;
      onSolved(id, { qa: true });
    },
    qaGive: give
  };
})(window);
