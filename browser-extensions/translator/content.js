(() => {
  if (globalThis.__BKT_LOADED) return;
  globalThis.__BKT_LOADED = true;

  const settings = {
    floatingButton: true,
    showOriginal: false,
  };

  const state = {
    records: [],
    textState: new WeakMap(),
    translated: false,
    running: false,
    applying: 0,
    generation: 0,
    savedText: "",
    savedRect: null,
    queue: new Set(),
    pendingRoots: new Set(),
    lazyNodes: new Set(),
    lazyTimer: 0,
    imageOverlays: [],
    dynamicTimer: 0,
    selectionTimer: 0,
    toastTimer: 0,
  };

  const SKIP_SELECTOR = [
    "script", "style", "noscript", "textarea", "input", "select", "option",
    "code", "pre", "kbd", "samp", "canvas", "iframe", "object", "embed",
    "svg", "math", "template", "[data-bkt]", "#bkt-host",
  ].join(",");

  const host = document.createElement("div");
  host.id = "bkt-host";
  host.setAttribute("data-bkt", "host");
  const hostStyles = {
    position: "fixed",
    top: "0",
    left: "0",
    width: "0",
    height: "0",
    overflow: "visible",
    "z-index": "2147483647",
    "pointer-events": "none",
    margin: "0",
    padding: "0",
    border: "0",
    background: "transparent",
    display: "block",
    visibility: "visible",
    opacity: "1",
    transform: "none",
    "clip-path": "none",
  };
  for (const [key, value] of Object.entries(hostStyles)) {
    host.style.setProperty(key, value, "important");
  }

  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = `
    * { box-sizing: border-box; }
    button, div, p, span { font-family: "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif; }
    .bkt-btn {
      pointer-events: auto;
      position: fixed;
      width: 36px;
      height: 36px;
      border-radius: 999px;
      border: 2px solid #fff;
      background: #1e3a5f;
      color: #fff;
      font-size: 15px;
      font-weight: 800;
      line-height: 1;
      letter-spacing: -0.04em;
      box-shadow: 0 8px 20px rgba(20, 28, 40, 0.28);
      cursor: pointer;
      display: none;
      align-items: center;
      justify-content: center;
      padding: 0;
    }
    .bkt-btn:hover { background: #c4493a; }
    .bkt-btn:focus-visible { outline: 3px solid #f2c14e; outline-offset: 2px; }
    .bkt-pop, .bkt-banner, .bkt-toast {
      pointer-events: auto;
      position: fixed;
      color: #1c1915;
      background: #fffdf8;
      border: 1px solid rgba(30, 58, 95, 0.16);
      box-shadow: 0 16px 40px rgba(28, 24, 18, 0.2);
    }
    .bkt-pop {
      display: none;
      width: min(340px, calc(100vw - 24px));
      max-height: min(360px, calc(100vh - 24px));
      overflow: auto;
      border-radius: 16px;
      padding: 12px 12px 10px;
    }
    .bkt-pop-bar, .bkt-actions, .bkt-banner-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .bkt-lang {
      display: inline-flex;
      align-items: center;
      min-height: 24px;
      padding: 0 8px;
      border-radius: 999px;
      background: #1e3a5f;
      color: #fff;
      font-size: 12px;
      font-weight: 700;
    }
    .bkt-x, .bkt-text-btn, .bkt-copy {
      border: 0;
      cursor: pointer;
      font-weight: 700;
    }
    .bkt-x {
      width: 28px;
      height: 28px;
      border-radius: 999px;
      background: transparent;
      color: #5c564c;
      font-size: 18px;
    }
    .bkt-x:hover { background: #f3eee4; }
    .bkt-result, .bkt-original, .bkt-msg {
      margin: 8px 0 0;
      white-space: pre-wrap;
      word-break: break-word;
      font-size: 14px;
      line-height: 1.55;
    }
    .bkt-result { color: #1c1915; }
    .bkt-original {
      color: #5c564c;
      background: #f6f1e7;
      border-radius: 10px;
      padding: 8px;
      font-size: 12px;
    }
    .bkt-msg { color: #9f2d2d; font-size: 12px; }
    .bkt-msg:empty, .bkt-original[hidden], .bkt-note[hidden] { display: none; }
    .bkt-note { margin: 6px 0 0; color: #6b6458; font-size: 12px; }
    .bkt-actions { margin-top: 10px; }
    .bkt-copy, .bkt-text-btn {
      border-radius: 999px;
      padding: 7px 12px;
      background: #1e3a5f;
      color: #fff;
      font-size: 12px;
    }
    .bkt-text-btn.secondary { background: transparent; color: #1e3a5f; border: 1px solid rgba(30, 58, 95, 0.35); }
    .bkt-copy:hover, .bkt-text-btn:hover { filter: brightness(1.08); }
    .bkt-banner {
      display: none;
      top: 12px;
      right: 12px;
      left: auto;
      width: min(360px, calc(100vw - 24px));
      border-radius: 14px;
      padding: 10px 12px;
    }
    .bkt-banner strong { font-size: 13px; }
    .bkt-banner p { margin: 4px 0 0; font-size: 13px; line-height: 1.45; }
    .bkt-banner-row { margin-top: 8px; justify-content: flex-end; }
    .bkt-toast {
      display: none;
      bottom: 16px;
      left: 50%;
      transform: translateX(-50%);
      border-radius: 999px;
      padding: 8px 14px;
      font-size: 13px;
      font-weight: 700;
    }
  `;
  shadow.append(style);

  const button = document.createElement("button");
  button.type = "button";
  button.className = "bkt-btn";
  button.textContent = "한";
  button.setAttribute("aria-label", "한국어로 번역");
  button.title = "한국어로 번역";

  const pop = document.createElement("div");
  pop.className = "bkt-pop";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "번역 결과");
  pop.tabIndex = -1;

  const popBar = document.createElement("div");
  popBar.className = "bkt-pop-bar";
  const langChip = document.createElement("span");
  langChip.className = "bkt-lang";
  langChip.textContent = "감지 중";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "bkt-x";
  closeBtn.setAttribute("aria-label", "닫기");
  closeBtn.textContent = "×";
  popBar.append(langChip, closeBtn);

  const resultEl = document.createElement("p");
  resultEl.className = "bkt-result";
  const originalEl = document.createElement("p");
  originalEl.className = "bkt-original";
  originalEl.hidden = true;
  const noteEl = document.createElement("p");
  noteEl.className = "bkt-note";
  noteEl.hidden = true;
  const msgEl = document.createElement("p");
  msgEl.className = "bkt-msg";
  msgEl.setAttribute("role", "alert");
  const actions = document.createElement("div");
  actions.className = "bkt-actions";
  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "bkt-copy";
  copyBtn.textContent = "복사";
  actions.append(copyBtn);
  pop.append(popBar, resultEl, originalEl, noteEl, msgEl, actions);

  const banner = document.createElement("div");
  banner.className = "bkt-banner";
  banner.setAttribute("role", "status");
  const bannerTitle = document.createElement("strong");
  bannerTitle.textContent = "바로번역";
  const bannerText = document.createElement("p");
  const bannerRow = document.createElement("div");
  bannerRow.className = "bkt-banner-row";
  const restoreBtn = document.createElement("button");
  restoreBtn.type = "button";
  restoreBtn.className = "bkt-text-btn secondary";
  restoreBtn.textContent = "원문 복원";
  const retryBtn = document.createElement("button");
  retryBtn.type = "button";
  retryBtn.className = "bkt-text-btn";
  retryBtn.textContent = "다시 시도";
  const bannerClose = document.createElement("button");
  bannerClose.type = "button";
  bannerClose.className = "bkt-text-btn secondary";
  bannerClose.textContent = "닫기";
  bannerRow.append(restoreBtn, retryBtn, bannerClose);
  banner.append(bannerTitle, bannerText, bannerRow);

  const toast = document.createElement("div");
  toast.className = "bkt-toast";
  toast.setAttribute("role", "status");

  shadow.append(button, pop, banner, toast);
  (document.documentElement || document.body).append(host);

  function show(el) { el.style.display = el.classList.contains("bkt-btn") ? "flex" : "block"; }
  function hide(el) { el.style.display = "none"; }

  function frameAllowsPage() {
    if (window === window.top) return true;
    return window.innerWidth >= 240 && window.innerHeight >= 160;
  }

  function looksTranslatable(text) {
    const core = String(text || "").trim();
    if (!core) return false;
    if (!/[A-Za-z\u00C0-\u024F\u0400-\u04FF\u3040-\u30FF\u3400-\u9FFF]/.test(core)) return false;
    if (/^(https?:\/\/|www\.)\S+$/i.test(core)) return false;
    if (/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(core)) return false;
    if (/^[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?:\/\S*)?$/.test(core)) return false;
    if (/^[A-Za-z]$/.test(core)) return false;
    return true;
  }

  function skipElement(el) {
    if (!el || el.nodeType !== 1) return true;
    if (el.closest(SKIP_SELECTOR)) return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function makeHiddenChecker() {
    const cache = new WeakMap();
    return function isHidden(el) {
      let cur = el;
      while (cur && cur !== document.body && cur !== document.documentElement) {
        if (cache.has(cur)) {
          if (cache.get(cur)) return true;
        } else {
          let hidden = Boolean(cur.hidden);
          if (!hidden) {
            const computed = getComputedStyle(cur);
            hidden = computed.display === "none" || computed.visibility === "hidden";
          }
          cache.set(cur, hidden);
          if (hidden) return true;
        }
        cur = cur.parentElement;
      }
      return false;
    };
  }

  function isInsideUI(node) {
    if (!node) return false;
    const el = node.nodeType === 1 ? node : node.parentElement;
    if (!el) return false;
    if (host.contains(el)) return true;
    const root = el.getRootNode?.();
    return root instanceof ShadowRoot && root.host === host;
  }

  function selectedField() {
    const el = document.activeElement;
    if (!el || isInsideUI(el)) return null;
    const isField = el.tagName === "TEXTAREA"
      || (el.tagName === "INPUT" && /^(text|search|url|tel)$/i.test(el.type || ""));
    if (!isField || el.disabled || el.readOnly) return null;
    if (el.selectionStart == null || el.selectionStart === el.selectionEnd) return null;
    return {
      text: el.value.slice(el.selectionStart, el.selectionEnd),
      rect: el.getBoundingClientRect(),
    };
  }

  function selectedRange() {
    const field = selectedField();
    if (field) return field;
    const selection = window.getSelection?.();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const anchor = selection.anchorNode;
    if (isInsideUI(anchor)) return null;
    const text = selection.toString();
    if (!text.trim()) return null;
    const range = selection.getRangeAt(0);
    const rects = range.getClientRects();
    const rect = rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
    return { text, rect };
  }

  function placeNear(el, rect) {
    const width = el.offsetWidth || 36;
    const height = el.offsetHeight || 36;
    let top = rect.bottom + 8;
    let left = rect.left;
    if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 8);
    if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8;
    if (left < 8) left = 8;
    if (top < 8) top = 8;
    el.style.top = `${Math.round(top)}px`;
    el.style.left = `${Math.round(left)}px`;
  }

  function hideButton() { hide(button); }
  function hidePop() { hide(pop); }

  function showToast(message) {
    if (window !== window.top) return;
    toast.textContent = message;
    show(toast);
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => hide(toast), 2200);
  }

  function showButton(text, rect) {
    if (!settings.floatingButton || !text.trim() || !rect) return;
    state.savedText = text;
    state.savedRect = rect;
    hide(pop);
    show(button);
    placeNear(button, rect);
  }

  function scheduleSelectionUI() {
    clearTimeout(state.selectionTimer);
    state.selectionTimer = setTimeout(() => {
      if (pop.style.display === "block") return;
      const picked = selectedRange();
      if (!picked || !settings.floatingButton) {
        hideButton();
        return;
      }
      showButton(picked.text, picked.rect);
    }, 80);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.left = "-9999px";
      document.body.append(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
  }

  function setBadge(on) {
    if (window !== window.top) return;
    chrome.runtime.sendMessage({ type: "badge", on: Boolean(on) }).catch(() => {});
  }

  function sendMessage(message) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          const err = chrome.runtime.lastError;
          if (err) {
            reject(new Error("확장 프로그램과 연결이 끊겼습니다. 페이지를 새로고침해 주세요."));
            return;
          }
          resolve(response);
        });
      } catch {
        reject(new Error("확장 프로그램과 연결이 끊겼습니다. 페이지를 새로고침해 주세요."));
      }
    });
  }

  async function openPopover(text, rect) {
    const source = String(text || "").trim();
    if (!source) {
      showToast("번역할 텍스트를 먼저 선택해 주세요.");
      return { ok: false, error: "번역할 텍스트가 없습니다." };
    }
    hideButton();
    langChip.textContent = "번역 중";
    resultEl.textContent = "번역 중…";
    originalEl.hidden = true;
    noteEl.hidden = true;
    msgEl.textContent = "";
    copyBtn.disabled = true;
    show(pop);
    if (rect && rect.width + rect.height > 0) placeNear(pop, rect);
    else {
      pop.style.top = "16px";
      pop.style.left = "16px";
    }
    pop.focus();
    try {
      const response = await sendMessage({ type: "translate", text: source.slice(0, 12000) });
      if (!response?.ok) throw new Error(response?.error || "번역에 실패했습니다.");
      if (response.skipped && response.src === "ko") {
        langChip.textContent = "한국어";
        resultEl.textContent = "이 문장은 이미 한국어로 보입니다.";
        if (settings.showOriginal) {
          originalEl.hidden = false;
          originalEl.textContent = `원문\n${source}`;
        }
      } else {
        const engineName = response.engineLabel ? ` · ${response.engineLabel}` : "";
        langChip.textContent = `${response.label || "자동 감지"}${engineName}`;
        resultEl.textContent = response.text || "";
        if (settings.showOriginal) {
          originalEl.hidden = false;
          originalEl.textContent = `원문\n${source}`;
        }
      }
      if (response.note) {
        noteEl.hidden = false;
        noteEl.textContent = response.note;
      }
      copyBtn.disabled = false;
      copyBtn.dataset.copy = response.skipped && response.src === "ko" ? source : (response.text || "");
      return { ok: true };
    } catch (error) {
      langChip.textContent = "오류";
      resultEl.textContent = "";
      msgEl.textContent = error?.message || "번역에 실패했습니다. 잠시 후 다시 시도해 주세요.";
      return { ok: false, error: msgEl.textContent };
    }
  }

  function collectTextNodes(root) {
    const isHidden = makeHiddenChecker();
    const nodes = [];
    if (!root) return nodes;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent || isInsideUI(node)) return NodeFilter.FILTER_REJECT;
        const current = state.textState.get(node);
        if (current && node.nodeValue === current.translated) return NodeFilter.FILTER_REJECT;
        if (!looksTranslatable(node.nodeValue || "")) return NodeFilter.FILTER_REJECT;
        if (skipElement(parent) || isHidden(parent)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes;
  }

  function applyTranslation(node, original, translated) {
    if (!node.isConnected || node.nodeValue !== original) return false;
    state.applying += 1;
    try {
      if (!settings.showOriginal) {
        node.nodeValue = translated;
        state.textState.set(node, { original, translated });
        state.records.push({ type: "text", node, original, translated });
        return true;
      }
      const pair = document.createElement("span");
      pair.className = "bkt-pair";
      pair.dataset.bkt = "1";
      pair.setAttribute("translate", "no");
      const tr = document.createElement("span");
      tr.className = "bkt-tr";
      tr.textContent = translated;
      const orig = document.createElement("span");
      orig.className = "bkt-orig";
      orig.textContent = original.trim();
      pair.append(tr, orig);
      node.replaceWith(pair);
      state.records.push({ type: "wrap", element: pair, original });
      return true;
    } finally {
      state.applying -= 1;
    }
  }

  function chunkNodes(nodes) {
    const chunks = [];
    let current = [];
    let size = 0;
    for (const node of nodes) {
      const len = (node.nodeValue || "").length;
      if (current.length && (current.length >= 80 || size + len > 4500)) {
        chunks.push(current);
        current = [];
        size = 0;
      }
      current.push(node);
      size += len;
    }
    if (current.length) chunks.push(current);
    return chunks;
  }

  function isNearViewport(node) {
    const el = node.parentElement;
    if (!el || typeof el.getBoundingClientRect !== "function") return true;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    const margin = 900;
    return rect.bottom >= -margin && rect.top <= window.innerHeight + margin;
  }

  function setBanner(text, options = {}) {
    if (window !== window.top) return;
    bannerText.textContent = text;
    restoreBtn.style.display = options.restore ? "inline-block" : "none";
    retryBtn.style.display = options.retry ? "inline-block" : "none";
    show(banner);
  }

  function hideBanner() {
    hide(banner);
  }

  async function translateNodes(nodes, options = {}) {
    const generation = options.generation ?? state.generation;
    const unique = [];
    const seen = new Set();
    for (const node of nodes) {
      if (!node?.isConnected || seen.has(node)) continue;
      seen.add(node);
      unique.push(node);
    }
    if (!unique.length) return { count: 0, failed: 0, error: "" };
    const chunks = chunkNodes(unique);
    let count = 0;
    let failed = 0;
    let lastError = "";
    let done = 0;
    let cursor = 0;
    const total = unique.length;
    const phase = options.phase || "번역";

    async function worker() {
      while (cursor < chunks.length && generation === state.generation) {
        const index = cursor;
        cursor += 1;
        const chunk = chunks[index];
        const originals = chunk.map((node) => node.nodeValue || "");
        if (!options.silent && window === window.top) {
          setBanner(`${phase} 중… ${done}/${total}`, { restore: state.records.length > 0 });
        }
        try {
          const response = await sendMessage({ type: "translate-batch", texts: originals });
          if (generation !== state.generation) return;
          if (!response?.ok) throw new Error(response?.error || "번역에 실패했습니다.");
          if (!response.items || response.items.length !== chunk.length) {
            throw new Error("번역 결과 수가 맞지 않습니다.");
          }
          response.items.forEach((item, itemIndex) => {
            if (item.skipped) return;
            if (applyTranslation(chunk[itemIndex], originals[itemIndex], item.text)) count += 1;
          });
        } catch (error) {
          if (generation !== state.generation) return;
          failed += chunk.length;
          lastError = error?.message || "번역에 실패했습니다.";
        }
        done += chunk.length;
        if (!options.silent && window === window.top && generation === state.generation) {
          setBanner(`${phase} 중… ${Math.min(done, total)}/${total}`, { restore: true });
        }
      }
    }

    await worker();
    return { count, failed, error: lastError };
  }

  async function translatePage() {
    if (!frameAllowsPage()) return { ok: true, action: "skipped-frame", count: 0 };
    if (state.running) return { ok: true, action: "translated", count: 0, already: true };
    if (state.translated && state.records.length) {
      return { ok: true, action: "already", count: state.records.length };
    }
    const generation = ++state.generation;
    state.running = true;
    try {
      if (window === window.top) setBanner("번역할 문장을 찾는 중…");
      await new Promise((resolve) => setTimeout(resolve, 0));
      const nodes = collectTextNodes(document.body);
      if (generation !== state.generation) return { ok: false, error: "번역이 취소되었습니다." };
      if (!nodes.length) {
        if (window === window.top) setBanner("번역할 외국어 문장을 찾지 못했습니다.", { restore: false });
        return { ok: true, action: "empty", count: 0 };
      }
      const near = [];
      const far = [];
      for (const node of nodes) (isNearViewport(node) ? near : far).push(node);
      if (!near.length) near.push(...far.splice(0, 12));
      state.translated = true;
      setBadge(true);
      observe();
      const visible = await translateNodes(near, { generation, phase: "화면에 보이는 문장 번역" });
      if (generation !== state.generation) return { ok: false, error: "번역이 취소되었습니다." };
      if (far.length) armLazy(far, generation);
      const count = visible.count;
      const failed = visible.failed;
      const error = visible.error;
      if (!count && !failed) {
        state.translated = state.records.length > 0;
        if (!state.translated) setBadge(false);
        if (window === window.top) setBanner("번역할 외국어 문장을 찾지 못했습니다.");
        return { ok: true, action: "empty", count: 0 };
      }
      if (window === window.top) {
        if (failed && count) {
          setBanner(`${count}곳을 번역했습니다. 일부 문장은 실패했습니다. ${error || ""}`.trim(), {
            restore: true,
            retry: true,
          });
        } else if (failed && !count) {
          state.translated = false;
          setBadge(false);
          setBanner(error || "번역에 실패했습니다. 잠시 후 다시 시도해 주세요.", { retry: true });
          return { ok: false, error: error || "번역에 실패했습니다.", count: 0, failed };
        } else if (far.length) {
          setBanner(`화면에 보이는 ${count}곳을 번역했습니다. 스크롤하면 이어서 번역합니다.`, { restore: true });
        } else {
          setBanner(`${count}곳을 한국어로 바꿨습니다.`, { restore: true });
        }
      }
      return {
        ok: true,
        action: failed ? "partial" : "translated",
        count,
        failed,
        error,
      };
    } finally {
      state.running = false;
    }
  }

  function restorePage() {
    const count = state.records.length;
    state.generation += 1;
    state.translated = false;
    state.queue.clear();
    state.pendingRoots.clear();
    state.lazyNodes.clear();
    clearTimeout(state.lazyTimer);
    clearTimeout(state.dynamicTimer);
    state.lazyObserver?.disconnect();
    state.lazyObserver = null;
    state.applying += 1;
    try {
      for (let i = state.records.length - 1; i >= 0; i -= 1) {
        const rec = state.records[i];
        if (rec.type === "text" && rec.node?.isConnected) rec.node.nodeValue = rec.original;
        if (rec.type === "wrap" && rec.element?.isConnected) {
          rec.element.replaceWith(document.createTextNode(rec.original));
        }
      }
      state.records = [];
      state.queue.clear();
    } finally {
      state.applying -= 1;
    }
    setBadge(false);
    if (window === window.top) setBanner("페이지를 원문으로 되돌렸습니다.", { restore: false });
    return { ok: true, action: "restored", count };
  }

  function ensureLazyObserver(generation) {
    if (state.lazyObserver && state.lazyGeneration === generation) return state.lazyObserver;
    state.lazyObserver?.disconnect();
    state.lazyGroups = new Map();
    state.lazyGeneration = generation;
    const observer = new IntersectionObserver((entries) => {
      if (generation !== state.generation || !state.translated) return;
      const ready = [];
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        ready.push(...(state.lazyGroups.get(entry.target) || []));
        state.lazyGroups.delete(entry.target);
      }
      if (!ready.length) return;
      ready.forEach((node) => state.lazyNodes.add(node));
      clearTimeout(state.lazyTimer);
      state.lazyTimer = setTimeout(() => {
        flushLazy(generation).catch(() => {});
      }, 350);
    }, { root: null, rootMargin: "700px 0px" });
    state.lazyObserver = observer;
    return observer;
  }

  function armLazy(nodes, generation) {
    const observer = ensureLazyObserver(generation);
    for (const node of nodes) {
      const el = node.parentElement;
      if (!el) continue;
      if (!state.lazyGroups.has(el)) state.lazyGroups.set(el, []);
      state.lazyGroups.get(el).push(node);
      observer.observe(el);
    }
  }

  async function flushLazy(generation) {
    if (generation !== state.generation || !state.translated) return;
    const nodes = [...state.lazyNodes].filter((node) => node.isConnected);
    state.lazyNodes.clear();
    if (!nodes.length) return;
    if (state.running) {
      nodes.forEach((node) => state.lazyNodes.add(node));
      clearTimeout(state.lazyTimer);
      state.lazyTimer = setTimeout(() => {
        flushLazy(generation).catch(() => {});
      }, 400);
      return;
    }
    state.running = true;
    try {
      const result = await translateNodes(nodes, { generation, phase: "스크롤한 문장 번역" });
      if (generation === state.generation && result.count && window === window.top) {
        setBanner(`지금까지 ${state.records.length}곳을 번역했습니다. 더 내리면 이어서 번역합니다.`, { restore: true });
      }
    } finally {
      state.running = false;
    }
  }

  function observe() {
    if (!document.body || state.bodyWatch) return;
    state.bodyWatch = true;
    const observer = new MutationObserver((mutations) => {
      if (!state.translated || state.applying) return;
      for (const mutation of mutations) {
        if (mutation.type === "characterData" && mutation.target?.nodeType === 3) {
          state.queue.add(mutation.target);
        }
        if (mutation.type === "childList") {
          mutation.addedNodes.forEach((node) => state.pendingRoots.add(node));
        }
      }
      clearTimeout(state.dynamicTimer);
      state.dynamicTimer = setTimeout(() => {
        flushDynamic().catch(() => {});
      }, 800);
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    state.observer = observer;
  }

  async function flushDynamic() {
    if (!state.translated || state.running || state.applying) {
      if (state.translated && (state.running || state.applying)) {
        clearTimeout(state.dynamicTimer);
        state.dynamicTimer = setTimeout(() => {
          flushDynamic().catch(() => {});
        }, 800);
      }
      return;
    }
    const generation = state.generation;
    for (const root of state.pendingRoots) {
      if (root.nodeType === 3) state.queue.add(root);
      else if (root.nodeType === 1 && root.dataset?.bkt !== "1" && root.id !== "bkt-host") {
        collectTextNodes(root).forEach((node) => state.queue.add(node));
      }
    }
    state.pendingRoots.clear();
    const nodes = [...state.queue].filter((node) => (
      node.isConnected
      && node.parentElement
      && !skipElement(node.parentElement)
      && looksTranslatable(node.nodeValue || "")
      && !(state.textState.get(node) && state.textState.get(node).translated === node.nodeValue)
    ));
    state.queue.clear();
    if (!nodes.length || generation !== state.generation) return;
    const near = [];
    const far = [];
    for (const node of nodes) (isNearViewport(node) ? near : far).push(node);
    if (far.length) armLazy(far, generation);
    if (!near.length) return;
    state.running = true;
    try {
      await translateNodes(near, { silent: true, generation, phase: "새 문장 번역" });
    } finally {
      state.running = false;
    }
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== "translate-status" || !message.text) return;
    if (state.running || state.translated) setBanner(message.text, { restore: state.records.length > 0 });
    if (pop.style.display === "block") {
      noteEl.hidden = false;
      noteEl.textContent = message.text;
    }
  });

  function findImage(url) {
    if (!url) return null;
    return [...document.images].find((img) => img.currentSrc === url || img.src === url) || null;
  }

  function collectPageImages() {
    if (!globalThis.BktOcrMap) return [];
    return [...document.images].filter((img) => {
      const width = img.naturalWidth || img.clientWidth;
      const height = img.naturalHeight || img.clientHeight;
      return !BktOcrMap.shouldSkipImage(width, height, "batch") && Boolean(img.currentSrc || img.src);
    });
  }

  function placeImageHost(record) {
    if (!record.img.isConnected) {
      record.host.remove();
      return;
    }
    const rect = record.img.getBoundingClientRect();
    record.host.style.left = `${window.scrollX + rect.left}px`;
    record.host.style.top = `${window.scrollY + rect.top}px`;
    record.host.style.width = `${rect.width}px`;
    record.host.style.height = `${rect.height}px`;
    record.render();
  }

  function repositionImageOverlays() {
    state.imageOverlays = state.imageOverlays.filter((record) => record.host.isConnected);
    for (const record of state.imageOverlays) placeImageHost(record);
  }

  function removeImageOverlay(img) {
    state.imageOverlays = state.imageOverlays.filter((record) => {
      if (record.img !== img) return true;
      record.host.remove();
      return false;
    });
  }

  function drawImageOverlay(img, blocks, recognized) {
    removeImageOverlay(img);
    const host = document.createElement("div");
    host.className = "bkt-img-host";
    host.dataset.bkt = "1";
    const layer = document.createElement("div");
    layer.className = "bkt-img-layer";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "bkt-img-toggle";
    toggle.textContent = "원문 보기";
    let showing = true;
    const record = { img, host, render: () => {} };
    record.render = () => {
      layer.replaceChildren();
      if (!showing) return;
      const rect = img.getBoundingClientRect();
      const fit = getComputedStyle(img).objectFit || "fill";
      const content = BktOcrMap.imageContentBox(
        rect.width,
        rect.height,
        img.naturalWidth || recognized.width,
        img.naturalHeight || recognized.height,
        fit
      );
      const overlays = BktOcrMap.mapBlocksToOverlay(blocks, {
        ocrWidth: recognized.width,
        ocrHeight: recognized.height,
        ...content,
      });
      for (const item of overlays) {
        const line = document.createElement("div");
        line.className = "bkt-img-line";
        line.textContent = item.text;
        line.style.left = `${item.left}px`;
        line.style.top = `${item.top}px`;
        line.style.width = `${item.width}px`;
        line.style.height = `${item.height}px`;
        line.style.fontSize = `${item.fontSize}px`;
        layer.append(line);
      }
    };
    toggle.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      showing = !showing;
      toggle.textContent = showing ? "원문 보기" : "번역 보기";
      record.render();
    });
    host.append(layer, toggle);
    (document.documentElement || document.body).append(host);
    state.imageOverlays.push(record);
    placeImageHost(record);
  }

  async function translateImageElement(img, mode) {
    const width = img.naturalWidth || img.clientWidth;
    const height = img.naturalHeight || img.clientHeight;
    if (!globalThis.BktOcrMap || BktOcrMap.shouldSkipImage(width, height, mode)) {
      if (mode !== "batch") showToast("이미지가 너무 작아 글자를 읽기 어렵습니다.");
      return { ok: false, skipped: true, count: 0 };
    }
    const url = img.currentSrc || img.src;
    if (!url) {
      showToast("이미지 주소를 찾지 못했습니다.");
      return { ok: false, count: 0 };
    }
    const recognized = await sendMessage({ type: "ocr-image", url });
    if (!recognized?.ok) throw new Error(recognized?.error || "이미지에서 글자를 읽지 못했습니다.");
    const blocks = BktOcrMap.prepareOcrBlocks(recognized.lines);
    if (!blocks.length) {
      if (mode !== "batch") showToast("이미지에서 번역할 글자를 찾지 못했습니다.");
      return { ok: true, count: 0 };
    }
    const translated = await sendMessage({ type: "translate-batch", texts: blocks.map((block) => block.text) });
    if (!translated?.ok) throw new Error(translated?.error || "번역에 실패했습니다.");
    const ready = blocks.map((block, index) => ({
      ...block,
      translation: translated.items?.[index]?.skipped ? "" : (translated.items?.[index]?.text || ""),
    })).filter((block) => block.translation && block.translation.trim() && block.translation.trim() !== block.text.trim());
    if (!ready.length) {
      if (mode !== "batch") showToast("이미지 글자는 이미 한국어이거나 번역 결과가 없습니다.");
      return { ok: true, count: 0 };
    }
    drawImageOverlay(img, ready, recognized);
    return { ok: true, count: ready.length };
  }

  async function translateAllImages() {
    const images = collectPageImages();
    if (!images.length) {
      showToast("번역할 이미지를 찾지 못했습니다. 80px보다 작은 아이콘은 건너뜁니다.");
      return { ok: true, action: "empty", count: 0 };
    }
    let count = 0;
    let failed = 0;
    for (let index = 0; index < images.length; index += 1) {
      showToast(`이미지 번역 중 ${index + 1}/${images.length}`);
      try {
        const result = await translateImageElement(images[index], "batch");
        count += result.count || 0;
      } catch (error) {
        failed += 1;
        showToast(error?.message || "이미지 번역에 실패했습니다.");
      }
    }
    showToast(count ? `이미지 글자 ${count}줄을 번역했습니다.` : "이미지에서 번역할 글자를 찾지 못했습니다.");
    return { ok: failed === 0 || count > 0, action: "translated", count, failed };
  }

  async function handle(message) {
    const type = message?.type;
    if (type === "translate-selection") {
      const live = selectedRange();
      const text = (live?.text || "").trim() ? live.text : (message.text || "");
      const rect = live?.rect || state.savedRect || { top: 16, left: 16, bottom: 16, right: 16, width: 0, height: 0 };
      if (!String(text).trim()) {
        if (document.hasFocus()) showToast("번역할 텍스트를 먼저 선택해 주세요.");
        return { ok: false, error: "번역할 텍스트가 없습니다." };
      }
      return openPopover(text, rect);
    }
    if (type === "translate-image") {
      const img = findImage(message.url);
      if (!img) return { ok: false, error: "이 프레임에서 이미지를 찾지 못했습니다." };
      try {
        return await translateImageElement(img, "click");
      } catch (error) {
        showToast(error?.message || "이미지 번역에 실패했습니다.");
        return { ok: false, error: error?.message || "이미지 번역에 실패했습니다." };
      }
    }
    if (type === "translate-all-images") {
      try {
        return await translateAllImages();
      } catch (error) {
        showToast(error?.message || "이미지 번역에 실패했습니다.");
        return { ok: false, error: error?.message || "이미지 번역에 실패했습니다." };
      }
    }
    if (type === "translate-page") return translatePage();
    if (type === "restore-page") return restorePage();
    if (type === "toggle-page") return state.translated ? restorePage() : translatePage();
    return { ok: false, error: "알 수 없는 요청입니다." };
  }

  button.addEventListener("mousedown", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    openPopover(state.savedText, state.savedRect);
  });
  closeBtn.addEventListener("click", () => hidePop());
  copyBtn.addEventListener("click", async () => {
    const text = copyBtn.dataset.copy || resultEl.textContent || "";
    if (!text.trim()) return;
    await copyText(text);
    const previous = copyBtn.textContent;
    copyBtn.textContent = "복사했습니다";
    setTimeout(() => { copyBtn.textContent = previous; }, 1200);
  });
  restoreBtn.addEventListener("click", () => restorePage());
  retryBtn.addEventListener("click", async () => {
    if (state.translated) restorePage();
    await translatePage();
  });
  bannerClose.addEventListener("click", () => hideBanner());

  document.addEventListener("mouseup", (event) => {
    if (event.composedPath?.().includes(host)) return;
    scheduleSelectionUI();
  }, true);
  document.addEventListener("keyup", (event) => {
    if (event.key === "Shift" || event.key.startsWith("Arrow")) scheduleSelectionUI();
  }, true);
  document.addEventListener("mousedown", (event) => {
    if (event.composedPath?.().includes(host)) return;
    hideButton();
    hidePop();
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      hideButton();
      hidePop();
    }
  }, true);
  document.addEventListener("scroll", () => {
    hideButton();
    if (pop.style.display === "block") hidePop();
    repositionImageOverlays();
  }, true);
  window.addEventListener("resize", () => {
    hideButton();
    hidePop();
    repositionImageOverlays();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (Object.prototype.hasOwnProperty.call(changes, "floatingButton")) {
      settings.floatingButton = Boolean(changes.floatingButton.newValue);
      if (!settings.floatingButton) hideButton();
    }
    if (Object.prototype.hasOwnProperty.call(changes, "showOriginal")) {
      settings.showOriginal = Boolean(changes.showOriginal.newValue);
    }
  });

  chrome.storage.local.get(["floatingButton", "showOriginal"]).then((stored) => {
    if (typeof stored.floatingButton === "boolean") settings.floatingButton = stored.floatingButton;
    if (typeof stored.showOriginal === "boolean") settings.showOriginal = stored.showOriginal;
  }).catch(() => {});

  globalThis.__BKT = { handle };
})();
