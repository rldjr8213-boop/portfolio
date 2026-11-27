/* Escape-room puzzle renderers. Answers live in ROOM_DATA; file:// safe. */
(function (global) {
  "use strict";

  var root = null;
  var current = null;
  var hooks = {};
  var failCount = 0;
  /* v6.2: '봐야 할 자료' guide state (kept across the renderers' repaints) */
  var guideHl = null;      /* {sec, rows, label} picked with '어디서 확인?' */
  var evidOpen = false;    /* compact: evidence panel shown over the puzzle */

  function data() {
    return global.ROOM_DATA || {};
  }
  function puzzleById(id) {
    var p = (data().puzzles || {})[id];
    if (!p) throw new Error("unknown puzzle " + id);
    return p;
  }
  function codeOf(p) {
    if (!p.codeKey) return p.answer || p.reveal || "";
    return ((data().codes || {})[p.codeKey] || {}).answer || "";
  }
  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function $(sel, el) {
    return (el || root).querySelector(sel);
  }

  function hintText(id, tier, roomState) {
    var p = puzzleById(id);
    var t = tier || 1;
    var table = {
      safe: [
        "같은 회선 번호의 끝자리를 떠올려 보세요.",
        "자외선으로 드러난 숫자, 또는 별무리·도담 두 회사가 함께 쓴 02-718-****의 네 자리입니다.",
        "암호는 4410입니다."
      ],
      "uv-envelope": [
        "인벤토리에서 램프와 봉투를 골라 조합하세요.",
        "램프를 든 다음 봉투를 누르면 워터마크가 납니다.",
        "워터마크 숫자는 4410입니다."
      ],
      timeline: [
        "연도 순으로, ‘누가 그해 낙찰받았는지’만 보면 됩니다.",
        "참고철: 2023 늘봄 → 2024 푸른물결 → 2025 한울(이번 회차).",
        "정답 순서는 늘봄해양기술, 푸른물결측량, 한울잠수입니다."
      ],
      "sort-0103": [
        "이 건은 정상 경쟁입니다. ‘이 사건에는 없는 정황’만 의심 상자로.",
        "시세 반영·불규칙 간격은 정상입니다. 같은 오타·같은 전화는 이 건에 없습니다.",
        "시세 상승·불규칙 간격은 확인된 사실, 같은 오타·같은 전화는 이 사건에 없는 정황입니다."
      ],
      "labels-0104": [
        "계약상 직접생산 업체 이름과 입고 라벨의 제조원이 다른 카드를 고르세요.",
        "가온포장소재 계약인데 라벨이 ‘해든시멘트’이면 불일치입니다.",
        "정답은 A 가온포장소재 카드입니다."
      ],
      "sort-0107": [
        "등록된 공동수급체가 사무소를 함께 쓰는 것은 그 자체로 위반이 아닙니다.",
        "등록된 협정 사본·협정서의 공동 사무소 주소는 정상입니다.",
        "등록된 협정·공고된 공동 사무소는 확인된 사실, 미등록 단일 사무실·투찰서 복사는 없는 정황입니다."
      ],
      numberline: [
        "세 회사 투찰률을 낮은 값부터 놓으세요.",
        "미래담 97.4, 한길 97.8, 든든 99.3 — 미래담과 한길만 정확히 0.4%p 차이입니다.",
        "순서 97.4 → 97.8 → 99.3. 두 회사 간격 0.4%p가 숫자 카드 04입니다."
      ],
      "graph-0101": [
        "전화번호가 같은 회사끼리만 선으로 잇습니다.",
        "별무리·도담은 02-718-4410, 한가람은 02-385-7720입니다.",
        "별무리와 도담 두 곳만 연결하세요. 한가람은 잇지 않습니다."
      ],
      deduction: [
        "실체가 없거나, 같은 오타·같은 회선을 남긴 업체를 올리세요. 기관은 담합 의심이면 공정위입니다.",
        "미래담(가상 호실·기술자 0)과 한길(같은 오타·같은 번호·같은 작성자)을 올리고, 흔적이 없는 든든토건은 빼세요. 소관은 공정위 조사의뢰.",
        "용의자 A·B, 기관은 공정위입니다."
      ],
      exit: [
        "제재 사건 낙찰률의 정수부와 시설공사 두 회사의 투찰 간격을 이어 보세요.",
        "투수콘크리트 낙찰률 91.6%의 정수 91, 시설공사 두 회사 투찰 간격 0.4%p → 04.",
        "출입 암호는 9104입니다."
      ]
    };
    var arr = table[id] || ["단서를 다시 읽어 보세요.", "화면의 안내 문장을 따라가 보세요.", "달이 분석으로 정답을 제시합니다."];
    return arr[Math.min(2, Math.max(0, t - 1))];
  }

  function setFeedback(ok, msg) {
    var el = $(".pz-fb");
    if (!el) return;
    el.className = "pz-fb " + (ok ? "ok" : "bad");
    el.textContent = msg;
  }

  function succeed(payload) {
    var id = current;
    var h = hooks;
    unmount();
    if (h.onSolved) h.onSolved(id, payload || {});
  }

  function fail(msg) {
    failCount += 1;
    setFeedback(false, msg || "다시 살펴보세요.");
    if (hooks.onFail) hooks.onFail(current, failCount);
    var p = puzzleById(current);
    var limit = p.failLimit || 2;
    var skip = $("#pz-skip");
    if (skip && failCount >= limit) skip.hidden = false;
  }

  function headerHtml(p) {
    return (
      '<div class="pz-head"><h2>' +
      escapeHtml(p.title) +
      "</h2><p>" +
      escapeHtml(p.prompt) +
      '</p></div><div class="pz-fb" id="pz-fb"></div>'
    );
  }

  function footerHtml() {
    return (
      '<div class="pz-foot">' +
      '<button type="button" class="btn ghost" id="pz-close">책상으로</button>' +
      '<button type="button" class="btn ghost" id="pz-skip" hidden>건너뛰기</button>' +
      '<button type="button" class="btn dali" id="pz-hint">달이 힌트</button>' +
      "</div>"
    );
  }

  function compact() {
    var st = document.getElementById("stage");
    return !!(st && st.classList.contains("is-compact"));
  }

  if (typeof document !== "undefined" && !global.__peTab) {
    global.__peTab = true;
    document.addEventListener("click", function (e) {
      var h = e.target && e.target.closest && e.target.closest(".pe-tab");
      if (!h) return;
      var box = h.closest(".pz-evid-body") || h.parentNode.parentNode;
      Array.prototype.forEach.call(box.querySelectorAll(".pe-sec"), function (sc) { sc.classList.toggle("pe-coll", sc !== h.parentNode); });
    });
  }
  function evidHtml(g) {
    var html = "";
    (g.sections || []).forEach(function (sec, si) {
      var hlRows = guideHl && guideHl.sec === si ? guideHl.rows : null;
      if (guideHl && !hlRows && (g.sections || []).length > 1) {   /* v6.3: only the section that matters now is opened */
        html += '<section class="pe-sec pe-folded" data-sec="' + si + '"><h4>▸ ' + escapeHtml(sec.title) + "</h4></section>";
        return;
      }
      var coll = !guideHl && si > 0 && (g.sections || []).length > 1;   /* v6.3: one table open at a time; tap a title to open */
      html += '<section class="pe-sec' + (hlRows ? " is-target" : "") + (coll ? " pe-coll" : "") + '" data-sec="' + si + '">' +
        "<h4" + ((g.sections || []).length > 1 && !guideHl ? ' class="pe-tab" role="button" tabindex="0"' : "") + ">" + escapeHtml(sec.title) + "</h4>" +
        '<p class="pe-where">📍 ' + escapeHtml(sec.where) + "</p>" +
        '<div class="pe-table-wrap"><table class="pe-table"><thead><tr>' +
        sec.head.map(function (h) { return "<th>" + escapeHtml(h) + "</th>"; }).join("") +
        "</tr></thead><tbody>" +
        sec.rows.map(function (r, ri) {
          var hl = hlRows ? hlRows.indexOf(ri) >= 0 : false;
          var key = !hlRows && (sec.key || []).indexOf(ri) >= 0;
          return '<tr class="' + (hl ? "is-hl" : key ? "is-key" : "") + '">' +
            r.map(function (c, ci) { return "<td>" + (ci === 0 && (hl || key) ? "▶ " : "") + escapeHtml(c) + "</td>"; }).join("") + "</tr>";
        }).join("") +
        "</tbody></table></div></section>";
    });
    return html;
  }

  function paintEvid(p) {
    var g = p.guide; if (!g || !root) return;
    var box = root.querySelector(".pz-evid-body");
    if (box) box.innerHTML = evidHtml(g);
    var lab = root.querySelector(".pz-evid-target");
    if (lab) {
      lab.hidden = !guideHl;
      lab.textContent = guideHl ? "🔎 " + guideHl.label : "";
    }
    var tgt = root.querySelector(".pe-sec.is-target .is-hl");
    if (tgt && tgt.scrollIntoView) tgt.scrollIntoView({ block: "nearest" });
  }

  /* v6.2: every puzzle gets (a) 📌 봐야 할 자료, (b) the evidence inline, (c) 🎯 무엇을 찾나요,
     and a sticky footer that holds the confirm button so it can never be cut off. */
  function layout() {
    if (!root || !current) return;
    var p = puzzleById(current);
    var card = root.querySelector(".pz-card");
    if (!card || card.getAttribute("data-laid")) return;
    card.setAttribute("data-laid", "1");
    var g = p.guide;
    var foot = card.querySelector(".pz-foot");
    var main = document.createElement("div");
    main.className = "pz-main";
    Array.prototype.slice.call(card.childNodes).forEach(function (n) { if (n !== foot) main.appendChild(n); });
    var primary = main.querySelector(":scope > .btn.primary");
    if (primary && foot) { foot.insertBefore(primary, foot.firstChild); primary.classList.add("pz-confirm"); }
    var body = document.createElement("div");
    body.className = "pz-body";
    body.appendChild(main);
    if (g) {
      card.classList.add("has-guide");
      var fb = main.querySelector(".pz-fb");
      var gb = document.createElement("div");
      gb.className = "pz-guide";
      gb.innerHTML =
        '<p class="pg-look"><b>📌 봐야 할 자료</b> ' + escapeHtml(g.look) + "</p>" +
        '<p class="pg-goal"><b>🎯 무엇을 찾나요</b> ' + escapeHtml(g.goal) + "</p>" +
        '<button type="button" class="btn ghost pg-open" data-qa="pz-evid-open">📂 자료 보기</button>';
      if (fb && fb.nextSibling) main.insertBefore(gb, fb.nextSibling); else main.insertBefore(gb, main.firstChild);
      var aside = document.createElement("aside");
      aside.className = "pz-evid";
      aside.setAttribute("data-qa", "pz-evid");
      aside.innerHTML =
        '<div class="pz-evid-head"><b>📂 근거 자료</b><span>노란 줄을 보세요</span>' +
        '<button type="button" class="btn ghost pz-evid-back" data-qa="pz-evid-back">← 퍼즐로</button></div>' +
        '<p class="pz-evid-target" hidden></p><div class="pz-evid-body"></div>';
      body.appendChild(aside);
      /* per-statement sources */
      (p.cards || []).forEach(function (c) {
        if (!c.src) return;
        body.querySelectorAll('[data-id="' + c.id + '"]').forEach(function (el) {
          if (!el.classList.contains("sort-row") && !el.classList.contains("sort-card") && !el.classList.contains("sort-now")) return;
          var a = document.createElement("span");
          a.className = "pz-src";
          a.setAttribute("role", "button");
          a.setAttribute("tabindex", "0");
          a.setAttribute("data-src", c.id);
          a.setAttribute("data-qa", "pz-src-" + c.id);
          a.textContent = "🔎 어디서 확인?";
          a.title = c.src.label;
          var host = el.querySelector(".sort-card-text") || el;
          host.appendChild(a);
        });
      });
    }
    card.insertBefore(body, foot || null);
    card.classList.toggle("show-evid", !!(g && evidOpen && compact()));
    if (g) {
      paintEvid(p);
      var op = card.querySelector(".pg-open");
      if (op) op.onclick = function () {
        evidOpen = true;
        card.classList.add("show-evid");
        var ev = card.querySelector(".pz-evid");
        if (ev) { ev.classList.remove("flash"); void ev.offsetWidth; ev.classList.add("flash"); }
      };
      var back = card.querySelector(".pz-evid-back");
      if (back) back.onclick = function () { evidOpen = false; card.classList.remove("show-evid"); };
      card.querySelectorAll(".pz-src").forEach(function (a) {
        function go(e) {
          e.stopPropagation(); e.preventDefault();
          var c = p.cards.filter(function (x) { return x.id === a.getAttribute("data-src"); })[0];
          guideHl = c.src;
          evidOpen = true;
          card.classList.toggle("show-evid", compact());
          paintEvid(p);
        }
        a.onclick = go;
        a.onkeydown = function (e) { if (e.key === "Enter" || e.key === " ") go(e); };
      });
    }
  }

  function bindChrome() {
    layout();
    var c = $("#pz-close");
    if (c) c.onclick = function () { if (hooks.onClose) hooks.onClose(current); unmount(); };
    var s = $("#pz-skip");
    if (s) s.onclick = function () {
      if (hooks.onSkip) hooks.onSkip(current);
      succeed({ skipped: true });
    };
    var h = $("#pz-hint");
    if (h) h.onclick = function () { if (hooks.onHint) hooks.onHint(current); };
  }

  function renderLock(p) {
    var ans = String(codeOf(p));
    var digits = "";
    root.innerHTML =
      '<div class="pz-card lock">' +
      headerHtml(p) +
      '<div class="lock-screen" id="lock-screen">____</div>' +
      '<div class="lock-pad" id="lock-pad"></div>' +
      footerHtml() +
      "</div>";
    var pad = $("#lock-pad");
    "123456789C0⏎".split("").forEach(function (ch) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "lock-key";
      b.setAttribute("data-qa", "lock-" + ch);
      b.textContent = ch === "⏎" ? "열기" : ch === "C" ? "지움" : ch;
      b.onclick = function () {
        if (ch === "C") digits = "";
        else if (ch === "⏎") {
          if (digits === ans) {
            if (global.AudioCtl && AudioCtl.chime) AudioCtl.chime();
            setFeedback(true, "철컥, 잠금이 풀렸습니다.");
            setTimeout(function () { succeed({ code: digits }); }, 400);
          } else {
            if (global.AudioCtl && AudioCtl.caution) AudioCtl.caution();
            fail("번호가 다릅니다.");
            digits = "";
          }
        } else if (digits.length < 4) {
          digits += ch;
          if (global.AudioCtl && AudioCtl.click) AudioCtl.click();
          if (global.AudioCtl && AudioCtl.safeClick) AudioCtl.safeClick();
        }
        var show = (digits + "____").slice(0, 4);
        $("#lock-screen").textContent = show;
      };
      pad.appendChild(b);
    });
    bindChrome();
  }

  /* v6.2: 연표 — 바로 채점. 칩을 놓는 순간 ✅/❌, 틀리면 참고철의 그 연도 줄을 강조합니다. 다 맞으면 자동 완료. */
  function renderTimeline(p) {
    var names = p.answerNames.slice();
    var pool = names.slice().sort(function () { return Math.random() - 0.5; });
    var slots = p.periods.map(function () { return null; });
    var fb = null;
    function paint() {
      var next = slots.findIndex(function (x) { return !x; });
      root.innerHTML =
        '<div class="pz-card">' +
        headerHtml(p) +
        '<p class="pz-step">' + (next >= 0 ? "👉 <b>" + escapeHtml(p.periods[next]) + "</b> 낙찰자는?" : "🎉 모두 맞았어요!") + "</p>" +
        (next >= 0 && p.guide ? (function () {
          var sec = p.guide.sections[0];
          return '<div class="sort-mini tl-mini"><p class="sm-cap">📂 참고철</p><table class="pe-table"><thead><tr>' +
            sec.head.map(function (h) { return "<th>" + escapeHtml(h) + "</th>"; }).join("") + "</tr></thead><tbody><tr class='is-hl'>" +
            sec.rows[next].map(function (x) { return "<td>" + escapeHtml(x) + "</td>"; }).join("") + "</tr></tbody></table></div>";
        })() : "") +
        '<div class="tl-row">' +
        p.periods.map(function (yr, i) {
          return '<div class="tl-slot' + (slots[i] ? " is-ok" : i === next ? " is-next" : "") + '" data-i="' + i + '"><span class="tl-yr">' + escapeHtml(yr) +
            '</span><span class="tl-drop" data-qa="tl-slot-' + i + '">' + (slots[i] ? "✅ " + escapeHtml(slots[i]) : i === next ? "◀ 여기" : "…") + "</span></div>";
        }).join("") +
        "</div>" +
        '<div class="tl-pool" id="tl-pool"></div>' +
        footerHtml() +
        "</div>";
      guideHl = next >= 0 ? { sec: 0, rows: [next], label: "참고철 › " + p.periods[next] + " 줄의 낙찰자" } : null;
      var poolEl = $("#tl-pool");
      pool.forEach(function (n) {
        if (slots.indexOf(n) >= 0) return;
        var b = document.createElement("button");
        b.type = "button";
        b.className = "tl-chip";
        b.setAttribute("data-qa", "tl-chip");
        b.textContent = n;
        b.onclick = function () {
          var i = slots.findIndex(function (x) { return !x; });
          if (i < 0) return;
          if (names[i] === n) {
            slots[i] = n;
            if (global.AudioCtl && AudioCtl.chime) AudioCtl.chime();
            fb = [true, "✅ 정답! " + p.periods[i] + " 낙찰자"];
          } else {
            if (global.AudioCtl && AudioCtl.caution) AudioCtl.caution();
            fb = [false, "❌ 다시! " + p.periods[i] + " 줄을 보세요"];
            fail(fb[1]);
          }
          paint();
          if (slots.every(function (x) { return x; })) {
            if (global.AudioCtl && AudioCtl.success) AudioCtl.success();
            setTimeout(function () { if (current === p.id) succeed({ order: slots.slice() }); }, 900);
          }
        };
        poolEl.appendChild(b);
      });
      bindChrome();
      if (fb) setFeedback(fb[0], fb[1]);
    }
    paint();
  }

  /* v6.2: 정상 사실 / 없는 정황 — 한 문장씩, 누르는 즉시 ✅/❌와 근거 한 줄. 근거 줄은 자동으로 펼쳐 강조. */
  function renderSort(p) {
    var done = {};
    var fb = null;
    var lastCite = null;
    function cur() { return p.cards.filter(function (c) { return !done[c.id]; })[0] || null; }
    function miniEvid(c) {
      var sec = ((p.guide || {}).sections || [])[c.src.sec];
      if (!sec) return "";
      return '<div class="sort-mini"><p class="sm-cap">📂 ' + escapeHtml(sec.title) + "</p><table class='pe-table'><thead><tr>" +
        sec.head.map(function (h) { return "<th>" + escapeHtml(h) + "</th>"; }).join("") + "</tr></thead><tbody>" +
        sec.rows.filter(function (r, ri) { return c.src.rows.indexOf(ri) >= 0; }).map(function (r) {
          return "<tr class='is-hl'>" + r.map(function (x) { return "<td>" + escapeHtml(x) + "</td>"; }).join("") + "</tr>";
        }).join("") + "</tbody></table></div>";
    }
    function paint() {
      var c = cur();
      var n = p.cards.length, k = Object.keys(done).length;
      var list = p.cards.map(function (x, i) {
        var d = done[x.id];
        return '<li class="' + (d ? "is-done " + x.bucket : x === c ? "is-now" : "") + '" title="' + escapeHtml(x.text) + '">' + (d ? (x.bucket === "ok" ? "✔" : "✖") : x === c ? "▶" : String(i + 1)) + "</li>";
      }).join("");
      root.innerHTML =
        '<div class="pz-card">' +
        headerHtml(p) +
        (c ? '<div class="sort-now" data-id="' + c.id + '"><p class="sn-count">' + (k + 1) + " / " + n + '</p><p class="sort-card-text sn-text">' + escapeHtml(c.text) + "</p>" +
          '<div class="sn-btns"><button type="button" class="btn sort-put ok" data-id="' + c.id + '" data-bucket="ok" data-qa="sort-' + c.id + '-ok">✔ 사실이에요</button>' +
          '<button type="button" class="btn sort-put bad" data-id="' + c.id + '" data-bucket="bad" data-qa="sort-' + c.id + '-bad">✖ 없는 일이에요</button></div>' +
          miniEvid(c) + "</div>" : '<div class="sort-now"><p class="sn-text">🎉 모두 맞았어요!</p></div>') +
        '<ol class="sort-list">' + list + "</ol>" +
        footerHtml() +
        "</div>";
      guideHl = c ? c.src : lastCite;
      bindChrome();
      if (fb) setFeedback(fb[0], fb[1]);
      root.querySelectorAll(".sort-put").forEach(function (b) {
        b.onclick = function () {
          var x = p.cards.filter(function (y) { return y.id === b.getAttribute("data-id"); })[0];
          if (b.getAttribute("data-bucket") === x.bucket) {
            done[x.id] = true;
            lastCite = x.src;
            if (global.AudioCtl && AudioCtl.chime) AudioCtl.chime();
            fb = [true, "✅ 정답! " + (x.why || "")];
          } else {
            if (global.AudioCtl && AudioCtl.caution) AudioCtl.caution();
            fb = [false, "❌ 다시! 노란 줄을 보세요"];
            fail(fb[1]);
          }
          paint();
          if (!cur()) {
            if (global.AudioCtl && AudioCtl.success) AudioCtl.success();
            var placed = {}; p.cards.forEach(function (y) { placed[y.id] = y.bucket; });
            setTimeout(function () { if (current === p.id) succeed({ placed: placed }); }, 1100);
          }
        };
      });
    }
    paint();
  }

  function renderLabels(p) {
    var labels = [
      { id: "A", firm: "가온포장소재 주식회사", maker: "해든시멘트(주)", match: false, lot: "PC-2025-1104" },
      { id: "B", firm: "솔빛레미콘 주식회사", maker: "솔빛레미콘 주식회사", match: true, lot: "PC-2025-1088" },
      { id: "C", firm: "늘푸른콘 주식회사", maker: "늘푸른콘 주식회사", match: true, lot: "PC-2025-1091" }
    ];
    root.innerHTML =
      '<div class="pz-card">' +
      headerHtml(p) +
      '<div class="label-row">' +
      labels
        .map(function (L) {
          return (
            '<button type="button" class="mfg-card" data-id="' +
            L.id +
            '" data-qa="label-' +
            L.id +
            '"><span class="mfg-seal">납품 라벨</span><strong>' +
            escapeHtml(L.firm) +
            "</strong><span class='mfg-maker'>제조원 " +
            escapeHtml(L.maker) +
            "</span><span class='mfg-lot'>LOT " +
            L.lot +
            "</span><span class='mfg-item'>품목: 투수콘크리트 포장재</span></button>"
          );
        })
        .join("") +
      "</div>" +
      '<button type="button" class="btn primary" id="label-ok" data-qa="label-ok" disabled>이 카드가 불일치</button>' +
      footerHtml() +
      "</div>";
    var picked = null;
    bindChrome();
    root.querySelectorAll(".mfg-card").forEach(function (b) {
      b.onclick = function () {
        picked = b.getAttribute("data-id");
        root.querySelectorAll(".mfg-card").forEach(function (x) { x.classList.toggle("picked", x === b); });
        $("#label-ok").disabled = false;
      };
    });
    $("#label-ok").onclick = function () {
      if (picked === p.answer) {
        if (global.AudioCtl && AudioCtl.success) AudioCtl.success();
        succeed({ answer: picked });
      } else fail("그 라벨의 제조원은 계약 업체와 같습니다. 다른 카드를 보세요.");
    };
  }

  function renderNumberline(p) {
    var firms = (p.firms || []).map(function (f) { return { name: f.name, rate: Number(f.rate) }; });
    var pool = firms.slice().sort(function () { return Math.random() - 0.5; });
    var slots = [null, null, null];
    function paint() {
      root.innerHTML =
        '<div class="pz-card">' +
        headerHtml(p) +
        '<div class="nl-line" data-qa="nl-line">' +
        [0, 1, 2]
          .map(function (i) {
            return (
              '<div class="nl-slot" data-i="' +
              i +
              '"><span class="nl-tick">' +
              (i + 1) +
              "번째</span><button type='button' class='nl-drop' data-qa='nl-slot-" +
              i +
              "'>" +
              (slots[i] ? escapeHtml(slots[i].name + " " + slots[i].rate.toFixed(1) + "%") : "놓기") +
              "</button></div>"
            );
          })
          .join('<i class="nl-arrow"></i>') +
        "</div>" +
        '<div class="nl-pool" id="nl-pool"></div>' +
        '<button type="button" class="btn primary" id="nl-ok" data-qa="nl-ok">등차 확인</button>' +
        footerHtml() +
        "</div>";
      var poolEl = $("#nl-pool");
      pool.forEach(function (f) {
        if (slots.indexOf(f) >= 0) return;
        var b = document.createElement("button");
        b.type = "button";
        b.className = "nl-chip";
        b.setAttribute("data-qa", "nl-chip");
        b.textContent = f.name + " " + f.rate.toFixed(1) + "%";
        b.onclick = function () {
          var empty = slots.findIndex(function (s) { return !s; });
          if (empty >= 0) {
            slots[empty] = f;
            paint();
          }
        };
        poolEl.appendChild(b);
      });
      bindChrome();
      root.querySelectorAll(".nl-drop").forEach(function (b) {
        b.onclick = function () {
          slots[Number(b.parentNode.getAttribute("data-i"))] = null;
          paint();
        };
      });
      $("#nl-ok").onclick = function () {
        var good =
          slots.every(Boolean) &&
          slots.every(function (s, i) { return s.rate === p.answer[i]; });
        if (good) {
          if (global.AudioCtl && AudioCtl.success) AudioCtl.success();
          succeed({ order: slots.map(function (s) { return s.rate; }), step: p.step });
        } else fail("낮은 투찰률부터 차례로 놓아 보세요.");
      };
    }
    paint();
  }

  function renderGraph(p) {
    var POS = [{ x: 20, y: 70 }, { x: 50, y: 18 }, { x: 80, y: 70 }];
    var nodes = (p.nodes || []).map(function (n, i) {
      return { id: n.id, name: n.name, phone: n.phone || "", x: POS[i % 3].x, y: POS[i % 3].y };
    });
    var edges = {};
    var pending = null;
    function key(a, b) {
      return a < b ? a + "-" + b : b + "-" + a;
    }
    function paint() {
      var lines = Object.keys(edges)
        .filter(function (k) { return edges[k]; })
        .map(function (k) {
          var ab = k.split("-");
          var n1 = nodes.filter(function (n) { return n.id === ab[0]; })[0];
          var n2 = nodes.filter(function (n) { return n.id === ab[1]; })[0];
          return '<line x1="' + n1.x + '%" y1="' + n1.y + '%" x2="' + n2.x + '%" y2="' + n2.y + '%" class="g-edge"/>';
        })
        .join("");
      root.innerHTML =
        '<div class="pz-card">' +
        headerHtml(p) +
        '<div class="graph-board"><svg class="g-svg" viewBox="0 0 100 100" preserveAspectRatio="none">' +
        lines +
        "</svg>" +
        nodes
          .map(function (n) {
            return (
              '<button type="button" class="g-node" data-id="' +
              n.id +
              '" data-qa="g-' +
              n.id +
              '" style="left:' +
              n.x +
              "%;top:" +
              n.y +
              '%">' +
              escapeHtml(n.name) +
              "<small>" + escapeHtml(n.phone) + "</small></button>"
            );
          })
          .join("") +
        "</div>" +
        '<button type="button" class="btn primary" id="g-ok" data-qa="g-ok">연락망 확정</button>' +
        footerHtml() +
        "</div>";
      bindChrome();
      root.querySelectorAll(".g-node").forEach(function (b) {
        b.onclick = function () {
          var id = b.getAttribute("data-id");
          if (!pending) {
            pending = id;
            b.classList.add("picked");
            return;
          }
          if (pending !== id) {
            var k = key(pending, id);
            edges[k] = !edges[k];
          }
          pending = null;
          paint();
        };
      });
      $("#g-ok").onclick = function () {
        var need = {};
        p.answerPairs.forEach(function (pr) { need[key(pr[0], pr[1])] = true; });
        var got = Object.keys(edges).filter(function (k) { return edges[k]; });
        var ok =
          got.length === Object.keys(need).length &&
          got.every(function (k) { return need[k]; });
        if (ok) {
          if (global.AudioCtl && AudioCtl.success) AudioCtl.success();
          succeed({ edges: got });
        } else fail("같은 번호끼리만 이어야 합니다. 번호를 다시 비교해 보세요.");
      };
    }
    paint();
  }

  function renderDeduction(p) {
    var placed = { A: false, B: false, C: false };
    var agency = null;
    function paint() {
      root.innerHTML =
        '<div class="pz-card">' +
        headerHtml(p) +
        '<div class="ded-board">' +
        '<div class="ded-col"><h3>용의자 보드</h3>' +
        (p.chips || [])
          .map(function (ch) {
            var p2 = [ch.id, ch.name, ch.note];
            return (
              '<button type="button" class="ded-chip' +
              (placed[p2[0]] ? " on" : "") +
              '" data-id="' +
              p2[0] +
              '" data-qa="ded-' +
              p2[0] +
              '"><b>' +
              p2[0] +
              "</b> " +
              escapeHtml(p2[1]) +
              "<small>" +
              escapeHtml(p2[2]) +
              "</small></button>"
            );
          })
          .join("") +
        '</div><div class="ded-col"><h3>소관 기관</h3>' +
        '<button type="button" class="ded-agency' +
        (agency === "ftc" ? " on" : "") +
        '" data-ag="ftc" data-qa="ded-ftc">🔍 공정위 조사의뢰<span>담합 의심</span></button>' +
        '<button type="button" class="ded-agency' +
        (agency === "pps" ? " on" : "") +
        '" data-ag="pps" data-qa="ded-pps">⚖️ 조달청 제재·환수<span>계약 위반</span></button>' +
        "</div></div>" +
        '<button type="button" class="btn primary" id="ded-ok" data-qa="ded-ok">✔ 확정</button>' +
        footerHtml() +
        "</div>";
      bindChrome();
      root.querySelectorAll(".ded-chip").forEach(function (b) {
        b.onclick = function () {
          var id = b.getAttribute("data-id");
          placed[id] = !placed[id];
          paint();
        };
      });
      root.querySelectorAll(".ded-agency").forEach(function (b) {
        b.onclick = function () {
          agency = b.getAttribute("data-ag");
          paint();
        };
      });
      $("#ded-ok").onclick = function () {
        var sus = p.suspects.every(function (s) { return placed[s]; });
        var not = (p.notSuspects || []).every(function (s) { return !placed[s]; });
        if (sus && not && agency === p.agency) {
          if (global.AudioCtl && AudioCtl.success) AudioCtl.success();
          succeed({ suspects: placed, agency: agency });
        } else fail("❌ 다시! 든든토건은 실체가 있어요");
      };
    }
    paint();
  }

  function renderUv(p) {
    root.innerHTML =
      '<div class="pz-card uv">' +
      headerHtml(p) +
      '<div class="uv-stage" id="uv-stage" data-qa="uv-stage"><div class="uv-env"><span class="uv-mark">????</span></div><div class="uv-beam"></div></div>' +
      '<button type="button" class="btn primary" id="uv-go" data-qa="uv-go">램프 비추기</button>' +
      footerHtml() +
      "</div>";
    bindChrome();
    $("#uv-go").onclick = function () {
      if (global.AudioCtl && AudioCtl.uvHum) AudioCtl.uvHum();
      else if (global.AudioCtl && AudioCtl.chime) AudioCtl.chime();
      root.classList.add("is-uv");
      $(".uv-stage").classList.add("on");
      $(".uv-mark").textContent = p.reveal || "4410";
      setFeedback(true, "워터마크가 드러났습니다: " + (p.reveal || "4410"));
      setTimeout(function () { succeed({ reveal: p.reveal || "4410" }); }, 900);
    };
  }

  /* v6.2: read-only '다시 보기' for a solved puzzle — no inputs, no rewards, no state change */
  function answerHtml(p) {
    function li(a) { return "<li>" + a + "</li>"; }
    var e = escapeHtml, out = [];
    if (p.type === "lockcode") out.push(li("암호 <b>" + e(codeOf(p)) + "</b>"));
    else if (p.type === "combine") out.push(li("드러난 워터마크 <b>" + e(p.reveal) + "</b>"));
    else if (p.type === "timeline") p.periods.forEach(function (yr, i) { out.push(li(e(yr) + " → <b>" + e(p.answerNames[i]) + "</b>")); });
    else if (p.type === "sort") {
      out.push(li("<b>확인된 사실</b>: " + p.cards.filter(function (c) { return c.bucket === "ok"; }).map(function (c) { return e(c.text); }).join(" / ")));
      out.push(li("<b>이 사건에 없는 의심 정황</b>: " + p.cards.filter(function (c) { return c.bucket === "bad"; }).map(function (c) { return e(c.text); }).join(" / ")));
    } else if (p.type === "labels") {
      var r = ((p.guide || {}).sections || [{ rows: [[]] }])[0].rows[0] || [];
      out.push(li("<b>" + e(p.answer) + " 카드</b> — 계약 업체 " + e(r[3] || "") + " · 라벨 제조원 " + e(r[2] || "")));
    } else if (p.type === "numberline") {
      out.push(li((p.firms || []).slice().sort(function (a, b) { return a.rate - b.rate; }).map(function (f) { return e(f.name) + " " + f.rate + "%"; }).join(" → ")));
      out.push(li("정확히 같은 간격: <b>" + p.step + "%p</b>"));
    } else if (p.type === "graph") {
      (p.answerPairs || []).forEach(function (pr) {
        var a = p.nodes.filter(function (n) { return n.id === pr[0]; })[0], b = p.nodes.filter(function (n) { return n.id === pr[1]; })[0];
        out.push(li("<b>" + e(a.name) + " — " + e(b.name) + "</b> (같은 번호 " + e(a.phone) + ")"));
      });
    } else if (p.type === "deduction") {
      var names = (p.chips || []).filter(function (c) { return p.suspects.indexOf(c.id) >= 0; }).map(function (c) { return e(c.name); });
      out.push(li("보드에 올린 업체: <b>" + names.join(", ") + "</b>"));
      out.push(li("소관: <b>" + e(p.agencyLabel) + "</b>"));
    }
    return "<ul class='pz-answer'>" + out.join("") + "</ul>";
  }

  function renderReview(p, state) {
    var skipped = state && state.skipped;
    root.innerHTML =
      '<div class="pz-card is-review" data-qa="pz-review">' +
      '<div class="pz-head"><h2>' + escapeHtml(p.title) + ' <span class="pz-done">✓ 완료 · 다시 보기</span></h2><p>' + escapeHtml(p.prompt) + "</p></div>" +
      '<div class="pz-fb"></div>' +
      '<div class="pz-solved"><b>' + (skipped ? "건너뛰기로 넘어간 퍼즐 · 정답" : "푼 답") + "</b>" + answerHtml(p) + "</div>" +
      '<div class="pz-foot"><button type="button" class="btn primary" id="pz-close" data-qa="pz-review-close">닫기</button></div>' +
      "</div>";
    bindChrome();
  }

  function mount(container, id, h) {
    unmount();
    guideHl = null; evidOpen = false;
    root = container;
    current = id;
    hooks = h || {};
    failCount = (hooks.startFails || 0);
    root.hidden = false;
    root.classList.add("is-on");
    var p = puzzleById(id);
    if (hooks.review) { renderReview(p, hooks.state); return; }
    var map = {
      lockcode: renderLock,
      timeline: renderTimeline,
      sort: renderSort,
      labels: renderLabels,
      numberline: renderNumberline,
      graph: renderGraph,
      deduction: renderDeduction,
      combine: renderUv
    };
    (map[p.type] || renderLock)(p);
    if (failCount >= (p.failLimit || 2)) {
      var sk = $("#pz-skip");
      if (sk) sk.hidden = false;
    }
  }

  function unmount() {
    if (root) {
      root.classList.remove("is-on", "is-uv");
      root.innerHTML = "";
      root.hidden = true;
    }
    root = null;
    current = null;
    hooks = {};
  }

  /* v6.2: generic read-only info card (items, finished cases, room notebook) */
  function mountInfo(container, title, html, h) {
    unmount();
    root = container; current = null; hooks = h || {};
    root.hidden = false; root.classList.add("is-on");
    root.innerHTML = '<div class="pz-card is-review is-info" data-qa="pz-info"><div class="pz-head"><h2>' + escapeHtml(title) + "</h2></div>" +
      '<div class="pz-info-body">' + html + "</div>" +
      '<div class="pz-foot"><button type="button" class="btn primary" id="pz-info-close" data-qa="pz-info-close">닫기</button></div></div>';
    root.querySelector("#pz-info-close").onclick = function () { var hk = hooks; unmount(); if (hk.onClose) hk.onClose(); };
    if (hooks.bind) hooks.bind(root);
  }

  global.Puzzles = {
    mountInfo: mountInfo,
    answerHtml: function (id) { return answerHtml(puzzleById(id)); },
    mount: mount,
    unmount: unmount,
    hintText: hintText,
    puzzleById: puzzleById,
    codeOf: codeOf,
    current: function () { return current; }
  };
})(window);
