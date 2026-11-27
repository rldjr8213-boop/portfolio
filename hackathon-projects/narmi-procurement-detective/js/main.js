/* Boot, game flow, persistence. 100% offline, file:// safe. */
(function () {
  "use strict";

  var bank = window.CASE_BANK;
  var state = null;

  function freshState(mode, cases) {
    return {
      mode: mode || "round",
      queue: cases.slice(),
      index: 0,
      score: 0,
      correct: 0,
      total: cases.length,
      daliLeft: 3,
      taxSaved: 0,
      outcomes: [],
      practiceId: null,
      escape: mode !== "practice",
      escapeState: null,
    };
  }

  function current() {
    return state.queue[state.index];
  }

  function persistBest(score) {
    try {
      var best = Number(localStorage.getItem("g1r-best") || 0);
      if (score > best) localStorage.setItem("g1r-best", String(score));
    } catch (e) {}
  }

  function paintHud() {
    UI.setCounter(state.index + 1, state.total, state.score, state.mode);
    UI.setDaliLeft(state.daliLeft);
  }

  function openCase(opts) {
    var cs = current();
    if (!cs) return finish();
    function go() {
      UI.showScreen("screen-play");
      UI.loadCase(cs, bank, Object.assign({
        skipTutorial: state.mode === "practice" && !cs.tutorial
      }, opts || {}));
      paintHud();
    }
    if (opts && opts.skipWipe) go();
    else if (window.Action && Action.wipe) Action.wipe(go);
    else go();
  }

  function finish() {
    if (window.Action) Action.stopAll();
    var hud = document.getElementById("escape-hud");
    if (hud) hud.hidden = true;
    if (window.Puzzles) Puzzles.unmount();
    persistBest(state.score);
    if (state.mode === "practice") {
      UI.showScreen("screen-title");
      UI.showBank(bank, startPractice, function () {});
      return;
    }
    UI.showEnding(
      state,
      function () {
        AudioCtl.click();
        startRound();
      },
      function () {
        AudioCtl.click();
        UI.showBank(bank, startPractice);
      },
      function () {
        AudioCtl.click();
        UI.showMaking(bank);
      }
    );
  }

  function presentResult(result) {
    var cs = current();
    state.score += result.points;
    if (result.correct) state.correct += 1;
    if (result.correct && result.outcome) {
      state.outcomes.push({
        title: cs.title,
        winner: result.outcome.winner,
        taxSavedEok: result.outcome.taxSavedEok || 0,
      });
      state.taxSaved += Number(result.outcome.taxSavedEok) || 0;
    }
    if (result.correct) {
      if (window.Action && Action.bumpCombo) {
        /* stamp success extends streak */
      }
      if (window.FX) {
        FX.react("narmi", "bounce");
        FX.confetti(800, 400);
      }
      AudioCtl.success();
    } else {
      if (window.Action && Action.setCombo) Action.setCombo(0);
      AudioCtl.caution();
    }
    paintHud();
    var last = state.index >= state.total - 1;
    var label = last
      ? state.mode === "practice"
        ? "사건은행으로"
        : "오늘의 결과"
      : "다음 사건";
    if (window.Action) Action.pause();
    if (state.escape && window.Room) {
      Room.pauseTimer();
      Room.onCaseComplete(result, cs);
      UI.showResult(result, cs, function () {
        AudioCtl.click();
        Room.afterResultReturn();
      }, "수사본부로");
      return;
    }
    UI.showResult(result, cs, function () {
      AudioCtl.click();
      if (last) finish();
      else {
        state.index += 1;
        openCase();
      }
    }, label);
  }

  function onStamp(stamp, extras) {
    extras = extras || {};
    var cs = current();
    if (window.Action && !extras.timeout && extras.combo == null) {
      extras.combo = Action.comboMul();
    }
    if (extras.stepMistakes == null && window.Casework && Casework.mistakes) extras.stepMistakes = Casework.mistakes();
    var result = Engine.judge(cs, stamp, extras);
    presentResult(result);
  }

  function onTimeout() {
    if (!state) return;
    var cs = current();
    if (window.FX) FX.react("dali", "shake");
    var result = Engine.judge(cs, null, { timeout: true });
    presentResult(result);
  }

  function onDali() {
    if (window.Room && window.Puzzles && Puzzles.current()) {
      Room.useHint(Puzzles.current());
      return;
    }
    if (!state || state.daliLeft <= 0) return;
    state.daliLeft -= 1;
    UI.setDaliLeft(state.daliLeft);
    var report = Engine.analyze(current(), bank);
    AudioCtl.chime();
    UI.showDaliAnalysis(report, state.daliLeft);
  }

  function startRound() {
    var cases = Engine.defaultRound(bank);
    state = freshState("round", cases);
    if (window.Room) {
      Room.enter();
      return;
    }
    openCase();
  }

  function openCaseById(id) {
    if (!state) return;
    var i = -1;
    for (var n = 0; n < state.queue.length; n++) {
      if (state.queue[n].id === id) { i = n; break; }
    }
    if (i < 0) {
      var cs = Engine.caseById(bank, id);
      if (!cs) return;
      state.queue.push(cs);
      state.total = state.queue.length;
      i = state.queue.length - 1;
    }
    state.index = i;
    if (window.Room) Room.pauseTimer();
    openCase({ skipWipe: id !== "0114" });
    if (window.Room) {
      var hud = document.getElementById("escape-hud");
      if (hud) hud.hidden = false;
      Room.resumeTimer();
    }
  }

  function onEscapeEnd(est) {
    if (!state) return;
    state.escapeState = est;
    finish();
  }

  function startDemoRound() {
    startTrailerRound();
  }

  function startTrailerRound() {
    startRound();
  }

  function startPractice(id) {
    var cs = Engine.caseById(bank, id);
    if (!cs) return;
    state = freshState("practice", [cs]);
    state.daliLeft = 3;
    openCase();
  }

  function bindChrome() {
    document.getElementById("btn-start").addEventListener("click", function () {
      AudioCtl.unlock().then(function () {
        AudioCtl.click();
        if (document.body.classList.contains("demo-mode")) startDemoRound();
        else startRound();
      });
    });
    document.getElementById("btn-bank-title").addEventListener("click", function () {
      AudioCtl.unlock();
      AudioCtl.click();
      UI.showBank(bank, startPractice);
    });
    document.getElementById("btn-making-title").addEventListener("click", function () {
      AudioCtl.click();
      UI.showMaking(bank);
    });
    document.getElementById("btn-dali").addEventListener("click", onDali);
    document.getElementById("btn-sound").addEventListener("click", function () {
      AudioCtl.unlock();
      AudioCtl.setMuted(!AudioCtl.isMuted());
      this.classList.toggle("is-on", !AudioCtl.isMuted());
      this.textContent = AudioCtl.isMuted() ? "🔇" : "🔊"; this.title = AudioCtl.isMuted() ? "소리 끔" : "소리";
      AudioCtl.click();
    });
    document.getElementById("btn-bank").addEventListener("click", function () {
      AudioCtl.click();
      UI.showBank(bank, startPractice);
    });
    document.getElementById("btn-making").addEventListener("click", function () {
      AudioCtl.click();
      UI.showMaking(bank);
    });
    document.getElementById("btn-home").addEventListener("click", function () {
      AudioCtl.click();
      if (window.Action) Action.stopAll();
      if (window.Room) Room.stop();
      UI.closeModal();
      UI.showScreen("screen-title");
    });
    UI.bindStamps(onStamp);
  }

  function boot() {
    if (!bank || !bank.cases) {
      document.body.innerHTML =
        "<p style='padding:24px;font-family:sans-serif'>사건은행 데이터를 불러오지 못했습니다. js/cases-data.js 파일을 함께 두었는지 확인해 주세요.</p>";
      return;
    }
    UI.init();
    if (window.Action) {
      Action.init({
        onStamp: onStamp,
        onTimeout: onTimeout,
      });
    }
    if (window.Room) {
      Room.init({
        onOpenCase: openCaseById,
        onEnd: onEscapeEnd,
      });
    }
    bindChrome();
    var soundBtn = document.getElementById("btn-sound");
    if (soundBtn) {
      soundBtn.classList.toggle("is-on", !AudioCtl.isMuted());
      soundBtn.textContent = AudioCtl.isMuted() ? "🔇" : "🔊"; soundBtn.title = AudioCtl.isMuted() ? "소리 끔" : "소리";
    }
    UI.showScreen("screen-title");
    window.G1R = {
      startRound: startRound,
      startDemoRound: startDemoRound,
      startTrailerRound: startTrailerRound,
      startPractice: startPractice,
      onStamp: onStamp,
      onTimeout: onTimeout,
      onDali: onDali,
      openCase: openCase,
      openCaseById: openCaseById,
      bank: bank,
      getState: function () {
        return state;
      },
      Room: window.Room,
    };
    if (window.G1RDemo && typeof window.G1RDemo.start === "function") {
      window.G1RDemo.start();
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
