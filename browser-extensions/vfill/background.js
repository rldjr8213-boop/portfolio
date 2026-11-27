const SCRIPT_ID = 'vfill-keepbg-main';
const SCRIPT_DEF = {
  id: SCRIPT_ID,
  js: ['keepbg-main.js'],
  matches: ['<all_urls>'],
  allFrames: true,
  matchOriginAsFallback: true,
  runAt: 'document_start',
  world: 'MAIN',
  persistAcrossSessions: true
};

function isRestricted(url) {
  return !url || /^(chrome|brave|edge|about|chrome-extension|devtools|media):/i.test(url);
}

async function isEnabled() {
  try {
    const d = await chrome.storage.local.get('vfillKeepBg');
    return !!(d && d.vfillKeepBg);
  } catch (e) {
    return false;
  }
}

async function syncRegistration(enabled) {
  try {
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
    const has = existing && existing.some(s => s.id === SCRIPT_ID);
    if (enabled && !has) await chrome.scripting.registerContentScripts([SCRIPT_DEF]);
    else if (!enabled && has) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
  } catch (e) {}
}

async function applyToOpenTabs(enabled) {
  let tabs;
  try { tabs = await chrome.tabs.query({}); } catch (e) { return; }
  for (const tab of tabs) {
    if (!tab.id || isRestricted(tab.url || tab.pendingUrl || '')) continue;
    try {
      if (enabled) {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          files: ['keepbg-main.js'],
          world: 'MAIN',
          injectImmediately: true
        });
      } else {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          world: 'MAIN',
          injectImmediately: true,
          func: () => { try { if (window.__vfillKeepBg) window.__vfillKeepBg.set(false); } catch (e) {} }
        });
      }
    } catch (e) {}
  }
}

async function apply(enabled) {
  enabled = !!enabled;
  await syncRegistration(enabled);
  await applyToOpenTabs(enabled);
}

chrome.runtime.onInstalled.addListener(async () => { await apply(await isEnabled()); });
chrome.runtime.onStartup.addListener(async () => { await apply(await isEnabled()); });

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.vfillKeepBg) return;
  apply(!!changes.vfillKeepBg.newValue);
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || (msg.type !== 'vfill-keepbg-sync' && msg.type !== 'vfill-keepbg')) return;
  const on = !!msg.enabled;
  (async () => {
    try { await chrome.storage.local.set({ vfillKeepBg: on }); } catch (e) {}
    await apply(on);
    sendResponse({ ok: true, keepbg: on });
  })();
  return true;
});

isEnabled().then(apply);
