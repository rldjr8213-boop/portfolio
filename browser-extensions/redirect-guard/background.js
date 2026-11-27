importScripts('lists.js');
const L = self.RG_LISTS;
const HEUR = new RegExp(L.heur_regex, 'i');
const AFF = new RegExp('[?&](' + L.aff_params.join('|') + ')=', 'i');
const inList = (h, list) => list.some(d => h === d || h.endsWith('.' + d));
function classify(u) {
  let x; try { x = new URL(u); } catch (e) { return null; }
  if (!/^https?:$/.test(x.protocol)) return null;
  const h = x.hostname.toLowerCase();
  if (inList(h, L.hard_hosts)) return 'hard';
  if (/(^|\.)aliexpress\.[a-z.]+$/.test(h) && AFF.test(x.search)) return 'hard';
  if (HEUR.test(x.pathname + x.search)) return 'heur';
  if (inList(h, L.soft_hosts)) return 'soft';
  return null;
}
// 새 탭은 사용자가 Ctrl+클릭으로 연 것일 수도 있어서, 확실한 광고(hard/heur)만 닫음
function adForNewTab(u) { const c = classify(u); return c === 'hard' || c === 'heur';
}

// ---- 막은 횟수와 최근 기록 ----
let count = 0, recent = [];
chrome.storage.local.get(['count', 'recent']).then(r => { count = r.count || 0; recent = r.recent || []; badge(); });
function badge() { chrome.action.setBadgeText({text: count ? String(count > 999 ? '999+' : count) : ''}); chrome.action.setBadgeBackgroundColor({color: '#d33'}); }
function hit(url, how, page) {
  count++; recent.unshift({url: String(url).slice(0, 300), how, page: page ? String(page).slice(0, 200) : '', at: Date.now()});
  recent = recent.slice(0, 20);
  chrome.storage.local.set({count, recent}); badge();
}

// ---- 탭 상태 ----
const newTabs = new Map();      // tabId -> {opener, at}
const lastBlocked = new Map();  // tabId -> url (DNR이 막은 주소)
const autoBack = new Map();     // tabId -> 마지막 자동 뒤로가기 시각
const allowTab = new Map();     // tabId -> 허용 만료 시각 ("그래도 열기")
const allowed = id => (allowTab.get(id) || 0) > Date.now();
const closeTab = (id, url, how) => { chrome.tabs.remove(id).catch(() => {}); hit(url, how); };

chrome.tabs.onCreated.addListener(t => {
  if (t.openerTabId === undefined) return;
  newTabs.set(t.id, {opener: t.openerTabId, at: Date.now()});
  const u = t.pendingUrl || t.url || '';
  if (adForNewTab(u)) closeTab(t.id, u, 'new-tab');
});
chrome.tabs.onRemoved.addListener(id => { newTabs.delete(id); lastBlocked.delete(id); autoBack.delete(id); allowTab.delete(id); });

// 스크립트가 연 새 탭(팝업/팝언더)이 광고로 가면 닫기
chrome.webNavigation.onCreatedNavigationTarget.addListener(d => {
  newTabs.set(d.tabId, {opener: d.sourceTabId, at: Date.now()});
  if (adForNewTab(d.url)) closeTab(d.tabId, d.url, 'popup');
});
chrome.webNavigation.onBeforeNavigate.addListener(d => {
  if (d.frameId !== 0 || allowed(d.tabId)) return;
  const n = newTabs.get(d.tabId);
  if (n && Date.now() - n.at < 15000 && adForNewTab(d.url)) closeTab(d.tabId, d.url, 'popup-redirect');
});
// 페이지가 스스로(클라이언트 리디렉션) 광고/제휴 사이트로 넘어가면 되돌리기
chrome.webNavigation.onCommitted.addListener(d => {
  if (d.frameId !== 0 || allowed(d.tabId)) return;
  const q = d.transitionQualifiers || [];
  if (['typed', 'auto_bookmark', 'generated', 'keyword', 'reload', 'start_page'].includes(d.transitionType)) return;
  if (q.includes('forward_back') || q.includes('from_address_bar')) return;
  if (!q.includes('client_redirect') || !classify(d.url)) return;
  const n = newTabs.get(d.tabId);
  if (n && Date.now() - n.at < 15000 && adForNewTab(d.url)) return closeTab(d.tabId, d.url, 'popup-redirect');
  if (Date.now() - (autoBack.get(d.tabId) || 0) > 20000) { autoBack.set(d.tabId, Date.now()); chrome.tabs.goBack(d.tabId).catch(() => {}); }
  hit(d.url, 'client-redirect');
});

// DNR 규칙이 막은 주소 기록 (압축해제 확장에서만 동작)
if (chrome.declarativeNetRequest.onRuleMatchedDebug) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener(i => {
    if (i.rule.rulesetId === '_session') return; // 허용 규칙
    if (i.request.type === 'main_frame' && i.request.tabId >= 0) lastBlocked.set(i.request.tabId, i.request.url);
    if (i.request.type === 'main_frame' || i.request.type === 'sub_frame') hit(i.request.url, 'dnr-' + i.request.type);
  });
}

chrome.runtime.onMessage.addListener((m, s, r) => {
  if (m === 'reset') { count = 0; recent = []; chrome.storage.local.set({count, recent}); badge(); r(true); return; }
  if (m && m.blocked) { hit(m.blocked, m.how || 'page', m.page); return; }
  const tabId = s.tab && s.tab.id;
  if (m && m.q === 'blocked-page' && tabId !== undefined) {
    // 막힘 페이지: 새 팝업이면 닫고, 아니면 한 번만 자동으로 뒤로가기
    const url = lastBlocked.get(tabId) || '';
    const n = newTabs.get(tabId);
    if (n && Date.now() - n.at < 15000) { r({url, action: 'close'}); chrome.tabs.remove(tabId).catch(() => {}); return; }
    const last = autoBack.get(tabId) || 0;
    if (Date.now() - last > 20000) { autoBack.set(tabId, Date.now()); r({url, action: 'back'}); return; }
    r({url, action: 'stay'}); return;
  }
  if (m && m.q === 'allow-once' && tabId !== undefined && m.url) {
    // "그래도 열기": 이 탭에서 60초 동안만 허용
    const until = Date.now() + 60000; allowTab.set(tabId, until);
    const id = 100000 + (tabId % 100000);
    chrome.declarativeNetRequest.updateSessionRules({removeRuleIds: [id], addRules: [{id, priority: 100, action: {type: 'allow'}, condition: {tabIds: [tabId], resourceTypes: ['main_frame']}}]})
      .then(() => { setTimeout(() => chrome.declarativeNetRequest.updateSessionRules({removeRuleIds: [id]}), 60000); r(true); });
    return true;
  }
});
