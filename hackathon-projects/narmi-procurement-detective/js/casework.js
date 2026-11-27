/* v6.1 case workflow — 근거가 게임 순서대로 제시되는 사건기록함.
   ① 흔적 잇기(카드만으로) → ② 필수 자료 확인(흔적을 다 이으면 도착) → ③ 판단 메모(문제마다 '근거 보기')
   → ④ 수사 수첩 확인 후 도장. 자료는 단계마다 '새 자료 도착'으로 열리고, 언제든 다시 볼 수 있습니다.
   검토 단계(②·③) 동안에는 사건 시계가 멈춥니다. Offline, no external requests. */
(function (global) {
  "use strict";

  var cs = null, st = null;
  var KIND = {
    notice: "공고문", log: "투찰 로그", meta: "파일 속성", bond: "보증금 내역", registry: "등기·현황",
    index: "시세·지수", agreement: "협정서", report: "보고서", contract: "계약·단가", calc: "대조표", card: "카드 발췌"
  };
  var DUP_KINDS = { log: 1, meta: 1, bond: 1, calc: 1 };
  var FACT_LABEL = {
    bidLog: "투찰 로그", fileMeta: "파일 속성", bond: "입찰보증금", costSheet: "산출내역서", priceBasis: "가격 근거",
    quoteForm: "견적서", officers: "임원·관계", subcontract: "하도급", factory: "생산 기록", qualify: "적격심사",
    certificate: "인증", region: "참여 지역", office: "사무실", history: "인력·이력"
  };
  var CIRC = ["①", "②", "③", "④", "⑤", "⑥"];

  function $(s, r) { return (r || document).querySelector(s); }
  function $all(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function docs() { return (cs && cs.documents) || []; }
  function steps() { return (cs && cs.steps) || []; }
  function required() { return (cs && cs.requiredDocs) || []; }
  function docById(id) { var d = docs(); for (var i = 0; i < d.length; i++) if (d[i].id === id) return d[i]; return null; }
  function stepById(id) { var s = steps(); for (var i = 0; i < s.length; i++) if (s[i].id === id) return i; return -1; }
  function comp(id) { var c = (cs && cs.companies) || []; for (var i = 0; i < c.length; i++) if (c[i].id === id) return c[i]; return null; }
  function shortName(n) { return String(n || "").replace(/\s*주식회사$/, ""); }
  function trailer() { return document.body.classList.contains("trailer-v2"); }
  function has() { return !!cs && (docs().length > 0 || steps().length > 0); }
  function need() { return (global.Action && Action.linksNeeded) ? Action.linksNeeded() : (cs.linksNeeded || 1); }
  function linked() { return (global.UI && UI.lockedCount) ? UI.lockedCount() : 0; }

  function begin(c) {
    cs = c;
    st = { linksDone: false, read: {}, unlocked: {}, fresh: {}, stepIdx: 0, entered: -1, mistakes: 0,
           answers: [], wrong: {}, ready: false, ret: null, memoOpen: false };
    docs().forEach(function (d) { if (d.unlock === "start") st.unlocked[d.id] = true; });
    render();
  }

  function reqLeft() { return required().filter(function (id) { return !st.read[id]; }); }
  function phase() {
    if (!st) return "links";
    if (!st.linksDone) return "links";
    if (reqLeft().length) return "docs";
    if (st.stepIdx < steps().length) return "memo";
    return "stamp";
  }

  function unlock(ids, cue) {
    var added = [];
    ids.forEach(function (id) {
      if (!st.unlocked[id]) { st.unlocked[id] = true; st.fresh[id] = true; added.push(id); }
    });
    if (added.length && cue && !trailer()) {
      var t = added.map(function (id) { var d = docById(id); return "「" + (d ? d.title : id) + "」"; }).join(", ");
      if (global.Action && Action.showBanner) Action.showBanner("📁 새 자료 도착 — " + t);
      if (global.AudioCtl && AudioCtl.chime) AudioCtl.chime();
    }
    return added;
  }

  /* phase bookkeeping: unlock per-step evidence, finish when everything is done */
  function sync() {
    if (!cs || !st) return;
    var ph = phase();
    if (ph === "memo" && st.entered !== st.stepIdx) {
      st.entered = st.stepIdx;
      var sid = steps()[st.stepIdx].id;
      unlock(docs().filter(function (d) { return d.unlock === sid; }).map(function (d) { return d.id; }), true);
    }
    if (ph === "stamp" && !st.ready) markReady();
    render();
    bubble();
  }

  function bubble() {
    if (!global.UI || !st || trailer()) return;
    var ph = phase();
    if (ph === "docs") {
      var d = docById(reqLeft()[0]);
      UI.setBubble("사건기록함에 새 자료가 왔어요. 위의 ‘자료 열기’로 「" + (d ? d.title : "") + "」를 읽어 보세요.");
    } else if (ph === "memo") {
      UI.setBubble("판단 메모를 풀 차례예요. 막히면 ‘근거 보기’를 누르세요.");
    }
  }

  function linksDone() {
    if (!cs || !st || st.linksDone) { render(); return; }
    st.linksDone = true;
    if (!has() || trailer()) { st.stepIdx = steps().length; markReady(); render(); return; }
    if (global.Action && Action.pause) Action.pause();
    unlock(docs().filter(function (d) { return d.unlock === "links"; }).map(function (d) { return d.id; }), true);
    sync();
  }

  function markReady() {
    if (st.ready) return;
    st.ready = true;
    if (global.Action && Action.resume) Action.resume();
    if (global.UI && UI.unlockStamps) UI.unlockStamps();
    if (global.Action && Action.startStampGauge) Action.startStampGauge();
    if (global.UI) UI.setBubble(trailer() || !has() ? "타이밍에 맞춰 도장을 힘껏 찍으세요!" : "근거가 모두 모였어요. 「🔨 도장 찍기」를 눌러 판단을 고르세요!");
    render();
  }

  /* ---------------- guide bar (replaces the tiny tabs) ---------------- */
  function instruction() {
    var ph = phase(), n = need(), k = linked(), tut = cs.tutorial;
    if (ph === "links") {
      return {
        text: (tut ? "👉 비추고, 반짝이는 칸 2개를 이어요" : "👉 같은 흔적 2개를 눌러 이어요") + " (" + Math.min(k, n) + "/" + n + ")",
        sub: "돋보기로 흐린 칸을 비춘 뒤, 같은 칸 두 개를 차례로 누르세요.",
        act: tut ? null : { label: "💡 한 칸 알려 줘", fn: hintOne, qa: "cg-hint-one", ghost: true }
      };
    }
    if (ph === "docs") {
      var d = docById(reqLeft()[0]);
      return {
        text: "👉 새 자료를 열어 보세요",
        sub: (tut ? "튜토리얼: ‘자료 열기’를 누르고, 다 읽으면 X·ESC·바깥 클릭으로 닫으세요. " : "") + d.desc + " (검토 중에는 시계가 멈춥니다)",
        act: { label: "📄 자료 열기", fn: function () { openDoc(d.id); }, qa: "cg-open-doc" }
      };
    }
    if (ph === "memo") {
      var s = steps()[st.stepIdx];
      return {
        text: "👉 질문 " + (st.stepIdx + 1) + "/" + steps().length + "에 답하세요",
        sub: (tut ? "튜토리얼: 메모 창의 ‘근거 보기’를 누르면 이 문제에 필요한 기록이 강조되어 열립니다. " : "") + "문제에 필요한 근거는 메모 창의 ‘근거 보기’로 바로 열 수 있습니다.",
        act: { label: "✏️ 질문 풀기", fn: openMemo, qa: "cg-open-memo" }
      };
    }
    return {
      text: "👉 도장을 골라 찍으세요",
      sub: (tut ? "튜토리얼: 이은 흔적·읽은 자료·메모 답은 📁 사건기록함의 수사 수첩에서 다시 볼 수 있어요. " : "근거는 📁 사건기록함 › 수사 수첩에서 다시 볼 수 있습니다. ") + "판정은 고른 도장으로 정해지고, 타이밍은 보너스 점수일 뿐입니다.",
      act: { label: "🔨 도장 찍기", fn: function () { openStamp(); }, qa: "cg-stamp", big: true }
    };
  }

  function render() {
    var host = $("#case-tools");
    if (!host) return;
    if (!cs || !has() || !st) { host.innerHTML = ""; host.hidden = true; return; }
    host.hidden = false;
    var ph = phase(), order = ["links", "docs", "memo", "stamp"], cur = order.indexOf(ph);
    var rq = required().length, sn = steps().length;
    /* v6.3: three icon steps — 🔗 잇기 → 📄 확인(자료+질문) → 🔨 도장 */
    var labels = [
      ["🔗", "잇기", Math.min(linked(), need()) + "/" + need()],
      ["📄", "확인", ""],
      ["🔨", "도장", ""]
    ];
    var cur3 = cur <= 0 ? 0 : cur <= 2 ? 1 : 2;
    var chips = labels.map(function (l, i) {
      var state = i < cur3 ? "is-done" : i === cur3 ? "is-now" : "";
      return '<span class="cg-chip ' + state + '" title="' + l[1] + '"><b>' + l[0] + "</b>" + '<span class="cg-lbl">' + l[1] + "</span>" + (l[2] ? "<em>" + l[2] + "</em>" : "") + "</span>";
    }).join('<i class="cg-arrow" aria-hidden="true">›</i>');
    var ins = instruction();
    var freshN = Object.keys(st.fresh).filter(function (k) { return st.fresh[k]; }).length;
    var unl = docs().filter(function (d) { return st.unlocked[d.id]; }).length;
    host.innerHTML =
      '<div class="cg-steps" aria-label="수사 단계">' + chips + "</div>" +
      '<div class="cg-body"><div class="cg-now">' + esc(ins.text) + '<small class="cg-sub">' + esc(ins.sub) + "</small></div>" +
      (ins.act ? '<button type="button" class="btn ' + (ins.act.ghost ? "ghost" : "primary") + (ins.act.big ? " cg-stamp-btn" : "") + ' cg-act" data-qa="' + ins.act.qa + '">' + esc(ins.act.label) + "</button>" : "") +
      '<button type="button" class="cg-records' + (freshN ? " has-new" : "") + '" data-qa="cg-records" title="사건기록함 · 자료 ' + unl + "/" + docs().length + '">📁 기록함<span class="cg-count">' + unl + "/" + docs().length + "</span>" +
      (freshN ? '<i class="cg-new">새 자료 ' + freshN + "</i>" : "") + "</button></div>";
    host.className = "case-tools case-guide phase-" + ph;
    var a = $(".cg-act", host);
    if (a && ins.act) a.onclick = function () { if (global.AudioCtl) AudioCtl.click(); ins.act.fn(); };
    $(".cg-records", host).onclick = function () { if (global.AudioCtl) AudioCtl.click(); openRecords(); };
  }

  /* v6.3: '💡 한 칸 알려 줘' — makes ONE row of the next unlinked pair pulse (the player still finds its match) */
  function hintOne() {
    var lk = (global.Action && Action.locked) ? Action.locked() : [];
    var done = {}; lk.forEach(function (l) { done[[l.a, l.b].sort().join("|")] = true; });
    var used = {}; lk.forEach(function (l) { used[l.a] = used[l.b] = true; });   /* v6.3.3: only pairs whose two rows are both still free */
    var nx = (cs.correctEvidencePairs || []).filter(function (pr) { return !done[pr.slice().sort().join("|")] && !used[pr[0]] && !used[pr[1]]; })[0];
    if (!nx) { if (global.UI) UI.setBubble("막혔다면 이은 증거를 두 번 눌러 실을 풀어 보세요."); return; }
    var row = document.querySelector('.ev-row[data-eid="' + nx[0] + '"]');
    if (!row) return;
    $all(".hint-pulse").forEach(function (r) { r.classList.remove("hint-pulse"); });
    row.classList.add("hint-pulse");
    if (row.scrollIntoView) row.scrollIntoView({ block: "nearest" });
    if (global.UI) UI.setBubble("이 칸과 같은 칸을 찾아요!");
    setTimeout(function () { row.classList.remove("hint-pulse"); }, 6000);
  }

  /* ---------------- 사건기록함 + 수사 수첩 ---------------- */
  function whenText(d) {
    if (d.unlock === "start") return "처음부터";
    if (d.unlock === "links") return "흔적을 모두 이으면 도착";
    var i = stepById(d.unlock);
    return "판단 메모 " + (i + 1) + "에서 도착";
  }
  function usesText(d) {
    var u = [];
    if (required().indexOf(d.id) >= 0) u.push("② 자료 확인(필수)");
    steps().forEach(function (s, i) { if (s.evidence && s.evidence.doc === d.id) u.push("메모 " + (i + 1) + " 근거"); });
    return u.length ? u.join(" · ") : "참고(선택)";
  }
  function evLabel(id) {
    var e = (cs.evidencePoints || []).filter(function (x) { return x.id === id; })[0];
    if (!e) return id;
    var c = comp(e.companyId);
    return shortName(c && c.firmName) + " ‘" + e.label + "’";
  }

  function notebookHtml(compact) {
    var links = (global.Action && Action.locked) ? Action.locked() : [];
    var h = '<section class="nb"><h3>🗒 수사 수첩</h3><ol class="nb-list">';
    h += "<li><b>이은 흔적</b>" + (links.length ? "<ul>" + links.map(function (lk, i) {
      return "<li>실 " + CIRC[i] + " " + esc(evLabel(lk.a)) + " ↔ " + esc(evLabel(lk.b)) + "</li>";
    }).join("") + "</ul>" : " <span class='muted'>아직 없음</span>") + "</li>";
    var rd = docs().filter(function (d) { return st.read[d.id]; });
    h += "<li><b>확인한 자료</b>" + (rd.length ? "<ul>" + rd.map(function (d) { return "<li>「" + esc(d.title) + "」</li>"; }).join("") + "</ul>" : " <span class='muted'>아직 없음</span>") + "</li>";
    h += "<li><b>판단 메모</b>" + (st.answers.length ? "<ul>" + st.answers.map(function (a, i) {
      return "<li>" + esc(a.q) + " → <strong>" + esc(a.a) + "</strong>" + (a.cite ? "<br><small>근거: " + esc(a.cite) + "</small>" : "") +
        (compact === "nobtn" ? "" : ' <button type="button" class="btn ghost nb-memo" data-i="' + i + '" data-qa="nb-memo-' + i + '">다시 보기</button>') + "</li>";
    }).join("") + "</ul>" : " <span class='muted'>아직 없음</span>") + "</li>";
    h += "</ol></section>";
    return h;
  }

  function openRecords(focus) {
    if (!cs || !st || !global.UI) return;
    var list = docs().map(function (d) {
      var un = !!st.unlocked[d.id], rd = !!st.read[d.id], req = required().indexOf(d.id) >= 0;
      var status = !un ? '<span class="rc-st lock">🔒 ' + esc(whenText(d)) + "</span>" : rd ? '<span class="rc-st ok">✓ 확인함</span>' : '<span class="rc-st new">● 안 봄' + (st.fresh[d.id] ? " · 새 자료" : "") + "</span>";
      return '<li class="rc-item' + (un ? "" : " is-locked") + '"><span class="rc-kind kind-' + esc(d.kind) + '">' + esc(KIND[d.kind] || "자료") + "</span>" +
        '<div class="rc-text"><b>' + esc(d.title) + (req ? ' <i class="rc-req">필수</i>' : "") + "</b><small>" + (un ? esc(d.desc) : "아직 도착하지 않은 자료입니다.") + "</small>" +
        '<small class="rc-use">쓰이는 곳: ' + esc(usesText(d)) + "</small></div>" + status +
        (un ? '<button type="button" class="btn primary rc-open" data-doc="' + esc(d.id) + '">열기</button>' : '<button type="button" class="btn rc-open" disabled>잠김</button>') + "</li>";
    }).join("");
    var html = '<div class="records"><header class="rc-head"><span class="ds-kind">사건기록함</span><h2>' + esc(cs.bankLabel || "") + " · " + esc(cs.title) + "</h2>" +
      '<p class="ds-meta">자료는 게임 순서에 맞춰 도착합니다. 도착한 자료는 언제든 다시 열 수 있습니다.</p></header>' +
      '<ul class="rc-list">' + list + "</ul>" + notebookHtml() +
      '<div class="ds-actions">' + (st.ready ? '<button type="button" class="btn primary" id="rc-go">도장 찍으러 가기</button>' : '<button type="button" class="btn primary" id="rc-go">닫기</button>') + "</div></div>";
    UI.openModal(html);
    var box = $("#modal-box");
    box.classList.remove("is-doc", "is-steps");
    box.classList.add("is-records");
    $all(".rc-open[data-doc]", box).forEach(function (b) {
      b.onclick = function () { st.ret = "records"; openDoc(b.getAttribute("data-doc")); };
    });
    $all(".nb-memo", box).forEach(function (b) {
      b.onclick = function () { memoReview(+b.getAttribute("data-i")); };
    });
    $("#rc-go").onclick = function () { st.ret = null; UI.closeModal(); if (st.ready && phase() === "stamp") setTimeout(openStamp, 80); };
    if (focus === "notebook") { var nb = $(".nb", box); if (nb && nb.scrollIntoView) nb.scrollIntoView({ block: "start" }); }
  }

  /* ---------------- document + card-excerpt viewer ---------------- */
  function dupCells(table) {
    var dup = {};
    if (!table || !table.rows) return dup;
    for (var c = 1; c < (table.head || []).length; c++) {
      var cnt = {};
      table.rows.forEach(function (r) { var v = r[c]; if (v && v !== "—") cnt[v] = (cnt[v] || 0) + 1; });
      table.rows.forEach(function (r, ri) { if (cnt[r[c]] > 1) dup[ri + ":" + c] = true; });
    }
    return dup;
  }
  function hits(text, keys) {
    text = String(text);
    return (keys || []).some(function (k) { return k && text.indexOf(k) >= 0; });
  }

  function cardExcerpt(ev) {
    var cos = cs.companies || [], hl = (ev.companies || []).map(function (id) { var c = comp(id); return c ? c.firmName : id; });
    var d = { id: "card:" + ev.card, kind: "card", issuer: "이 사건 입찰서 카드", date: "개찰일 기준", lines: [], keyText: hl };
    if (ev.card === "rates") {
      d.title = "카드 기록 발췌 · 투찰금액과 투찰률";
      d.intro = "카드 머리에 적힌 금액과 투찰률을 한 표로 모았습니다. 간격은 두 투찰률을 빼서 구합니다.";
      d.table = { head: ["업체", "투찰금액", "투찰률"], rows: cos.slice().sort(function (a, b) { return a.bidRatePct - b.bidRatePct; }).map(function (c) {
        return [c.firmName, Number(c.bidPrice).toLocaleString("ko-KR") + "원", c.bidRatePct.toFixed(1) + "%"]; }) };
    } else if (ev.card === "history") {
      d.title = "카드 기록 발췌 · 낙찰 이력";
      d.intro = "각 카드의 ‘낙찰이력’ 칸을 회차 순서대로 모았습니다.";
      var seen = {}, rows = [];
      cos.forEach(function (c) { (c.awardHistory || []).forEach(function (h) {
        if (!seen[h.period]) { seen[h.period] = 1; rows.push([h.period, h.project, h.winner]); } }); });
      d.table = { head: ["회차", "공사·용역", "낙찰자"], rows: rows };
      d.note = "같은 순서가 되풀이되는지, 이번 회차가 그 순서의 몇 번째인지 보세요.";
    } else if (ev.card === "contacts") {
      d.title = "카드 기록 발췌 · 연락처·작성자·문서";
      d.intro = "세 카드의 전화번호·작성자·문서 표기를 나란히 놓았습니다.";
      d.dup = true;
      d.table = { head: ["업체", "전화", "작성자", "문서 표기"], rows: cos.map(function (c) {
        return [c.firmName, c.phone, c.author, (c.typoDetail && (c.typoDetail.highlight || "바른 표기")) || "—"]; }) };
      d.note = "노란 칸이 여러 회사에서 겹치는 값입니다. 겹치지 않는 회사가 비교 기준입니다.";
    } else if (ev.card === "field") {
      var k = String(ev.field || "").replace("facts.", "");
      d.title = "카드 기록 발췌 · " + (FACT_LABEL[k] || k);
      d.table = { head: ["업체", FACT_LABEL[k] || k], rows: cos.map(function (c) { return [c.firmName, ((c.facts || {})[k] || {}).text || "—"]; }) };
    } else if (ev.card === "stamps") {
      d.title = "도장 안내 · 세 가지 판단의 뜻";
      d.issuer = "나르미 수사대 수사 지침(교육용)";
      d.intro = "도장은 ‘누가 무엇을 하는지’를 고르는 일입니다.";
      d.table = { head: ["도장", "뜻", "맡는 곳"], rows: [
        ["정상 낙찰", "공개 자료로 설명되는 정상 경쟁", "조달청(계약 진행)"],
        ["공정위 조사의뢰", "의심 정황을 공정위가 심의·조사하도록 의뢰(담합 확정 아님)", "공정거래위원회"],
        ["제재·환수", "직접생산·규격·우대가격 등 계약 이행 위반", "조달청"]] };
      d.keyText = ["공정위 조사의뢰"];
    }
    return d;
  }

  function evidenceTitle(ev) {
    if (!ev) return "";
    if (ev.doc) { var d = docById(ev.doc); return d ? "「" + d.title + "」" : ""; }
    return "「" + cardExcerpt(ev).title + "」";
  }

  function docHtml(d, extra) {
    var keys = (d.keyText || []).concat(extra || []);
    var html = '<article class="doc-sheet kind-' + esc(d.kind) + '">';
    html += '<header class="ds-head"><span class="ds-kind">' + esc(KIND[d.kind] || "참고자료") + "</span><h2>" + esc(d.title) + "</h2>" +
      '<p class="ds-meta">' + esc(d.issuer) + " · " + esc(d.date) + "</p>" + (d.mark ? '<span class="ds-mark">' + esc(d.mark) + "</span>" : "") + "</header>";
    if (d.intro) html += '<p class="ds-intro">' + esc(d.intro) + "</p>";
    if (d.table) {
      var dup = (DUP_KINDS[d.kind] || d.dup) ? dupCells(d.table) : {};
      html += '<div class="ds-table-wrap"><table class="ds-table"><thead><tr>' + d.table.head.map(function (h) { return "<th>" + esc(h) + "</th>"; }).join("") + "</tr></thead><tbody>";
      d.table.rows.forEach(function (r, ri) {
        var key = hits(r.join(" "), keys);
        html += '<tr' + (key ? ' class="is-key"' : "") + ">" + r.map(function (v, ci) {
          return "<td" + (dup[ri + ":" + ci] ? ' class="is-dup"' : "") + ">" + (ci === 0 && key ? "▶ " : "") + esc(v) + "</td>"; }).join("") + "</tr>";
      });
      html += "</tbody></table></div>";
      var legend = [];
      if (Object.keys(dup).length) legend.push('<span class="is-dup">노란 칸</span> 여러 줄에서 같은 값');
      if (keys.length && d.table.rows.some(function (r) { return hits(r.join(" "), keys); })) legend.push('<span class="lg-key">▶ 굵은 줄</span> 지금 확인할 줄');
      if (legend.length) html += '<p class="ds-legend">' + legend.join(" · ") + "</p>";
    }
    if (d.lines && d.lines.length) html += '<ul class="ds-lines">' + d.lines.map(function (l) { return "<li" + (hits(l, keys) ? ' class="is-key"' : "") + ">" + esc(l) + "</li>"; }).join("") + "</ul>";
    if (d.note) html += '<p class="ds-note"><strong>읽는 법</strong> ' + esc(d.note) + "</p>";
    html += '<p class="ds-foot">교육용 가상 자료 · 실제 기관·업체와 무관</p>';
    var back = st.ret === "memo" ? "판단 메모로 돌아가기" : st.ret === "records" ? "사건기록함으로 돌아가기" : "자료 닫기";
    html += '<div class="ds-actions"><button type="button" class="btn primary" id="doc-close" data-qa="doc-close">' + back + "</button></div></article>";
    return html;
  }

  function showSheet(d, extra) {
    UI.openModal(docHtml(d, extra));
    var box = $("#modal-box");
    box.classList.remove("is-steps", "is-records");
    box.classList.add("is-doc");
    box.scrollTop = 0;
    var key = $("tr.is-key, li.is-key", box);
    if (key && key.scrollIntoView) { try { key.scrollIntoView({ block: "nearest" }); } catch (e) {} }
    $("#doc-close").onclick = function () { UI.closeModal(); };
  }

  function openDoc(id, extra) {
    var d = docById(id);
    if (!d || !global.UI || !st) return;
    if (!st.unlocked[id]) return;
    st.read[id] = true;
    st.fresh[id] = false;
    showSheet(d, extra);
    render();
  }

  function openEvidence(ev) {
    if (!ev) return;
    st.ret = "memo";
    if (ev.doc) { st.unlocked[ev.doc] = true; openDoc(ev.doc, ev.highlight); }
    else showSheet(cardExcerpt(ev));
  }

  function onModalClosed() {
    var box = $("#modal-box");
    if (box) box.classList.remove("is-doc", "is-steps", "is-records", "is-stamp");
    stopStampAnim(); stampKey = null;
    if (!cs || !st) return;
    var ret = st.ret;
    st.ret = null;
    st.memoOpen = false;
    if (ret === "memo" && phase() === "memo") { setTimeout(openMemo, 60); return; }
    if (ret === "records") { setTimeout(function () { openRecords(); }, 60); return; }
    sync();
  }

  /* v6.2 (t16u): an answered 판단 메모 re-opens read-only — question, every option, the solved answer, its 근거. No state change. */
  function memoReview(i) {
    var s = steps()[i], a = st.answers[i];
    if (!s || !a) return;
    var html = '<div class="memo-review" data-qa="memo-review"><span class="ds-kind">판단 메모 ' + (i + 1) + '</span> <span class="pz-done">✓ 완료 · 다시 보기</span>' +
      "<h2>" + esc(s.prompt) + '</h2><ul class="mr-opts">' + s.options.map(function (o) {
        var ok = o.id === s.answer;
        return '<li class="' + (ok ? "is-answer" : "") + '">' + (ok ? "✅ " : "◻ ") + esc(o.text) + (ok ? " <b>← 푼 답</b>" : "") + "</li>";
      }).join("") + "</ul>" + (s.explain ? '<p class="mr-why">💡 ' + esc(s.explain) + "</p>" : "") +
      (a.cite ? '<p class="mr-cite">근거: ' + esc(a.cite) + "</p>" : "") +
      '<div class="ms-actions">' + (s.evidence && s.evidence.doc ? '<button type="button" class="btn ghost" id="mr-doc" data-qa="memo-review-doc">📂 근거 자료 열기</button>' : "") +
      '<button type="button" class="btn primary" id="mr-close" data-qa="memo-review-close">사건기록함으로</button></div></div>';
    st.ret = "records";
    UI.openModal(html);
    var box = $("#modal-box"); box.classList.add("is-records");
    var d = $("#mr-doc"); if (d) d.onclick = function () { st.ret = "records"; openDoc(s.evidence.doc); };
    $("#mr-close").onclick = function () { st.ret = "records"; UI.closeModal(); };
  }

  /* ---------------- v6.2: 도장 찍기 (explicit action: choose → optional timing bonus → slam) ---------------- */
  var STAMPS = [["clean", "정상 낙찰", "문제 없음", "✅"], ["referral", "공정위 조사의뢰", "담합 의심", "🔍"], ["sanction", "제재·환수", "계약 위반", "⚖️"]];
  var stampKey = null, stampRaf = 0;
  function stopStampAnim() { if (stampRaf) cancelAnimationFrame(stampRaf); stampRaf = 0; }
  function openStamp() {
    if (!st || !st.ready) return;
    stopStampAnim();
    var html = '<div class="stamp-pick"><span class="ds-kind">🔨 도장</span><h2>어떤 도장을 찍을까요?</h2>' +
      '<p class="sp-note">타이밍은 보너스일 뿐이에요.</p>' +
      '<div class="sp-grid">' + STAMPS.map(function (x, i) {
        return '<button type="button" class="sp-btn ' + x[0] + '" data-stamp="' + x[0] + '" data-qa="stamp-pick-' + x[0] + '"><kbd>' + (i + 1) + '</kbd><i class="sp-ico" aria-hidden="true">' + x[3] + "</i><b>" + x[1] + "</b><small>" + x[2] + "</small></button>";
      }).join("") + "</div>" +
      '<div class="ms-actions"><button type="button" class="btn ghost" id="sp-notebook" data-qa="stamp-notebook">📁 수사 수첩 다시 보기</button></div></div>';
    UI.openModal(html);
    var box = $("#modal-box"); if (box) box.classList.add("is-stamp");
    $all(".sp-btn", box).forEach(function (b) { b.onclick = function () { stampTiming(b.getAttribute("data-stamp")); }; });
    $("#sp-notebook").onclick = function () { st.ret = null; UI.closeModal(); setTimeout(function () { openRecords("notebook"); }, 60); };
    var first = $(".sp-btn", box); if (first) first.focus();
    stampKey = function (e) {
      if (!box.classList.contains("is-stamp")) return;
      var i = ["1", "2", "3"].indexOf(e.key);
      if (i >= 0 && $(".sp-btn", box)) { e.preventDefault(); stampTiming(STAMPS[i][0]); }
    };
  }
  function stampTiming(kind) {
    var lab = STAMPS.filter(function (x) { return x[0] === kind; })[0];
    var box = $("#modal-box");
    stopStampAnim();
    box.innerHTML = '<button type="button" class="modal-close" id="modal-x" aria-label="닫기">×</button>' +
      '<div class="stamp-pick"><span class="ds-kind">🔨 도장</span><h2>[' + esc(lab[1]) + "] 도장을 찍습니다</h2>" +
      '<p class="sp-note">금색 칸에서 찍으면 +50 · 판정은 그대로</p>' +
      '<div class="sp-gauge"><div class="sg-track"><div class="sg-sweet"></div><div class="sg-needle" id="sp-needle"></div></div></div>' +
      '<div class="ms-actions"><button type="button" class="btn ghost" id="sp-back" data-qa="stamp-back">← 다른 도장 고르기</button>' +
      '<button type="button" class="btn primary sp-slam" id="sp-slam" data-qa="stamp-slam">🔨 쾅! 찍기 <small>(Space · Enter)</small></button></div></div>';
    $("#modal-x").onclick = function () { stopStampAnim(); UI.closeModal(); };
    var t = 0.15, dir = 1, last = performance.now();
    function step(now) {
      var dt = Math.min(64, now - last); last = now;
      t += dir * dt / 700; if (t >= 1) { t = 1; dir = -1; } if (t <= 0) { t = 0; dir = 1; }
      var n = document.getElementById("sp-needle"); if (!n) { stampRaf = 0; return; }
      n.style.left = (t * 100) + "%";
      stampRaf = requestAnimationFrame(step);
    }
    stampRaf = requestAnimationFrame(step);
    function slam() {
      stopStampAnim();
      box.classList.remove("is-stamp");
      UI.closeModal();
      if (global.Action && Action.forceTiming) Action.forceTiming(t);
      if (global.Action && Action.handleStamp) Action.handleStamp(kind);
    }
    $("#sp-slam").onclick = slam;
    $("#sp-back").onclick = function () { stopStampAnim(); openStamp(); };
    $("#sp-slam").focus();
    stampKey = function (e) {
      if (!box.classList.contains("is-stamp") || !document.getElementById("sp-slam")) return;
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); slam(); }
    };
  }
  document.addEventListener("keydown", function (e) { if (stampKey) stampKey(e); });
  document.addEventListener("click", function (e) {
    var b = e.target && e.target.closest && e.target.closest("#sg-stamp");
    if (!b) return;
    if (global.AudioCtl) AudioCtl.click();
    if (cs && st && has()) openStamp();
  });

  /* ---------------- 판단 메모 ---------------- */
  function openMemo() {
    if (!cs || !st || phase() !== "memo" || !global.UI) return;
    var i = st.stepIdx, n = steps().length, s = steps()[i];
    var wrong = st.wrong[s.id] || [];
    var html = '<div class="memo-sheet"><header class="ms-head"><span class="ms-kind">판단 메모 ' + (i + 1) + "/" + n + "</span><h2>" + esc(s.title) + "</h2></header>";
    html += '<p class="ms-prompt">' + esc(s.prompt) + "</p>";
    html += '<div class="ms-opts" role="group">' + s.options.map(function (o) {
      var w = wrong.indexOf(o.id) >= 0;
      return '<button type="button" class="ms-opt' + (w ? " is-wrong" : "") + '" data-opt="' + esc(o.id) + '"' + (w ? " disabled" : "") + ">" + esc(o.text) + "</button>";
    }).join("") + "</div>";
    html += '<p class="ms-fb" id="ms-fb" aria-live="polite">' + (wrong.length ? "앞에서 고른 오답은 지워 두었습니다. ‘근거 보기’로 확인해 보세요." : "") + "</p>";
    html += '<div class="ms-actions"><button type="button" class="btn ghost" id="ms-evid" data-qa="ms-evid">🔎 근거 보기 ' + esc(evidenceTitle(s.evidence)) + '</button><button type="button" class="btn primary" id="ms-next" hidden>' + (i + 1 < n ? "다음 메모" : "수사 수첩 보고 도장 찍기") + "</button></div></div>";
    UI.openModal(html);
    st.memoOpen = true;
    var box = $("#modal-box");
    box.classList.remove("is-doc", "is-records");
    box.classList.add("is-steps");
    var solved = false;
    $all(".ms-opt", box).forEach(function (b) {
      b.onclick = function () {
        if (solved || b.disabled) return;
        var fb = $("#ms-fb");
        var oid = b.getAttribute("data-opt");
        if (oid === s.answer) {
          solved = true;
          b.classList.add("is-right");
          $all(".ms-opt", box).forEach(function (o) { o.disabled = true; });
          var cite = evidenceTitle(s.evidence);
          if (fb) { fb.className = "ms-fb ok"; fb.innerHTML = "맞아요. " + esc(s.explain) + (cite ? '<br><span class="ms-cite">근거: ' + esc(cite) + (s.evidence && s.evidence.highlight && s.evidence.highlight.length ? " — " + esc(s.evidence.highlight.join(", ")) : "") + "</span>" : ""); }
          st.answers.push({ q: s.prompt, a: b.textContent, cite: cite });
          if (global.AudioCtl && AudioCtl.chime) AudioCtl.chime();
          if (global.FX) FX.react("narmi", "bounce");
          st.stepIdx += 1;
          var nx = $("#ms-next");
          nx.hidden = false;
          try { nx.focus(); } catch (e) {}
          nx.onclick = function () {
            if (phase() === "memo") { sync(); openMemo(); }
            else { st.ret = null; UI.closeModal(); }
          };
          render();
        } else {
          st.mistakes += 1;
          (st.wrong[s.id] = st.wrong[s.id] || []).push(oid);
          b.classList.add("is-wrong");
          b.disabled = true;
          if (fb) { fb.className = "ms-fb bad"; fb.textContent = "다시 생각해 보세요 (−20점). " + (s.wrongHint || "") + " ‘근거 보기’를 눌러 확인할 수 있어요."; }
          if (global.AudioCtl && AudioCtl.caution) AudioCtl.caution();
          if (global.FX) FX.react("narmi", "shake");
        }
      };
    });
    $("#ms-evid").onclick = function () { if (global.AudioCtl) AudioCtl.click(); openEvidence(s.evidence); };
  }

  /* ---------------- result chain ---------------- */
  function chainHtml() {
    if (!cs || !st || !has() || trailer()) return "";
    return '<div class="chain">' + notebookHtml("nobtn").replace("🗒 수사 수첩", "🧾 이 판단을 뒷받침한 증거") + "</div>";
  }

  function ready() { return !has() || (st && st.ready); }
  function holdsTimer() { return !!(st && has() && st.linksDone && !st.ready && !trailer()); }

  global.Casework = {
    begin: begin, has: has, render: render, linksDone: linksDone, onModalClosed: onModalClosed,
    openStamp: openStamp, memoReview: memoReview,
    openDoc: openDoc, openMemo: openMemo, openSteps: openMemo, openRecords: openRecords, ready: ready,
    holdsTimer: holdsTimer, chainHtml: chainHtml, phase: phase,
    mistakes: function () { return st ? st.mistakes : 0; },
    state: function () { return st ? JSON.parse(JSON.stringify(st)) : null; },
    current: function () { return cs; }
  };
})(window);
