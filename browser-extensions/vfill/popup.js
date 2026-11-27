(() => {
  const statusEl = document.getElementById('status');
  const zoomEl = document.getElementById('zoom');
  const modeBtns = [...document.querySelectorAll('[data-mode]')];
  const qBtns = [...document.querySelectorAll('[data-qmode]')];
  const strengthEl = document.getElementById('strength');
  const strengthVal = document.getElementById('strength-val');

  function isExtOrInternal(tab) {
    const u = tab.url || tab.pendingUrl || '';
    return /^(chrome-extension|chrome|brave|edge|about|devtools):/i.test(u);
  }

  async function targetTab() {
    const inWin = await chrome.tabs.query({ currentWindow: true });
    const active = inWin.find(t => t.active);
    if (active && active.id != null && !isExtOrInternal(active)) return active;
    let cands = inWin.filter(t => t.id != null && !isExtOrInternal(t));
    if (!cands.length) {
      const all = await chrome.tabs.query({});
      cands = all.filter(t => t.id != null && !isExtOrInternal(t));
    }
    cands.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    return cands[0] || active || null;
  }

  async function send(cmd, value) {
    const tab = await targetTab();
    if (!tab || tab.id == null) {
      return { ok: false, error: '이 페이지에서 영상을 찾지 못했어요' };
    }
    try {
      const res = await Promise.race([
        chrome.tabs.sendMessage(tab.id, { type: 'vfill', cmd, value }),
        new Promise(resolve => setTimeout(() => resolve(null), 800))
      ]);
      if (res && res.ok) return res;
      return { ok: false, error: (res && res.error) || '이 페이지에서 영상을 찾지 못했어요' };
    } catch (e) {
      return { ok: false, error: '이 페이지에서 영상을 찾지 못했어요' };
    }
  }

  function setPressed(btns, key, value) {
    for (const b of btns) {
      const on = b.dataset[key] === value;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  const keepbgBtn = document.getElementById('keepbg');
  const keepbgHint = document.getElementById('keepbg-hint');

  function renderKeepBg(on, { showHint } = {}) {
    keepbgBtn.setAttribute('aria-checked', on ? 'true' : 'false');
    if (showHint) keepbgHint.hidden = false;
  }

  async function setKeepBg(on) {
    on = !!on;
    renderKeepBg(on, { showHint: true });
    try { await chrome.storage.local.set({ vfillKeepBg: on }); } catch (e) {}
    try { await chrome.runtime.sendMessage({ type: 'vfill-keepbg-sync', enabled: on }); } catch (e) {}
    // 열린 탭의 콘텐츠 스크립트에도 알려 단축키 상태와 자동 재개가 맞게 함
    send('set-keepbg', on);
  }

  function render(state) {
    if (state && 'keepbg' in state) renderKeepBg(!!state.keepbg);
    if (!state || !state.ok) {
      statusEl.hidden = false;
      statusEl.textContent = (state && state.error) || '이 페이지에서 영상을 찾지 못했어요';
      document.body.classList.add('no-video');
      return;
    }
    statusEl.hidden = true;
    document.body.classList.remove('no-video');
    setPressed(modeBtns, 'mode', state.mode);
    setPressed(qBtns, 'qmode', state.qmode);
    zoomEl.textContent = Math.round((state.manual || 1) * 100) + '%';
    setStrengthUI(state.strength);
    document.body.classList.toggle('q-off', state.qmode === 'off');
  }

  function setStrengthUI(n) {
    let v = Number(n);
    if (!Number.isFinite(v)) v = 50;
    v = Math.max(0, Math.min(100, Math.round(v)));
    if (document.activeElement !== strengthEl) strengthEl.value = String(v);
    strengthVal.textContent = v + '%';
  }


  async function run(cmd, value) {
    const state = await send(cmd, value);
    render(state);
    return state;
  }

  modeBtns.forEach(b => b.addEventListener('click', () => run('set-mode', b.dataset.mode)));
  qBtns.forEach(b => b.addEventListener('click', () => run('set-quality', b.dataset.qmode)));
  document.getElementById('zoom-in').addEventListener('click', () => run('zoom-in'));
  document.getElementById('zoom-out').addEventListener('click', () => run('zoom-out'));
  document.getElementById('reset').addEventListener('click', () => run('reset'));

  let strengthTimer = 0;
  function pushStrength(n) {
    setStrengthUI(n);
    try { chrome.storage.local.set({ vfillStrength: n }); } catch (e) {}
    send('set-strength', n);
  }
  strengthEl.addEventListener('input', () => {
    const n = Math.max(0, Math.min(100, Math.round(+strengthEl.value || 0)));
    strengthVal.textContent = n + '%';
    clearTimeout(strengthTimer);
    // 드래그 중에도 바로 반영. 저장은 살짝만 묶음.
    send('set-strength', n);
    strengthTimer = setTimeout(() => {
      try { chrome.storage.local.set({ vfillStrength: n }); } catch (e) {}
    }, 80);
  });
  strengthEl.addEventListener('change', () => pushStrength(Math.round(+strengthEl.value || 0)));

  keepbgBtn.addEventListener('click', () => {
    const on = keepbgBtn.getAttribute('aria-checked') !== 'true';
    setKeepBg(on);
  });

  run('get-state');
  try {
    chrome.storage.local.get(['vfillStrength', 'vfillKeepBg'], d => {
      if (d && d.vfillStrength != null) setStrengthUI(d.vfillStrength);
      if (d && d.vfillKeepBg != null) renderKeepBg(!!d.vfillKeepBg);
    });
  } catch (e) {}

})();
