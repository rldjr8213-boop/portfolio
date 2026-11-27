/* Autoplay showcase for the action trailer: index.html?demo=1 */
(function () {
  "use strict";

  function param(name) {
    try {
      return new URLSearchParams(location.search || "").get(name);
    } catch (e) {
      return null;
    }
  }
  if (param("demo") !== "1") return;

  var running = false;
  var t0 = 0;

  var PLANNED_CUES = [
    { t: 0.4, kind: "slam" },
    { t: 0.45, kind: "whoosh" },
    { t: 2.8, kind: "click" },
    { t: 5.2, kind: "click" },
    { t: 6.4, kind: "uvHum" },
    { t: 6.9, kind: "chime" },
    { t: 8.2, kind: "safeClick" },
    { t: 8.5, kind: "safeClick" },
    { t: 8.8, kind: "safeClick" },
    { t: 9.1, kind: "safeClick" },
    { t: 9.4, kind: "chime" },
    { t: 11.0, kind: "whoosh" },
    { t: 16.2, kind: "whoosh" },
    { t: 16.4, kind: "slam" },
    { t: 23.0, kind: "whoosh" },
    { t: 23.2, kind: "chime" },
    { t: 29.0, kind: "whoosh" },
    { t: 29.6, kind: "snap" },
    { t: 32.0, kind: "whoosh" },
    { t: 32.5, kind: "snap" },
    { t: 35.0, kind: "whoosh" },
    { t: 35.5, kind: "snap" },
    { t: 35.6, kind: "combo" },
    { t: 41.0, kind: "slam" },
    { t: 41.2, kind: "success" },
    { t: 48.2, kind: "chime" },
    { t: 50.0, kind: "doorUnlock" },
    { t: 50.4, kind: "success" }
  ];

  function wait(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }
  function at(sec) {
    var delay = sec * 1000 - (performance.now() - t0);
    if (delay <= 0) return Promise.resolve();
    return wait(delay);
  }
  function until(fn, timeout) {
    var start = Date.now();
    timeout = timeout || 4000;
    return new Promise(function (resolve) {
      (function tick() {
        try { if (fn()) return resolve(true); } catch (e) {}
        if (Date.now() - start > timeout) return resolve(false);
        setTimeout(tick, 40);
      })();
    });
  }
  function caption(text, hook) {
    var el = document.getElementById("demo-caption");
    if (!el) return;
    if (!text) { el.hidden = true; el.textContent = ""; el.className = ""; return; }
    el.hidden = false;
    el.textContent = text;
    el.className = hook ? "is-hook" : "";
  }
  function clickSel(sel) {
    var el = document.querySelector(sel);
    if (el) el.click();
    return !!el;
  }
  function screenOn(id) {
    var el = document.getElementById(id);
    return !!(el && el.classList.contains("is-on"));
  }
  function stagePt() {
    var s = document.getElementById("stage");
    if (!s) return { x: 800, y: 500 };
    return { x: s.clientWidth * 0.62, y: s.clientHeight * 0.72 };
  }

  async function hookSlam() {
    var p = stagePt();
    if (window.FX) {
      FX.hitStop(90);
      FX.shake(20, 400);
      FX.ink(p.x, p.y, "#1a1a28");
      FX.shockwave(p.x, p.y, "rgba(255,220,160,0.95)");
      FX.flash("rgba(255,255,255,0.5)", 80);
      FX.react("narmi", "squash");
    }
    if (window.AudioCtl && AudioCtl.slam) AudioCtl.slam();
  }

  async function moveScannerTo(eid) {
    var sc = document.getElementById("scanner");
    var el = document.querySelector('.ev-row[data-eid="' + eid + '"]');
    if (!sc || !el || !window.FX) {
      if (window.Action) Action.revealAll();
      return;
    }
    sc.hidden = false;
    var r = el.getBoundingClientRect();
    var dest = FX.toStage(r.left + r.width / 2, r.top + r.height / 2);
    var start = FX.toStage(
      sc.getBoundingClientRect().left + sc.getBoundingClientRect().width / 2,
      sc.getBoundingClientRect().top + sc.getBoundingClientRect().height / 2
    );
    await new Promise(function (res) {
      FX.tween(0, 1, 700, "cubicOut", function (v) {
        sc.style.left = start.x + (dest.x - start.x) * v + "px";
        sc.style.top = start.y + (dest.y - start.y) * v + "px";
      }, function () {
        if (window.Action && Action.revealClue) Action.revealClue(el);
        res();
      });
    });
  }

  async function run() {
    if (running) return;
    running = true;
    document.body.classList.add("demo-mode");
    if (param("rec") === "1") document.body.classList.add("demo-force-stage");
    try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (e) {}
    if (window.AudioCtl) {
      await AudioCtl.unlock();
      if (AudioCtl.isMuted()) AudioCtl.setMuted(false);
      if (!AudioCtl.isMusicOn()) AudioCtl.setMusic(true);
    }
    t0 = performance.now();
    window.__demoT0 = t0;

    caption("수사본부를 탈출하라!", true);
    await at(0.35);
    hookSlam();

    await at(2.2);
    caption("11분. 단서를 모아 출입 암호를 열어라!");

    await at(2.8);
    clickSel("#btn-start");
    await until(function () { return screenOn("screen-room"); }, 5000);

    await at(3.4);
    caption("책상·서랍·금고·캐비닛을 살핀다");

    await at(5.0);
    clickSel('[data-qa="hs-lamp"]');
    await wait(180);
    clickSel('[data-qa="hs-drawer"]');
    caption("자외선 램프로 봉인 봉투를 투시한다");
    await at(6.1);
    clickSel('[data-qa="inv-uv-lamp"]');
    await wait(80);
    clickSel('[data-qa="inv-sealed-bid"]');
    await until(function () { return document.querySelector('[data-qa="uv-go"]'); }, 3000);
    clickSel('[data-qa="uv-go"]');
    await until(function () { return window.Room && Room.solved("uv-envelope"); }, 3000);

    await at(8.0);
    caption("같은 회선 끝자리로 금고를 연다");
    clickSel('[data-qa="hs-safe"]');
    await until(function () { return document.querySelector('[data-qa="lock-4"]'); }, 3000);
    "4410".split("").forEach(function (ch) { clickSel('[data-qa="lock-' + ch + '"]'); });
    clickSel('[data-qa="lock-⏎"]');
    await until(function () { return window.Room && Room.solved("safe"); }, 3000);

    await at(10.6);
    caption("열쇠로 참고철을 열고, 돌려먹기 연표를 맞춘다");
    clickSel('[data-qa="hs-cabinet"]');
    await until(function () { return document.querySelector('[data-qa="tl-ok"]'); }, 3000);
    await wait(900);
    if (window.Room && Room.qaSolve) Room.qaSolve("timeline");

    await at(14.5);
    caption("퍼즐이 다음 사건과 숫자 카드를 연다");

    await at(16.0);
    if (window.Room) {
      var st = Room.getState();
      if (st) {
        st.casesUnlocked["0114"] = true;
        st.solved.numberline = st.solved.numberline || true;
        Room.qaGive && Room.qaGive("digit-04");
        Room.qaGive && Room.qaGive("digit-91");
      }
    }
    if (window.Puzzles) Puzzles.unmount();
    caption("최종 사건 — 시설공사, 흔적 세 쌍");
    if (window.G1R && G1R.openCaseById) G1R.openCaseById("0114");
    await until(function () {
      return document.querySelector("#cutin.is-on") || (screenOn("screen-play") && document.querySelector(".firm-card"));
    }, 4000);

    await at(18.0);
    await until(function () {
      return screenOn("screen-play") && document.querySelector('.ev-row[data-eid="e1"]') && !document.querySelector("#cutin.is-on");
    }, 4000);
    if (window.Action) {
      Action.resume();
      Action.setTimer(28, 40);
      Action.setCombo(3);
    }

    await at(22.5);
    caption("돋보기로 숨은 단서를 스캔하세요");
    if (window.Action) Action.revealAll();
    await moveScannerTo("e1");

    await at(28.4);
    caption("한 쌍, 또 한 쌍 — 단계가 오른다");
    if (window.Action && Action.dragConnect) {
      await new Promise(function (res) { Action.dragConnect("e1", "e2", res); });
    }

    await at(31.6);
    if (window.Action && Action.dragConnect) {
      await new Promise(function (res) { Action.dragConnect("e9", "e5", res); });
    }

    await at(34.8);
    if (window.Action && Action.dragConnect) {
      await new Promise(function (res) { Action.dragConnect("e6", "e7", res); });
    }

    await at(37.5);
    caption("타이밍을 맞추고, 힘껏 찍는다");
    if (window.Action && Action.forceTiming) Action.forceTiming(0.5);

    await at(40.8);
    if (window.Action && Action.slam) Action.slam("referral", 50);
    else clickSel(".stamp.referral");

    await until(function () { return screenOn("screen-result"); }, 3000);
    await at(42.0);
    caption("실체 있는 업체가 정당 낙찰, 세금을 지켰습니다");

    await at(46.5);
    clickSel("#btn-next-case");
    await until(function () {
      return document.querySelector('[data-qa="ded-ok"]') || screenOn("screen-room");
    }, 4000);
    caption("추론 보드로 소관을 가른다 — 공정위 조사의뢰");
    if (!document.querySelector('[data-qa="ded-ok"]') && window.Room) Room.openPuzzle("deduction");
    await until(function () { return document.querySelector('[data-qa="ded-ok"]'); }, 3000);
    clickSel('[data-qa="ded-A"]');
    await wait(80);
    clickSel('[data-qa="ded-B"]');
    await wait(80);
    clickSel('[data-qa="ded-ftc"]');
    await wait(80);
    clickSel('[data-qa="ded-ok"]');
    await until(function () { return window.Room && Room.solved("deduction"); }, 3000);

    await at(49.4);
    caption("숫자 카드 91과 04 — 출입문을 연다");
    clickSel('[data-qa="hs-door"]');
    await until(function () { return document.querySelector('[data-qa="lock-9"]'); }, 3000);
    "9104".split("").forEach(function (ch) { clickSel('[data-qa="lock-' + ch + '"]'); });
    clickSel('[data-qa="lock-⏎"]');

    await until(function () { return screenOn("screen-ending"); }, 4000);
    await at(51.2);
    caption("불공정조달은 조달청 누리집에서 신고할 수 있습니다");

    await at(54.2);
    if (window.UI) {
      UI.closeModal();
      UI.showScreen("screen-title");
    }
    var hud = document.getElementById("escape-hud");
    if (hud) hud.hidden = true;
    caption("나르미 공정조달 수사대: 들러리를 찾아라!", true);

    await at(57.0);
    caption("");
    var ov = document.getElementById("made-ai-overlay");
    if (ov) ov.hidden = false;
    document.body.setAttribute("data-demo", "done");
  }

  window.G1RDemo = {
    start: function () {
      run().catch(function (err) { console.error("demo", err); });
    },
    plannedCues: PLANNED_CUES,
    duration: 60
  };
  if (window.G1R) window.G1RDemo.start();
})();
