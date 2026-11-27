/* MAIN world, document_start. Registered only when "백그라운드 재생 유지" is on,
   or injected into an already-open tab when the toggle changes. */
(() => {
  const api = window.__vfillKeepBg;
  if (api && api.installed) {
    try { api.set(true); } catch (e) {}
    return;
  }

  let enabled = false;
  let lastBlock = 0;
  let lastUserIntent = 0;
  const savedProps = [];
  const savedOn = [];
  const listeners = [];
  let hooked = false;
  let origHasFocus = null;

  const BLOCK = {
    visibilitychange: true,
    webkitvisibilitychange: true,
    blur: true,
    focusout: true,
    pagehide: true,
    freeze: true
  };

  function markUserIntent() { lastUserIntent = Date.now(); }

  function shouldBlock(e) {
    if (!enabled) return false;
    if (e.type === 'mouseleave') {
      const t = e.target;
      return t === document || t === document.documentElement || t === document.body;
    }
    return !!BLOCK[e.type];
  }

  function onCapture(e) {
    if (!shouldBlock(e)) return;
    lastBlock = Date.now();
    try { e.stopImmediatePropagation(); } catch (err) {}
    try { e.stopPropagation(); } catch (err) {}
  }

  function hookProp(obj, key, value) {
    if (!obj) return;
    let orig;
    try { orig = Object.getOwnPropertyDescriptor(obj, key); } catch (e) { return; }
    try {
      Object.defineProperty(obj, key, {
        configurable: true,
        enumerable: !!(orig && orig.enumerable),
        get() {
          if (enabled) return value;
          if (orig && typeof orig.get === 'function') return orig.get.call(this);
          if (orig && Object.prototype.hasOwnProperty.call(orig, 'value')) return orig.value;
          return value;
        },
        set() {}
      });
      savedProps.push({ obj, key, orig });
    } catch (e) {}
  }

  function hookOn(obj, key) {
    if (!obj) return;
    let orig;
    try { orig = Object.getOwnPropertyDescriptor(obj, key); } catch (e) {}
    const rec = { obj, key, orig, stored: undefined };
    try {
      Object.defineProperty(obj, key, {
        configurable: true,
        enumerable: true,
        get() {
          if (enabled) return rec.stored === undefined ? null : rec.stored;
          if (orig && typeof orig.get === 'function') return orig.get.call(this);
          return rec.stored === undefined ? null : rec.stored;
        },
        set(fn) {
          rec.stored = fn;
          if (orig && typeof orig.set === 'function') {
            try { orig.set.call(this, enabled ? null : fn); } catch (e) {}
          }
        }
      });
      savedOn.push(rec);
      if (enabled && orig && typeof orig.set === 'function') {
        try { orig.set.call(obj, null); } catch (e) {}
      }
    } catch (e) {}
  }

  function add(target, type, fn) {
    target.addEventListener(type, fn, true);
    listeners.push({ target, type, fn });
  }

  function install() {
    if (hooked) return;
    hooked = true;
    const proto = Document.prototype;
    hookProp(proto, 'hidden', false);
    hookProp(proto, 'visibilityState', 'visible');
    hookProp(proto, 'webkitHidden', false);
    hookProp(proto, 'webkitVisibilityState', 'visible');
    hookProp(document, 'hidden', false);
    hookProp(document, 'visibilityState', 'visible');
    hookProp(document, 'webkitHidden', false);
    hookProp(document, 'webkitVisibilityState', 'visible');
    try {
      origHasFocus = proto.hasFocus;
      proto.hasFocus = function () {
        if (enabled) return true;
        return origHasFocus ? origHasFocus.apply(this, arguments) : true;
      };
    } catch (e) {}
    hookOn(document, 'onvisibilitychange');
    hookOn(document, 'onwebkitvisibilitychange');
    hookOn(document, 'onblur');
    hookOn(document, 'onfocusout');
    hookOn(document, 'onpagehide');
    hookOn(window, 'onblur');
    hookOn(window, 'onfocusout');
    hookOn(window, 'onpagehide');
    hookOn(window, 'onvisibilitychange');

    const types = ['visibilitychange', 'webkitvisibilitychange', 'blur', 'focusout', 'pagehide', 'freeze', 'mouseleave'];
    for (const t of types) {
      add(window, t, onCapture);
      add(document, t, onCapture);
    }

    add(document, 'pointerdown', e => {
      const t = e.target;
      if (!t) return;
      if (t.closest && t.closest('video, audio, [controls]')) markUserIntent();
    });
    add(document, 'keydown', e => {
      const k = e.key || e.code || '';
      if (k === ' ' || k === 'Spacebar' || k === 'Space' || k === 'k' || k === 'K' ||
          k === 'MediaPlayPause' || e.code === 'Space') markUserIntent();
    });
    add(document, 'pause', e => {
      if (!enabled) return;
      const v = e.target;
      if (!v || v.tagName !== 'VIDEO' && v.tagName !== 'AUDIO') return;
      if (Date.now() - lastUserIntent < 400) return;
      if (Date.now() - lastBlock > 300) return;
      const resume = () => {
        if (!enabled || !v.paused) return;
        const p = v.play();
        if (p && p.catch) p.catch(() => {});
      };
      try { resume(); } catch (err) {}
      setTimeout(resume, 0);
    });
  }

  function restore() {
    for (const rec of savedOn) {
      if (rec.orig && typeof rec.orig.set === 'function' && rec.stored != null) {
        try { rec.orig.set.call(rec.obj, rec.stored); } catch (e) {}
      }
    }
  }

  function set(on) {
    install();
    enabled = !!on;
    try {
      document.documentElement.setAttribute('data-vfill-keepbg', enabled ? '1' : '0');
    } catch (e) {}
    if (!enabled) restore();
    else {
      for (const rec of savedOn) {
        if (rec.orig && typeof rec.orig.set === 'function') {
          try { rec.orig.set.call(rec.obj, null); } catch (e) {}
        }
      }
    }
  }

  window.__vfillKeepBg = {
    installed: true,
    set,
    get() { return enabled; }
  };

  try {
    window.addEventListener('vfill-keepbg', ev => {
      const on = ev && ev.detail != null ? !!ev.detail : true;
      set(on);
    });
  } catch (e) {}

  set(true);
})();
