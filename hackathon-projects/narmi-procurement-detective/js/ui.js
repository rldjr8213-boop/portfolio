/* DOM rendering, evidence linking, stamps, screens. */
(function (global) {
  "use strict";

  var stage, stringSvg;
  var selected = [];
  var currentCase = null;
  var currentBank = null;
  var hooks = {};
  var lockedLinks = [];
  var linksNeeded = 1;

  function $(sel, root) {
    return (root || document).querySelector(sel);
  }
  function $all(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  function scaleStage() {
    stage = stage || $("#stage");
    if (!stage) return;
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var sw = 1600;
    var sh = 900;
    var s = Math.min(vw / sw, vh / sh);
    var compact = s < 0.85;
    if (document.body.classList.contains("demo-force-stage")) compact = false;
    stage.classList.toggle("is-compact", compact);
    stage.classList.toggle("is-short", compact && vh <= 480);
    document.body.classList.toggle("is-compact", compact);
    if (compact) {
      stage.style.transform = "none";
      stage.style.width = vw + "px";
      stage.style.height = vh + "px";
    } else {
      stage.style.width = sw + "px";
      stage.style.height = sh + "px";
      stage.style.transform = "scale(" + s + ")";
    }
    var lock = $("#portrait-lock");
    var portrait = vh > vw * 1.05;
    if (lock) lock.hidden = !portrait || document.body.classList.contains("demo-mode");
  }

  function showScreen(id) {
    $all(".screen").forEach(function (el) {
      el.classList.toggle("is-on", el.id === id);
    });
    var stg = stage || document.getElementById("stage");
    if (stg) stg.classList.toggle("in-case", id === "screen-play");
    if (stg) stg.classList.toggle("in-result", id === "screen-result");
  }

  function ensureModals() {
    if ($("#modal-back", stage)) return;
    var wrap = document.createElement("div");
    wrap.id = "modal-back";
    wrap.className = "modal-back";
    wrap.innerHTML = '<div class="modal" id="modal-box" role="dialog" aria-modal="true"></div>';
    stage.appendChild(wrap);
    wrap.addEventListener("click", function (e) {
      if (e.target === wrap) closeModal();
    });
  }

  /* v6.1: ESC closes any open modal (document viewer, memo, 사건기록함) */
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    var back = document.getElementById("modal-back");
    if (back && back.classList.contains("is-on")) { e.preventDefault(); closeModal(); }
  });

  function openModal(html) {
    ensureModals();
    var back = $("#modal-back", stage);
    var box = $("#modal-box", stage);
    box.innerHTML = '<button type="button" class="modal-close" id="modal-x" aria-label="닫기">×</button>' + html;
    back.classList.add("is-on");
    $("#modal-x", box).onclick = closeModal;
    if (global.Action && Action.pause) Action.pause();
  }

  function closeModal() {
    var back = $("#modal-back", stage);
    var wasOn = back && back.classList.contains("is-on");
    if (back) back.classList.remove("is-on");
    if (global.Action && Action.resume && !(global.Casework && Casework.holdsTimer && Casework.holdsTimer())) Action.resume();
    if (wasOn && global.Casework && Casework.onModalClosed) Casework.onModalClosed();
  }

  function verdictLabel(v) {
    return v === "referral" ? "공정위 조사의뢰" : v === "sanction" ? "제재·환수" : "정상 낙찰";
  }

  function renderDossier(cs) {
    var el = $("#dossier-head");
    var tags = '<span class="tag id">' + cs.bankLabel + "</span>";
    tags += '<span class="tag">' + (cs.category || "") + "</span>";
    tags += '<span class="tag">' + (cs.agency || "") + "</span>";
    if (cs.paperCompanyLabel) tags += '<span class="tag warn">' + cs.paperCompanyLabel + "</span>";
    if (cs.tutorial) tags += '<span class="tag">튜토리얼</span>';
    var nb = (cs.companies || []).length;
    if (nb) tags += '<span class="tag">카드 ' + nb + "개사</span>";
    var m = cs.openingMetrics || {};
    var awardLine = "";
    if (m.provisionalWinnerName) {
      awardLine =
        "<p class='award-line'>낙찰예정: " +
        escapeHtml(m.provisionalWinnerName) +
        " " +
        m.awardRatePct +
        "% · " +
        escapeHtml(m.awardMethod || "") +
        (m.bidderNote ? " · " + escapeHtml(m.bidderNote) : "") +
        "</p>";
    }
    /* v6.3 (easy): title + one short line + 3 icon steps; the full briefing sits behind 📄 사건 설명 */
    el.innerHTML =
      "<h2>" + escapeHtml(cs.title) + '</h2><p class="ds-short">' + escapeHtml(shortLine(cs.summary)) + "</p>" +
      '<ol class="ds-steps" aria-label="수사 순서"><li>🔗 잇기</li><li>📄 확인</li><li>🔨 도장</li></ol>' +
      '<details class="ds-more"><summary>📄 사건 설명</summary><p>' + escapeHtml(cs.summary) + "</p>" + awardLine +
      '<div class="dossier-tags">' + tags + "</div></details>";
  }

  /* v6.3: first sentence only (the rest stays behind '더 보기') */
  function shortLine(t) {
    t = String(t || "").trim();
    var m = t.match(/^[^.!?。]*[.!?。]/);
    return m ? m[0] : t;
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function evidenceFor(cs, companyId, field) {
    return (cs.evidencePoints || []).filter(function (e) {
      return e.companyId === companyId && e.field === field;
    });
  }

  function evButton(ev, factLabel, rawText) {
    var cls = "ev-row is-clickable";
    if (factLabel) cls += " fact";
    if (ev.role === "suspect") cls += " is-suspect";
    if (ev.role === "exculpatory") cls += " is-exculpatory";
    var extra = "";
    if (ev.zoomable) {
      extra =
        '<span class="zoom-link" role="button" tabindex="0" data-zoom="' +
        ev.id +
        '">오타/문서 확대 보기</span>';
    }
    return (
      '<button type="button" class="' +
      cls +
      '" data-eid="' +
      ev.id +
      '"><span class="k">' + (factLabel ? escapeHtml(factLabel) : "단서") + "</span><span>" +
      (rawText ? '<span class="fact-raw">' + escapeHtml(rawText) + "</span>" : "") +
      escapeHtml(ev.label) +
      (ev.detail ? '<br /><small style="color:#5C6570">' + escapeHtml(ev.detail) + "</small>" : "") +
      extra +
      "</span></button>"
    );
  }

  var FACT_ORDER = ["bidLog", "fileMeta", "bond", "costSheet", "priceBasis", "quoteForm", "officers", "subcontract",
    "factory", "qualify", "certificate", "region", "office", "history"];
  var FACT_LABEL = {
    bidLog: "투찰 로그", fileMeta: "파일 속성", bond: "입찰보증금", costSheet: "산출내역서", priceBasis: "가격 근거",
    quoteForm: "견적서", qualify: "적격심사", officers: "임원·관계", subcontract: "하도급", factory: "생산 기록", certificate: "인증",
    region: "참여 지역", office: "사무실", history: "인력·이력"
  };

  function staticRow(key, valueHtml, extraCls) {
    if (!valueHtml) return "";
    return (
      '<div class="ev-row' + (extraCls ? " " + extraCls : "") + '"><span class="k">' +
      escapeHtml(key) +
      "</span><span>" +
      valueHtml +
      "</span></div>"
    );
  }

  function historyHtml(list) {
    if (!list || !list.length) return "";
    var items = list
      .map(function (h) {
        return (
          "<li>" + escapeHtml(h.period) + " · " + escapeHtml(h.project) + " → <strong>" + escapeHtml(h.winner) + "</strong>" +
          (h.result ? ' <em class="hist-mine">이 회사: ' + escapeHtml(h.result) + "</em>" : "") +
          "</li>"
        );
      })
      .join("");
    return '<ul class="hist">' + items + "</ul>";
  }

  function typoHtml(t) {
    if (!t) return "";
    var text = escapeHtml(t.text || "");
    if (t.highlight) {
      var h = escapeHtml(t.highlight);
      text = text.replace(h, '<span class="typo-mark">' + h + "</span>");
    }
    return text + (t.note ? "<br /><small>" + escapeHtml(t.note) + "</small>" : "");
  }

  function renderCards(cs) {
    var row = $("#cards-row");
    var companies = (cs.companies || []).filter(function (c) {
      return Number(c.bidPrice) > 0 || c.firmName;
    });
    row.className = "cards-row cols-" + companies.length + (companies.length === 2 ? " cols-2" : "");
    var maxRate = 100;
    row.innerHTML = companies
      .map(function (co) {
        var fieldsOrder = [
          "bidRatePct",
          "bidPrice",
          "phone",
          "author",
          "address",
          "awardHistory",
          "manufacturerNote",
          "specNote",
          "typoDetail",
        ];
        var used = {};
        var body = "";
        var rate = Number(co.bidRatePct) || 0;
        var barW = Math.max(4, Math.min(100, (rate / maxRate) * 100));
        var head =
          '<div class="card-head"><h3>' +
          escapeHtml(co.firmName) +
          "</h3>" +
          '<div class="price-row"><span class="won">' +
          Engine.won(co.bidPrice) +
          '</span><span class="rate"><small class="gloss" tabindex="0" role="button" data-tip="투찰률 = 예정가격 대비 써낸 금액 %">투찰률 ⓘ</small> ' +
          rate.toFixed(1) +
          "%</span></div>" +
          '<div class="bar" aria-hidden="true"><i style="width:' + barW + '%"></i></div></div>';

        fieldsOrder.forEach(function (field) {
          var evs = evidenceFor(cs, co.id, field);
          if (evs.length) {
            evs.forEach(function (ev) {
              used[ev.id] = true;
              body += evButton(ev);
            });
            return;
          }
          if (field === "bidPrice" || field === "bidRatePct") return;
          if (field === "phone") body += staticRow("전화", escapeHtml(co.phone));
          else if (field === "author") body += staticRow("작성자", escapeHtml(co.author));
          else if (field === "address") body += staticRow("주소", escapeHtml(co.address));
          else if (field === "awardHistory") body += staticRow("낙찰이력", historyHtml(co.awardHistory));
          else if (field === "manufacturerNote" && co.manufacturerNote)
            body += staticRow("제조·라벨", escapeHtml(co.manufacturerNote));
          else if (field === "specNote" && co.specNote) body += staticRow("규격·첨부", escapeHtml(co.specNote));
          else if (field === "typoDetail" && co.typoDetail) body += staticRow("문서", typoHtml(co.typoDetail));
        });
        /* v6: 세부 기록(facts) — 투찰 로그, 파일 속성, 보증금, 산출내역서 등 */
        var facts = co.facts || {};
        FACT_ORDER.concat(Object.keys(facts).filter(function (k) { return FACT_ORDER.indexOf(k) < 0; })).forEach(function (k) {
          if (!facts[k]) return;
          var evs = evidenceFor(cs, co.id, "facts." + k);
          if (evs.length) {
            evs.forEach(function (ev) { used[ev.id] = true; body += evButton(ev, FACT_LABEL[k], facts[k].text); });
            return;
          }
          body += staticRow(FACT_LABEL[k] || "기록", escapeHtml(facts[k].text), "fact fact-" + k);
        });
        (cs.evidencePoints || []).forEach(function (ev) {
          if (ev.companyId === co.id && !used[ev.id]) body += evButton(ev);
        });
        return (
          '<article class="firm-card" data-cid="' +
          co.id +
          '">' +
          head +
          body +
          "</article>"
        );
      })
      .join("");

    $all(".gloss", row).forEach(function (g) {
      function tog(e) { e.stopPropagation(); g.classList.toggle("show"); }
      g.addEventListener("click", tog);
      g.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tog(e); } });
    });
    $all(".ev-row.is-clickable", row).forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        if (e.target && e.target.getAttribute("data-zoom")) {
          e.stopPropagation();
          showZoom(e.target.getAttribute("data-zoom"));
          return;
        }
        if (btn.classList.contains("is-veiled")) return;
        if (global.Action) return;
        toggleEvidence(btn.getAttribute("data-eid"));
      });
      btn.addEventListener("keydown", function (e) {
        if (e.key !== "Enter" && e.key !== " ") return;
        if (btn.classList.contains("is-veiled")) return;
        e.preventDefault();
        toggleEvidence(btn.getAttribute("data-eid"));
      });
    });
    $all(".zoom-link", row).forEach(function (z) {
      z.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        showZoom(z.getAttribute("data-zoom"));
      });
    });
  }

  function setLinksNeeded(n) {
    linksNeeded = Math.max(1, n || 1);
  }
  function lockedCount() {
    return lockedLinks.length;
  }
  function clearLocks() {
    lockedLinks = [];
    selected = [];
    syncSelection();
  }
  function clearSelection() {
    selected = [];
    syncSelection();
  }
  function alreadyLocked(a, b) {
    return lockedLinks.some(function (lk) {
      return (lk.a === a && lk.b === b) || (lk.a === b && lk.b === a);
    });
  }
  /* v6.3.3: each evidence row may carry at most ONE string */
  function isUsed(id) {
    return lockedLinks.some(function (lk) { return lk.a === id || lk.b === id; });
  }
  function unlockPairOf(id) {
    lockedLinks = lockedLinks.filter(function (lk) { return lk.a !== id && lk.b !== id; });
    selected = [];
    $all(".ev-row[data-link]").forEach(function (r) { r.removeAttribute("data-link"); });
    syncSelection();
  }
  var pendingUnlink = null;
  function usedTap(id) {
    var can = global.Action && Action.canUnlink && Action.canUnlink();
    if (can && pendingUnlink && pendingUnlink.id === id && Date.now() - pendingUnlink.t < 4000) {
      pendingUnlink = null;
      if (Action.unlinkEvidence(id)) { setBubble("실을 풀었어요. 다시 이어 보세요!"); if (global.AudioCtl && AudioCtl.click) AudioCtl.click(); }
      return;
    }
    pendingUnlink = can ? { id: id, t: Date.now() } : null;
    setBubble(can ? "이 증거는 이미 실로 이어졌어요. 한 번 더 누르면 실을 풀어요." : "이 증거는 이미 실로 이어졌어요.");
    var row = document.querySelector('.ev-row[data-eid="' + id + '"]');
    if (row) { row.classList.remove("used-nudge"); void row.offsetWidth; row.classList.add("used-nudge"); }
  }
  function lockPair(a, b) {
    if (!a || !b || a === b) return false;
    if (alreadyLocked(a, b)) return false;
    if (isUsed(a) || isUsed(b)) return false;
    lockedLinks.push({ a: a, b: b });
    selected = [];
    syncSelection();
    return true;
  }
  function stampsReady() {
    if (global.Casework && Casework.ready && !Casework.ready()) return false;
    if (linksNeeded <= 1) return lockedLinks.length >= 1 || selected.length >= 2;
    return lockedLinks.length >= linksNeeded;
  }
  function unlockStamps() {
    $all(".stamp").forEach(function (b) { b.disabled = false; });
    try { syncSelection(); } catch (e) { /* tray refresh is cosmetic */ }
  }

  function evById(id) {
    var list = (currentCase && currentCase.evidencePoints) || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function toggleEvidence(id) {
    if (!id) return;
    var row = document.querySelector('.ev-row[data-eid="' + id + '"]');
    if (row && row.classList.contains("is-veiled")) return;
    if (isUsed(id)) { usedTap(id); return; }
    var i = selected.indexOf(id);
    if (i >= 0) selected.splice(i, 1);
    else {
      if (selected.length >= 2) selected.shift();
      selected.push(id);
      if (global.AudioCtl) AudioCtl.click();
    }
    if (selected.length === 2 && global.Action && Action.tapConnect) {
      Action.tapConnect(selected[0], selected[1]);
      return;
    }
    syncSelection();
    if (selected.length === 2 && global.AudioCtl) AudioCtl.snap();
    selected.forEach(function (id) {
      var el = document.querySelector('.ev-row[data-eid="' + id + '"]');
      if (el) {
        revealRow(el);
      }
    });
    if (hooks.onLinkChange) hooks.onLinkChange(selected.slice());
  }

  function syncSelection() {
    $all(".ev-row.is-clickable").forEach(function (btn) {
      btn.classList.toggle("is-on", selected.indexOf(btn.getAttribute("data-eid")) !== -1);
    });
    var ready = stampsReady();
    $all(".stamp").forEach(function (b) {
      b.disabled = !ready;
    });
    if (ready && global.Action && Action.startStampGauge) Action.startStampGauge();
    var tray = $("#link-tray");
    var remain = Math.max(0, linksNeeded - lockedLinks.length);
    var lockBits = lockedLinks
      .map(function (lk, li) {
        var A = evById(lk.a), B = evById(lk.b);
        return (
          '<span class="chip" title="' + escapeHtml((A ? A.label : lk.a) + " ─ " + (B ? B.label : lk.b)) + '"><b class="chip-no">실 ' + (li + 1) + "</b><span class=\"chip-txt\"> " +
          escapeHtml(A ? A.label : lk.a) +
          " ─ " +
          escapeHtml(B ? B.label : lk.b) +
          "</span></span>"
        );
      })
      .join(" ");
    if (!selected.length && !lockedLinks.length) {
      tray.innerHTML = '<span class="muted">돋보기로 숨은 단서를 찾고, 흔적을 끌어 이으세요. 짧게 눌러도 됩니다.</span>';
    } else if (selected.length === 1) {
      var a = evById(selected[0]);
      tray.innerHTML =
        (lockBits || "") +
        '<span class="chip">' +
        escapeHtml(a ? a.label : selected[0]) +
        "</span><span class='muted'>다른 흔적으로 끌어다 놓으세요.</span>";
    } else if (ready) {
      tray.innerHTML = (lockBits || "") + (global.Casework && Casework.has && Casework.has() ? "<span class='tray-ready'><b>✅ 준비 완료</b></span>" : "<span>증거가 연결되었습니다. 타이밍에 맞춰 도장을 찍으세요.</span>");
    } else if (remain <= 0) {
      tray.innerHTML = (lockBits || "") + "<span class='muted'>흔적 연결 완료 · 위 안내줄의 ‘지금 할 일’을 따라 ② 자료 확인 → ③ 판단 메모를 마치면 도장이 열립니다.</span>";
    } else {
      tray.innerHTML =
        (lockBits || "") +
        "<span class='muted'>앞으로 " +
        remain +
        "쌍을 더 이으면 " + (global.Casework && Casework.has && Casework.has() ? "사건기록함에 자료가 도착합니다." : "도장이 열립니다.") + "</span>";
    }
    drawString();
  }

  function deskXY(rect, drect, scaleX, scaleY) {
    return {
      x: (rect.left + rect.width / 2 - drect.left) / scaleX,
      y: (rect.top + rect.height / 2 - drect.top) / scaleY
    };
  }

  function drawPath(svg, x1, y1, x2, y2, mx, my, color, width) {
    if (![x1, y1, x2, y2, mx, my].every(isFinite)) return; /* element not laid out yet */
    var path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M " + x1 + " " + y1 + " Q " + mx + " " + my + " " + x2 + " " + y2);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", color || "#D92B2B");
    path.setAttribute("stroke-width", String(width || 3.5));
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.appendChild(path);
    [[x1, y1], [x2, y2]].forEach(function (p) {
      var c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("cx", p[0]);
      c.setAttribute("cy", p[1]);
      c.setAttribute("r", "6");
      c.setAttribute("fill", color || "#D92B2B");
      svg.appendChild(c);
    });
  }

  function drawString() {
    stringSvg = stringSvg || $("#string-layer");
    if (!stringSvg) return;
    stringSvg.setAttribute("width", "100%");
    stringSvg.setAttribute("height", "100%");
    var desk = $(".col-desk");
    if (!desk) return;
    var drect = desk.getBoundingClientRect();
    var scaleX = drect.width / Math.max(1, desk.clientWidth);
    var scaleY = drect.height / Math.max(1, desk.clientHeight);
    stringSvg.innerHTML = "";
    function ptsFor(id) {
      var el = document.querySelector('.ev-row[data-eid="' + id + '"]');
      if (!el) return null;
      /* v5.1: if the row is scrolled out of its card, pin the string end to the card's
         visible edge instead of drawing across the footer or other cards */
      var r = el.getBoundingClientRect();
      var card = el.closest ? el.closest(".firm-card") : null;
      if (card) {
        var cr = card.getBoundingClientRect();
        var hd = card.querySelector(".card-head");
        var top = hd ? hd.getBoundingClientRect().bottom + 6 : cr.top + 6;
        var bot = cr.bottom - 6;
        var cy = r.top + r.height / 2;
        if (cy < top || cy > bot) {
          var y = Math.max(top, Math.min(bot, cy));
          r = { left: r.left, width: r.width, top: y, height: 0 };
        }
      }
      return deskXY(r, drect, scaleX, scaleY);
    }
    /* v6.2: investigation-board strings. Each link is a red cord between two pushpins that sit on the
       card edges at the linked clue rows. Cords run only through the gaps between cards and the rail
       above the cards, so they never cover text; one numbered tag sits at the cord's midpoint. */
    $all(".link-pin").forEach(function (p) { p.parentNode.removeChild(p); });
    $all(".ev-row.is-linked").forEach(function (r) { r.classList.remove("is-linked"); });
    var compactMode = !!(stage && stage.classList.contains("is-compact"));
    var cardsSorted = $all(".cards-row .firm-card").map(function (cd) {
      var b = cd.getBoundingClientRect();
      var hd = cd.querySelector(".card-head");
      var hb = hd ? hd.getBoundingClientRect().bottom : b.top;
      return { el: cd, L: (b.left - drect.left) / scaleX, R: (b.right - drect.left) / scaleX,
               T: (b.top - drect.top) / scaleY, B: (b.bottom - drect.top) / scaleY, H: (hb - drect.top) / scaleY };
    }).sort(function (x, y) { return x.L - y.L; });
    cardsSorted.forEach(function (c, i) { c.i = i; });
    var rowBox = $(".cards-row") ? $(".cards-row").getBoundingClientRect() : null;
    if (rowBox) {
      var rl = (rowBox.left - drect.left) / scaleX, rrt = (rowBox.right - drect.left) / scaleX;
      cardsSorted.forEach(function (c) { c.L = Math.max(rl, Math.min(rrt, c.L)); c.R = Math.max(rl, Math.min(rrt, c.R)); });
    }
    /* v6.3.2: visible vertical band of each card = card ∩ cards-row ∩ desk ∩ viewport (page scroll) */
    var vTop = Math.max(rowBox ? rowBox.top : -1e9, drect.top, 0), vBot = Math.min(rowBox ? rowBox.bottom : 1e9, drect.bottom, window.innerHeight || 1e9);
    cardsSorted.forEach(function (c) {
      c.VT = Math.max(c.T, (vTop - drect.top) / scaleY);
      c.VB = Math.min(c.B, (vBot - drect.top) / scaleY);
      c.H = Math.min(Math.max(c.H, c.VT), c.VB);
    });
    function infoOf(id) {
      var el = document.querySelector('.ev-row[data-eid="' + id + '"]');
      if (!el) return null;
      var cd = el.closest(".firm-card");
      var c = cardsSorted.filter(function (x) { return x.el === cd; })[0];
      if (!c) return null;
      var r = el.getBoundingClientRect();
      var cy = (r.top + r.height / 2 - drect.top) / scaleY;
      /* v6.3.2: the pin follows its clue row live (row centre, card's horizontal centre). If the row is
         scrolled out of the card's visible part, the pin is clamped to that visible edge with an arrow. */
      var vb = c.VB != null ? c.VB : c.B;
      var top = Math.max(c.H, c.VT != null ? c.VT : c.T) + 12, bot = vb - 12, arrow = null;
      if (bot < top) { bot = top = (Math.max(c.H, c.T) + vb) / 2; }
      if (cy < top) { cy = top; arrow = "up"; } else if (cy > bot) { cy = bot; arrow = "down"; }
      return { el: el, c: c, y: cy, arrow: arrow };
    }
    var rowEl = $(".cards-row");
    var railY = rowEl ? ((rowEl.getBoundingClientRect().top - drect.top) / scaleY) + (compactMode ? 6 : 10) : 0;
    var gapLanes = {}, tags = [];
    function laneOff(key) { var n = gapLanes[key] = (gapLanes[key] || 0) + 1; return (n - 1) % 2 ? Math.ceil((n - 1) / 2) * 5 : -Math.ceil((n - 1) / 2) * 5; }
    function gapX(i) { /* centre of the gap right of card i */
      var a = cardsSorted[i], b = cardsSorted[i + 1];
      return b ? (a.R + b.L) / 2 : a.R + 12;
    }
    function svgEl(tag, attrs) {
      var e = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (var k in attrs) e.setAttribute(k, attrs[k]);
      stringSvg.appendChild(e);
      return e;
    }
    if (!stringSvg.querySelector("defs")) {
      stringSvg.insertAdjacentHTML("afterbegin",
        '<defs><radialGradient id="pinGrad" cx="35%" cy="35%" r="70%"><stop offset="0%" stop-color="#ff8a80"/>' +
        '<stop offset="55%" stop-color="#d32f2f"/><stop offset="100%" stop-color="#7f0f12"/></radialGradient></defs>');
    }
    function cord(d, dashed) {
      svgEl("path", { d: d, fill: "none", stroke: "rgba(40,10,10,0.16)", "stroke-width": compactMode ? 3.6 : 5, "stroke-linecap": "round", transform: "translate(1.2,2)" });
      var main = svgEl("path", { d: d, fill: "none", stroke: "#C8202A", "stroke-opacity": 0.72, "stroke-width": compactMode ? 3 : 4.2, "stroke-linecap": "round", "stroke-linejoin": "round", "class": "cord" });
      if (dashed) main.setAttribute("stroke-dasharray", "7 5");
    }
    function pin(x, y, arrow, side) {
      var r = compactMode ? 5.5 : 7;
      svgEl("ellipse", { cx: x + 1.5, cy: y + 2.5, rx: r, ry: r * 0.8, fill: "rgba(0,0,0,0.3)" });
      svgEl("circle", { cx: x, cy: y, r: r, fill: "url(#pinGrad)", stroke: "#5c0a0d", "stroke-width": 0.8, "class": "pushpin" });
      svgEl("circle", { cx: x - r * 0.35, cy: y - r * 0.35, r: r * 0.28, fill: "rgba(255,255,255,0.85)" });
      if (arrow) {
        var ax = x + side * (r + 7), s = compactMode ? 4 : 5;
        var pts = arrow === "up" ? [ax - s, y + s * 0.6, ax + s, y + s * 0.6, ax, y - s] : [ax - s, y - s * 0.6, ax + s, y - s * 0.6, ax, y + s];
        svgEl("polygon", { points: pts.join(","), fill: "#C8202A", "class": "pin-arrow" });
      }
    }
    function tag(x, y, n) {
      var md = compactMode ? 18 : 25;
      for (var k = 0; k < 4; k++) tags.forEach(function (t) { if (Math.abs(t.x - x) < md && Math.abs(t.y - y) < md) y = t.y + md + 2; });
      tags.push({ x: x, y: y });
      var r = compactMode ? 8 : 10.5;
      svgEl("circle", { cx: x, cy: y, r: r, fill: "#fffdf7", stroke: "#C8202A", "stroke-width": 2, "class": "cord-tag" });
      var t = svgEl("text", { x: x, y: y + (compactMode ? 3.6 : 4.4), "text-anchor": "middle", "font-size": compactMode ? 10 : 13, "font-weight": 900, fill: "#9b1118" });
      t.textContent = String(n);
    }
    /* t19u: card-centre → card-centre string (pre-v6.1 style). Pins sit on the centres of the two documents;
       several strings on one card fan out a little so pins never stack. The cord is semi-transparent with a soft
       shadow, so the text under it stays readable. */
    var centreUse = {}, pinUse = [];
    function anchorOf(f) {   /* v6.3.2: card's centre line, at the clue row's live height; nudge apart if two pins collide */
      var x = (f.c.L + f.c.R) / 2, y = f.y, gap = compactMode ? 13 : 17;
      var lo = Math.max(f.c.H, f.c.VT) + 8, hi = f.c.VB - 8;
      /* v6.3.3: one string per evidence → a visible row has exactly one pin, never shared; only edge-clamped pins can meet, so only they step inward */
      if (f.arrow) for (var k = 0; k < 6; k++) pinUse.forEach(function (u) {
        if (u.i === f.c.i && Math.abs(u.y - y) < gap) y = f.arrow === "down" ? u.y - gap : u.y + gap;
      });
      y = Math.max(lo, Math.min(hi, y));
      pinUse.push({ i: f.c.i, y: y });
      return { x: x, y: y };
    }
    function centreOf(c) {
      var k = c.i, n = centreUse[k] = (centreUse[k] || 0) + 1;
      var off = (n - 1) % 2 ? Math.ceil((n - 1) / 2) * (compactMode ? 16 : 26) : -Math.ceil((n - 1) / 2) * (compactMode ? 16 : 26);
      var top = Math.max(c.H, c.T), y = (top + c.B) / 2 + off;
      y = Math.max(top + 8, Math.min(c.B - 8, y));               /* pins always stay on the document */
      return { x: (c.L + c.R) / 2, y: y, top: top };
    }
    function route(A, B, n, dashed) {
      if (!A || !B || ![A.c.L, A.c.R, B.c.L, B.c.R, A.c.B, B.c.B].every(isFinite)) return;   /* desk hidden / mid-transition */
      var p = anchorOf(A), q = anchorOf(B);
      var dx = q.x - p.x, dy = q.y - p.y, len = Math.sqrt(dx * dx + dy * dy) || 1;
      var sag = A.c === B.c ? 0 : Math.min(compactMode ? 26 : 46, len * 0.12);
      var cx = (p.x + q.x) / 2, cy = (p.y + q.y) / 2 + sag;           /* hangs a little, like a real string */
      if (A.c === B.c) { cx = p.x + (compactMode ? 50 : 90); cy = (p.y + q.y) / 2; }
      cord("M " + p.x + " " + p.y + " Q " + cx + " " + cy + " " + q.x + " " + q.y, dashed);
      pin(p.x, p.y, A.arrow, 1); pin(q.x, q.y, B.arrow, -1);
      if (n) tag(0.25 * p.x + 0.5 * cx + 0.25 * q.x, 0.25 * p.y + 0.5 * cy + 0.25 * q.y, n);
    }
    function edgeFor(id, towardX) { /* used by the drag preview below */
      var f = infoOf(id);
      if (!f) return null;
      return { x: towardX >= (f.c.L + f.c.R) / 2 ? f.c.R : f.c.L, y: f.y };
    }
    lockedLinks.forEach(function (lk, i) {
      var A = infoOf(lk.a), B = infoOf(lk.b);
      if (!A || !B) return;
      route(A, B, i + 1, false);
      A.el.classList.add("is-linked"); B.el.classList.add("is-linked");
      A.el.setAttribute("data-link", i + 1); B.el.setAttribute("data-link", i + 1);
      [A.el, B.el].forEach(function (row) {   /* matching number tag on each linked row */
        var lp = document.createElement("span");
        lp.className = "link-pin"; lp.setAttribute("aria-hidden", "true"); lp.textContent = "실 " + (i + 1) + " · 연결됨";
        row.appendChild(lp);
      });
    });
    stringSvg.classList.toggle("is-drag", !!(global.Action && Action.getDrag && Action.getDrag() && Action.getDrag().dragging));
    var drag = global.Action && Action.getDrag && Action.getDrag();
    if (drag && drag.dragging) {
      var A = ptsFor(drag.from);
      if (A) {
        var srect = (stage || $("#stage")).getBoundingClientRect();
        var stw = (stage || $("#stage")).clientWidth;
        var sth = (stage || $("#stage")).clientHeight;
        var sx = srect.width / Math.max(1, stw);
        var sy = srect.height / Math.max(1, sth);
        var end = drag.end || { x: 0, y: 0 };
        var x2 = (srect.left + end.x * sx - drect.left) / scaleX;
        var y2 = (srect.top + end.y * sy - drect.top) / scaleY;
        var mid = (Action.getMid && Action.getMid()) || { x: (A.x + x2) / 2, y: (A.y + y2) / 2 };
        var mx = (srect.left + mid.x * sx - drect.left) / scaleX;
        var my = (srect.top + mid.y * sy - drect.top) / scaleY;
        /* v6.1: if the pointer is over another card, stop the string at that card's edge */
        var srcCard = (document.querySelector('.ev-row[data-eid="' + drag.from + '"]') || {}).closest;
        srcCard = srcCard ? document.querySelector('.ev-row[data-eid="' + drag.from + '"]').closest(".firm-card") : null;
        $all(".firm-card").forEach(function (cd) {
          if (cd === srcCard) return;
          var b = cd.getBoundingClientRect();
          var L = (b.left - drect.left) / scaleX, R = (b.right - drect.left) / scaleX;
          var T = (b.top - drect.top) / scaleY, B = (b.bottom - drect.top) / scaleY;
          if (x2 > L && x2 < R && y2 > T && y2 < B) x2 = (A.x < L) ? L + 2 : R - 2;
        });
        var A2 = A;  /* t19u: drag preview starts at the clue row, like the old style */
        drawPath(stringSvg, A2.x, A2.y, x2, y2, mx, my, "#ff4d4d", 4);
      }
      return;
    }
    if (selected.length === 2) {
      var sa = infoOf(selected[0]), sb = infoOf(selected[1]);
      if (sa && sb) route(sa, sb, 0, true);
    }
  }

  function showZoom(eid) {
    var ev = evById(eid);
    if (!ev) return;
    var co = (currentCase.companies || []).filter(function (c) {
      return c.id === ev.companyId;
    })[0];
    var typo = co && co.typoDetail;
    var body = typoHtml(typo) || escapeHtml(ev.detail);
    openModal(
      "<h2>오타/문서 확대 보기</h2><p class='zoom-paper'>" +
        body +
        "</p><p>" +
        escapeHtml(ev.detail) +
        "</p>"
    );
    if (global.AudioCtl) AudioCtl.click();
  }

  function setGauge(brias) {
    var fill = $("#gauge-fill");
    var score = $("#gauge-score");
    var wrap = $(".gauge-wrap");
    var t = Math.max(0, Math.min(100, brias.total));
    fill.style.width = t + "%";
    score.textContent = String(brias.total);
    wrap.classList.toggle("is-alert", !!brias.alert);
  }

  function setDaliLeft(n) {
    var el = $("#dali-left");
    if (el) el.textContent = "남은 횟수 " + n;
    var btn = $("#btn-dali");
    if (btn) btn.disabled = n <= 0;
  }

  function setBubble(text) {
    var el = $("#narmi-bubble");
    if (!el) return;
    el.textContent = shortLine(text);   /* v6.3: first sentence only; CSS clamps to 2 lines */
    el.title = String(text || "");
  }

  function setCounter(i, total, score, mode) {
    $("#case-counter").textContent = (mode === "practice" ? "연습 " : "사건 ") + i + " / " + total;
    var lab = $("#score-label");
    var prev = lab ? Number(lab.getAttribute("data-val") || 0) : 0;
    if (lab) lab.setAttribute("data-val", String(score));
    if (lab && global.FX && FX.tween && prev !== score) {
      FX.tween(prev, score, 420, "quadOut", function (v) {
        lab.textContent = "점수 " + Math.round(v);
      });
    } else if (lab) {
      lab.textContent = "점수 " + score;
    }
    $("#mode-label").textContent = mode === "practice" ? "사건은행 연습" : "본편 수사";
  }

  function loadCase(cs, bank, opts) {
    currentCase = cs;
    currentBank = bank;
    selected = [];
    renderDossier(cs);
    renderCards(cs);
    var brias = Engine.computeBrias(cs, bank);
    setGauge(brias);
    syncSelection();
    setBubble(
      cs.tutorial
        ? cs.tutorialHint || "같은 흔적 두 개를 눌러 빨간 실로 이으세요."
        : "두 개의 흔적을 연결한 뒤에 도장을 찍어요."
    );
    if (cs.tutorial && !(opts && opts.skipTutorial)) showTutorial(cs);
    else hideTutorial();
    requestAnimationFrame(drawString);
    if (global.Action && Action.beginCase) {
      var st = window.G1R && G1R.getState ? G1R.getState() : null;
      Action.beginCase(cs, st, opts || {});
    }
  }

  var tutEl = null;

  /* v5.1: scroll a clue row into view inside its card without leaving a half-row
     peeking under the sticky card header. */
  function revealRow(el) {
    var card = el && el.closest ? el.closest(".firm-card") : null;
    if (!card) { try { el.scrollIntoView({ block: "nearest" }); } catch (e) {} return; }
    var head = card.querySelector(".card-head");
    var hh = head ? head.offsetHeight : 0;
    var cr = card.getBoundingClientRect(), r = el.getBoundingClientRect();
    var k = cr.height ? card.clientHeight / cr.height : 1;
    var topIn = (r.top - cr.top) * k, botIn = (r.bottom - cr.top) * k;
    if (topIn >= hh && botIn <= card.clientHeight) return;
    card.scrollTop = Math.max(0, card.scrollTop + topIn - hh - 4);
  }
  function showTutorial(cs) {
    hideTutorial();
    var pair = (cs.correctEvidencePairs || [])[0] || [];
    var first = pair.map(function (id) { return { id: id }; });
    first.slice(0, 2).forEach(function (e) {
      var btn = document.querySelector('.ev-row[data-eid="' + e.id + '"]');
      if (btn) {
        btn.classList.add("tut-glow");
        btn.setAttribute("data-tut", "1");
        revealRow(btn);
      }
    });
    tutEl = document.createElement("div");
    tutEl.className = "tut-hint";
    var tutStep = function () {   /* v6.3: step 1 = drag the lens onto the glowing blurred row, step 2 = tap both rows */
      if (!tutEl) return;
      var veiled = document.querySelector(".ev-row[data-tut].is-veiled");
      var sc = document.getElementById("scanner");
      if (sc) sc.classList.toggle("tut-pulse", !!veiled);
      tutEl.textContent = veiled ? "🔍 돋보기를 흐린 칸에 끌어 놓아요" : "👆 반짝이는 칸 2개를 차례로 눌러요";
      setTimeout(tutStep, 400);
    };
    tutStep();
    var head = $(".dossier-head");
    if (head) head.appendChild(tutEl);
    else $(".col-desk").appendChild(tutEl);
  }
  function hideTutorial() {
    $all(".tut-glow").forEach(function (el) {
      el.classList.remove("tut-glow");
    });
    $all("[data-tut]").forEach(function (el) { el.removeAttribute("data-tut"); });
    var sc0 = document.getElementById("scanner"); if (sc0) sc0.classList.remove("tut-pulse");
    if (tutEl && tutEl.parentNode) tutEl.parentNode.removeChild(tutEl);
    tutEl = null;
  }

  function showDaliAnalysis(report, remaining) {
    var parts = report.brias.parts;
    var labels = report.brias.labels;
    var rows = Object.keys(parts)
      .map(function (k) {
        return "<tr><th>" + labels[k] + "</th><td class='num'>" + parts[k] + "</td></tr>";
      })
      .join("");
    var findings = report.findings
      .map(function (f) {
        return (
          '<div class="finding ' +
          f.level +
          '"><h3>' +
          escapeHtml(f.title) +
          "</h3><p style='margin:0'>" +
          escapeHtml(f.text) +
          "</p></div>"
        );
      })
      .join("");
    openModal(
      "<h2>달이 AI 분석</h2>" +
        "<p style='margin-top:0;color:#5C6570'>" +
        escapeHtml(report.disclaimer) +
        "</p>" +
        "<table class='brias-table'><thead><tr><th>지표 (참고 배점)</th><th>점수</th></tr></thead><tbody>" +
        rows +
        "<tr><th>합계</th><td class='num'>" +
        report.brias.total +
        " / 100" +
        (report.brias.alert ? " · 경보" : "") +
        "</td></tr></tbody></table>" +
        findings +
        "<p><strong>도우미 의견</strong> — " +
        escapeHtml(report.reason) +
        " 최종 도장은 나르미(플레이어)가 찍습니다.</p>" +
        "<p class='credit-line'>남은 분석 횟수 " +
        remaining +
        "회</p>"
    );
  }

  function showResult(judgment, cs, onNext, nextLabel) {
    showScreen("screen-result");
    var el = $("#result-card");
    var ok = judgment.correct;
    var html = "";
    html +=
      "<h2 class='" +
      (ok ? "verdict-ok" : "verdict-no") +
      "'>" +
      (judgment.timeout ? "⏰ 시간 초과" : ok ? "🎉 정확한 판단입니다" : "🤔 조금 다른 길이었어요") +
      "</h2>";
    if (judgment.timeout) {
      html +=
        "<p>제한 시간이 끝났습니다. 이 건의 교육용 정답은 <strong>" +
        verdictLabel(judgment.expected) +
        "</strong>이었습니다. 획득 0점 (가벼운 감점)</p>";
    } else {
      html +=
        "<p class='res-line'>찍은 도장 <strong>" +
        verdictLabel(judgment.stamp) +
        "</strong> · 정답 <strong>" +
        verdictLabel(judgment.expected) +
        '</strong> · <span id="result-points">0</span>점' +
        (judgment.combo > 1 ? " (콤보 x" + judgment.combo + ")" : "") +
        (judgment.timingBonus ? " · 타이밍 +" + judgment.timingBonus : "") +
        (judgment.stepMistakes ? " · 질문 오답 " + judgment.stepMistakes + "회(−" + judgment.stepPenalty + ")" : "") +
        "</p>";
    }
    /* v6.3 (easy): one short line on top; the full explanation, evidence chain and tip sit behind '더 보기' */
    html += "<p class='res-short'>" + escapeHtml(shortLine(judgment.message)) + "</p>";
    if (judgment.outcome) {
      var o = judgment.outcome;
      html += "<div class='outcome-box'><strong>" + escapeHtml(o.headline) + "</strong>" +
        (o.taxSavedEok ? "<p class='res-tax'>💰 지켜낸 세금 " + o.taxSavedEok + "억 원</p>" : "") + "</div>";
    }
    var more = "<p>" + escapeHtml(judgment.message) + "</p>";
    if (global.Casework && Casework.chainHtml && !judgment.timeout) more += Casework.chainHtml();
    if (judgment.outcome) more += "<p>정당 낙찰: " + escapeHtml(judgment.outcome.winner) + " · " + escapeHtml(judgment.outcome.text) + "</p>";
    if (judgment.policyTip) more += "<div class='tip-box'><strong>" + escapeHtml(judgment.policyTip.title) + "</strong>" + escapeHtml(judgment.policyTip.text) + "</div>";
    html += "<details class='res-more' data-qa='result-more'><summary>🧾 이 판단을 뒷받침한 증거 보기</summary>" + more + "</details>";
    html +=
      "<p class='credit-line'>가상 사건 · 담합 확정은 공정위, 조달청은 의심 확인·계약 제재 담당</p>";
    html +=
      '<p><button type="button" class="btn primary xl" id="btn-next-case">' +
      escapeHtml(nextLabel || "다음 사건") +
      "</button></p>";
    el.innerHTML = html;
    $("#btn-next-case", el).onclick = onNext;
    var pts = $("#result-points", el);
    if (pts && !judgment.timeout) {
      var target = Number(judgment.points) || 0;
      if (global.FX && FX.tween) {
        FX.tween(0, target, 500, "quadOut", function (v) {
          pts.textContent = String(Math.round(v));
        });
      } else pts.textContent = String(target);
    }
  }

  function showEnding(state, onAgain, onBank, onMaking) {
    showScreen("screen-ending");
    var el = $("#ending-copy");
    var wins = state.outcomes || [];
    var list = wins
      .map(function (o) {
        return (
          "<li>" +
          escapeHtml(o.title) +
          " → " +
          escapeHtml(o.winner) +
          (o.taxSavedEok ? " (절감 " + o.taxSavedEok + "억)" : "") +
          "</li>"
        );
      })
      .join("");
    var esc = state.escapeState || null;
    var title = "오늘 수사를 마칩니다";
    var escBlock = "";
    if (esc) {
      var kinds = { perfect: "완벽 탈출", mistakes: "실수와 함께 탈출", timeover: "시간 초과" };
      title = kinds[esc.ending] || title;
      var stars = "★★★☆☆☆".slice(3 - (esc.stars || 0), 6 - (esc.stars || 0));
      // simpler:
      stars = Array(esc.stars || 0).fill("★").join("") + Array(3 - (esc.stars || 0)).fill("☆").join("");
      var clear = esc.ending === "timeover"
        ? "제한 시간 종료"
        : (window.Room ? Room.formatClock(esc.clearMs / 1000) : "");
      escBlock =
        '<p class="end-kind">' + title + "</p>" +
        '<p class="end-stars" aria-label="' + (esc.stars || 0) + '별">' + stars + "</p>" +
        "<p>클리어 타임 " + clear + " · 실수 " + (esc.mistakes || 0) + " · 건너뛰기 " + (esc.skips || 0) + " · 힌트 " + (esc.hintsUsed || 0) + "</p>";
    }
    el.innerHTML =
      "<h2>수사본부를 나갑니다</h2>" +
      escBlock +
      "<p>본편 점수 <strong>" +
      state.score +
      "</strong>점 · 정확한 판단 " +
      state.correct +
      " / " +
      state.total +
      "</p>" +
      '<p class="tax">지켜낸 세금 ' +
      (Math.round(state.taxSaved * 10) / 10) +
      "억 원</p>" +
      "<p>공정 재입찰과 정상 경쟁으로 정당하게 선 업체들입니다.</p>" +
      "<ul>" +
      list +
      "</ul>" +
      "<div class='cta-box'><strong>불공정조달행위신고센터</strong>누구나 조달청 누리집(www.pps.go.kr)을 통해 불공정조달 행위를 신고할 수 있습니다. 이 게임의 도장은 교육용이며, 실제 신고·조사는 공식 창구를 이용해 주세요.</div>" +
      '<div class="end-actions">' +
      '<button type="button" class="btn primary" id="btn-again">다시 수사하기</button>' +
      '<button type="button" class="btn ghost" id="btn-end-bank">사건은행 보기</button>' +
      '<button type="button" class="btn ghost" id="btn-end-making">제작 노트</button>' +
      "</div>" +
      '<p class="credit-line">캐릭터·로고 ⓒ조달청(공모전 배포 자료)<br />모든 기관명·업체명·금액은 가상이며, 2026년 공개 유형에서 영감을 얻은 교육용 창작입니다.</p>';
    $("#btn-again", el).onclick = onAgain;
    $("#btn-end-bank", el).onclick = onBank;
    $("#btn-end-making", el).onclick = onMaking;
  }

  function showBank(bank, onPick, onClose) {
    var items = (bank.cases || [])
      .map(function (c) {
        return (
          '<button type="button" class="bank-item" data-id="' +
          c.id +
          '"><span class="vid">' +
          c.bankLabel +
          " · " +
          escapeHtml(c.category || "") +
          " · 카드 " + (c.companies || []).length + "개사" +
          "</span><h3>" +
          escapeHtml(c.title) +
          "</h3><p style='margin:0;color:#5C6570;font-size:14px'>" +
          escapeHtml(c.item) +
          "</p></button>"
        );
      })
      .join("");
    openModal(
      "<h2>AI 사건은행</h2><p>" +
        escapeHtml(bank.meta.reviewNote) +
        " 연습 모드에서는 본편 점수에 합산되지 않습니다.</p><p>" +
        escapeHtml(bank.meta.disclaimer) +
        '</p><div class="bank-grid">' +
        items +
        "</div>"
    );
    $all(".bank-item").forEach(function (b) {
      b.onclick = function () {
        closeModal();
        onPick(b.getAttribute("data-id"));
      };
    });
  }

  function showMaking(bank) {
    var m = bank.meta || {};
    openModal(
      "<h2>제작 노트 · Made with AI</h2>" +
        "<p>이 작품은 생성형 AI로 기획·초안을 만들고, 사람이 조달청 보도자료의 유형과 용어를 대조해 검수한 오프라인 웹 게임입니다.</p>" +
        '<div class="pipeline">' +
        "<div class='pipe'><strong>1. 제작 AI</strong>기획·규칙·코드·한국어 문안 초안을 생성형 AI와 함께 작성했습니다.</div>" +
        "<div class='pipe'><strong>2. 콘텐츠 AI</strong>사건 초안 <b>" +
        (m.generatedDrafts || 24) +
        "건</b>을 생성한 뒤, 사람이 검수하여 <b>" +
        (m.adoptedAfterReview || 18) +
        "건</b>을 채택했습니다. 게임 안 ID가 그 은행 번호입니다.</div>" +
        "<div class='pipe'><strong>3. 게임 내 도우미</strong>달이의 분석은 지금 이 사건의 숫자와 문서를 로컬 규칙으로 계산합니다. 실제 조달청 시스템이 아닙니다.</div>" +
        "</div>" +
        "<p>" +
        escapeHtml(m.briasNote) +
        "</p>" +
        "<p>" +
        escapeHtml(m.disclaimer) +
        "</p>" +
        "<p>공식 캐릭터(나르미·달이)와 조달청 로고는 공모전 배포 원본을 자르고 배치만 했으며, AI로 재생성하지 않았습니다.</p>" +
        "<p class='credit-line'>" +
        escapeHtml(m.credits) +
        " · 런타임 외부 통신 없음 · 폰트 Pretendard (SIL OFL 1.1)</p>"
    );
  }

  function bindStamps(handler) {
    hooks.onStampCommit = handler;
    $all(".stamp").forEach(function (b) {
      b.onclick = null;
      b.onpointerdown = function (e) {
        if (b.disabled) return;
        hideTutorial();
        if (global.Action && Action.handleStamp) Action.handleStamp(b.getAttribute("data-stamp"), e);
        else {
          if (global.AudioCtl) AudioCtl.stamp();
          handler(b.getAttribute("data-stamp"), selected.slice());
        }
      };
    });
  }

  function init(h) {
    hooks = h || {};
    stage = $("#stage");
    ensureModals();
    scaleStage();
    if (global.FX && FX.init) FX.init();
    /* v6.3.2: strings follow every scroll (card bodies, cards row, desk, page) and every resize, one redraw per frame */
    var redrawRaf = 0, rescale = false;
    function queueDraw(needScale) {
      if (needScale) rescale = true;
      if (redrawRaf) return;
      redrawRaf = requestAnimationFrame(function () {
        redrawRaf = 0;
        if (rescale) { rescale = false; scaleStage(); }
        drawString();
      });
    }
    function onScroll(e) {
      var t = e && e.target;
      if (t && t.closest && t.closest("#puzzle-layer, #modal-back")) return;   /* puzzle / modal scrolling never moves the desk */
      if (!lockedLinks.length && selected.length < 2) return;
      queueDraw(false);
    }
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", function () { queueDraw(true); });
    window.addEventListener("orientationchange", function () { queueDraw(true); setTimeout(function () { queueDraw(true); }, 250); });
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", function () { queueDraw(true); });
      window.visualViewport.addEventListener("scroll", function () { queueDraw(false); });
    }
  }

  global.UI = {
    init: init,
    scaleStage: scaleStage,
    showScreen: showScreen,
    loadCase: loadCase,
    setDaliLeft: setDaliLeft,
    setBubble: setBubble,
    setCounter: setCounter,
    showDaliAnalysis: showDaliAnalysis,
    showResult: showResult,
    showEnding: showEnding,
    showBank: showBank,
    showMaking: showMaking,
    showZoom: showZoom,
    openModal: openModal,
    closeModal: closeModal,
    bindStamps: bindStamps,
    hideTutorial: hideTutorial,
    toggleEvidence: toggleEvidence,
    clearSelection: clearSelection,
    clearLocks: clearLocks,
    lockPair: lockPair,
    lockedCount: lockedCount,
    setLinksNeeded: setLinksNeeded,
    unlockStamps: unlockStamps,
    stampsReady: stampsReady,
    drawString: drawString,
    isUsed: isUsed,
    unlockPairOf: unlockPairOf,
    getSelected: function () {
      return selected.slice();
    },
    verdictLabel: verdictLabel,
  };
})(window);
