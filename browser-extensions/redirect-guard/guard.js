// 리디렉션 가드: 사용자가 직접 누르지 않은 광고/제휴 사이트 이동을 막아요. (MAIN world, document_start)
(() => {
  if (window.__rgGuard) return;
  Object.defineProperty(window, '__rgGuard', {value: true});
  const L = {"hard_hosts": ["s.click.aliexpress.com", "click.aliexpress.com", "star.aliexpress.com", "a.aliexpress.com", "go.aliexpress.com", "sale.aliexpress.com", "addon-analytic.com", "popads.net", "popcash.net", "popunder.net", "propellerads.com", "propellerclick.com", "oclasrv.com", "onclickads.net", "onclkds.com", "onclickperformance.com", "rtmark.net", "propu.sh", "adsterra.com", "adsterratech.com", "highperformanceformat.com", "profitabledisplaynetwork.com", "effectiveratecpm.com", "effectivegatecpm.com", "exoclick.com", "exosrv.com", "realsrv.com", "magsrv.com", "pemsrv.com", "juicyads.com", "hilltopads.net", "hilltopads.com", "clickadu.com", "clickadu.net", "admaven.com", "ad-maven.com", "popmyads.com", "richpush.co", "pushground.com", "galaksion.com", "clickaine.com", "monetag.com", "dolohen.com", "adcash.com", "trafficstars.com", "tsyndicate.com", "zeropark.com", "adskeeper.com", "admitad.com", "alitems.com", "alitems.site", "epn.bz", "aliclick.shop", "temu.to"], "soft_hosts": ["aliexpress.com", "aliexpress.ru", "aliexpress.us", "temu.com", "shein.com", "adf.ly", "shorte.st", "sh.st", "ouo.io", "ouo.press", "bc.vc", "exe.io", "shrinkme.io", "cpmlink.net", "linkvertise.com", "adfoc.us"], "aff_params": ["aff_fcid", "aff_fsk", "aff_platform", "aff_trace_key", "aff_short_key", "aff_request_id", "afSmartRedirect"], "heur_regex": "(/afu\\.php|/apu\\.php|[?&](zoneid|zone_id|aff_id|affid|aff_sub|clickid|click_id|subid|sub_id|offer_id|offerid)=)"};
  const HEUR = new RegExp(L.heur_regex, 'i');
  const AFF = new RegExp('[?&](' + L.aff_params.join('|') + ')=', 'i');
  const inList = (h, list) => list.some(d => h === d || h.endsWith('.' + d));
  const site = h => { const p = h.split('.'); return p.slice(/^(co|or|ne|go|ac|re|com|net|org|gov|edu)$/.test(p[p.length-2]) && p[p.length-1].length === 2 ? -3 : -2).join('.'); };
  const here = () => { try { return location.hostname; } catch (e) { return ''; } };
  const parse = u => { try { return new URL(String(u), location.href); } catch (e) { return null; } };
  // 'hard' = 항상 막음, 'soft' = 자동 이동일 때만 막음
  function classify(u) {
    const x = parse(u);
    if (!x || !/^https?:$/.test(x.protocol)) return null;
    const h = x.hostname.toLowerCase(), cur = here();
    if (inList(h, L.hard_hosts)) return 'hard';
    if (/(^|\.)aliexpress\.[a-z.]+$/.test(h) && AFF.test(x.search)) return 'hard';
    if (site(h) === site(cur)) return null;
    if (inList(h, L.soft_hosts) || HEUR.test(x.pathname + x.search)) return 'soft';
    return 'other';
  }
  const crossSite = u => { const x = parse(u); return !!x && /^https?:$/.test(x.protocol) && site(x.hostname) !== site(here()); };
  const active = () => !!(navigator.userActivation && navigator.userActivation.isActive);
  // 마지막 실제 클릭이 링크/버튼 같은 눌러도 되는 곳이었는지 기록
  let lastClick = {t: 0, ok: false}, suspectUntil = 0;
  const INTER = 'a[href],area[href],button,input,select,textarea,label,summary,video,audio,[role=button],[role=link],[role=menuitem],[role=tab],[role=option],[role=checkbox],[onclick],[contenteditable=""],[contenteditable=true]';
  function interactive(el) {
    if (!el || el.nodeType !== 1) return false;
    const vw = innerWidth, vh = innerHeight;
    let r; try { r = el.getBoundingClientRect(); } catch (e) {}
    const huge = r && r.width >= vw * 0.8 && r.height >= vh * 0.8;
    const ctl = el.closest(INTER);
    if (huge) {
      // 화면을 덮은 투명 레이어는 클릭 가능한 곳으로 치지 않음
      if (!ctl || ctl === document.body || ctl === document.documentElement) return false;
      const s = getComputedStyle(ctl);
      if (parseFloat(s.opacity) < 0.1 || !(ctl.textContent || '').trim()) return false;
    }
    if (ctl) return true;
    try { return getComputedStyle(el).cursor === 'pointer'; } catch (e) { return false; }
  }
  const rec = e => { if (e.isTrusted) lastClick = {t: Date.now(), ok: interactive(e.composedPath ? e.composedPath()[0] : e.target)}; };
  addEventListener('pointerdown', rec, true);
  addEventListener('keydown', e => { if (e.isTrusted && (e.key === 'Enter' || e.key === ' ')) lastClick = {t: Date.now(), ok: true}; }, true);
  const userish = () => active() && lastClick.ok && Date.now() - lastClick.t < 5000 && Date.now() > suspectUntil;
  const arm = () => { suspectUntil = Date.now() + 3000; };
  let sent = 0;
  function note(u, how) {
    if (++sent > 50) return;
    try { window.postMessage({__rg: 1, url: String(u).slice(0, 500), how}, location.origin === 'null' ? '*' : location.origin); } catch (e) {}
  }

  // 1) 페이지 자체 이동: location.href=, location=, document.location, top.location(같은 출처 iframe),
  //    location.assign/replace, meta refresh, form 자동 제출, a.click(), navigation.navigate(), setTimeout 등 모두 여기로 옴
  if (window.navigation && navigation.addEventListener) {
    navigation.addEventListener('navigate', e => {
      if (!e.cancelable || e.hashChange || e.downloadRequest) return;
      const u = e.destination && e.destination.url;
      const c = classify(u);
      let block = false;
      if (c === 'hard') block = true;
      else if (c === 'soft') block = !e.userInitiated && !userish();
      else if (c === 'other') block = !e.userInitiated && Date.now() < suspectUntil;
      if (block) { e.preventDefault(); arm(); note(u, 'navigate'); }
    });
  }

  // 2) 새 창/새 탭: window.open
  const oOpen = window.open;
  const nOpen = {open(u, ...r) {
    const c = classify(u || '');
    const x = parse(u || '');
    let block = false;
    if (!active()) block = true;
    else if (c === 'hard') block = true;
    else if (c === 'soft' && !userish()) block = true;
    else if (x && x.href.split('#')[0] === location.href.split('#')[0] && !lastClick.ok) block = true; // 탭언더(현재 페이지를 새 탭에 복제)
    else if ((c === 'other' || c === 'soft') && !lastClick.ok) block = true; // 빈 곳 클릭 → 팝언더
    else if (Date.now() < suspectUntil && c) block = true;
    if (block) { arm(); note(u, 'window.open'); return null; }
    return oOpen.call(this, u, ...r);
  }}.open;
  try { Object.defineProperty(nOpen, 'toString', {value: () => 'function open() { [native code] }'}); } catch (e) {}
  window.open = nOpen;

  // 3) 링크 클릭 가로채기 / 가짜 클릭(a.click(), dispatchEvent)으로 새 탭 열기
  function linkBlock(a, trusted) {
    const href = a.href; if (!href) return false;
    const c = classify(href);
    if (c === 'hard') return true;
    if (trusted) {
      // 화면 전체를 덮은 투명 광고 링크
      if (c && !interactive(a)) return true;
      return false;
    }
    if (c === 'soft') return !userish();
    if (c === 'other' && (a.target && !/^_(self|top|parent)$/i.test(a.target))) return !userish() || !a.isConnected;
    if (c && Date.now() < suspectUntil) return true;
    return false;
  }
  addEventListener('click', e => {
    const p = e.composedPath ? e.composedPath() : [e.target];
    const a = p.find(n => n && n.nodeType === 1 && (n.localName === 'a' || n.localName === 'area') && n.href);
    if (a && linkBlock(a, e.isTrusted)) { e.preventDefault(); e.stopImmediatePropagation(); arm(); note(a.href, e.isTrusted ? 'overlay-link' : 'synthetic-click'); }
  }, true);
  const isLink = n => n && (n instanceof HTMLAnchorElement || n instanceof HTMLAreaElement);
  const oClick = HTMLElement.prototype.click;
  HTMLElement.prototype.click = {click() {
    if (isLink(this) && !this.isConnected && linkBlock(this, false)) { arm(); note(this.href, 'a.click'); return; }
    return oClick.call(this);
  }}.click;
  const oDispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = {dispatchEvent(ev) {
    if (ev && ev.type === 'click' && isLink(this) && !this.isConnected && linkBlock(this, false)) { arm(); note(this.href, 'dispatchEvent'); return false; }
    return oDispatch.call(this, ev);
  }}.dispatchEvent;

  // 4) 새 탭으로 제출되는 폼(target=_blank)
  const formBlock = f => {
    const t = f.target; if (!t || /^_(self|top|parent)$/i.test(t)) return false; // 같은 창은 1)에서 처리
    const c = classify(f.action);
    return c === 'hard' || (c && !userish());
  };
  const oSubmit = HTMLFormElement.prototype.submit;
  HTMLFormElement.prototype.submit = {submit() { if (formBlock(this)) { arm(); note(this.action, 'form'); return; } return oSubmit.call(this); }}.submit;
  const oReq = HTMLFormElement.prototype.requestSubmit;
  if (oReq) HTMLFormElement.prototype.requestSubmit = {requestSubmit(...a) { if (formBlock(this)) { arm(); note(this.action, 'form'); return; } return oReq.apply(this, a); }}.requestSubmit;
  addEventListener('submit', e => { if (!e.isTrusted && formBlock(e.target)) { e.preventDefault(); arm(); note(e.target.action, 'form'); } }, true);
})();
