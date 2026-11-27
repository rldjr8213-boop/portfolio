import {
  DEFAULT_SETTINGS,
  engineLabel,
  languageLabel,
  testLocalConnection,
  translateMany,
  translateText,
} from "./lib/translate.mjs";

const CACHE_STORAGE_KEY = "bktTranslationCache";
const CACHE_LIMIT = 400;

let settingsCache = null;
let translationCache = null;
let cacheWriteTimer = 0;

async function getSettings() {
  if (settingsCache) return settingsCache;
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  settingsCache = { ...DEFAULT_SETTINGS, ...stored };
  return settingsCache;
}

async function loadTranslationCache() {
  if (translationCache) return translationCache;
  const stored = await chrome.storage.local.get(CACHE_STORAGE_KEY);
  const value = stored[CACHE_STORAGE_KEY];
  translationCache = value && typeof value === "object" ? value : {};
  return translationCache;
}

function rememberTranslations(entries) {
  if (!translationCache) translationCache = {};
  for (const entry of entries) {
    if (!entry?.key || !entry.text) continue;
    translationCache[entry.key] = { text: entry.text, src: entry.src || "", engine: entry.engine || "" };
  }
  const keys = Object.keys(translationCache);
  if (keys.length > CACHE_LIMIT) {
    for (const key of keys.slice(0, keys.length - CACHE_LIMIT)) delete translationCache[key];
  }
  clearTimeout(cacheWriteTimer);
  cacheWriteTimer = setTimeout(() => {
    chrome.storage.local.set({ [CACHE_STORAGE_KEY]: translationCache }).catch(() => {});
  }, 300);
}

async function lookupTranslations(keys) {
  const stored = await loadTranslationCache();
  const found = {};
  for (const key of keys) {
    const hit = stored[key];
    if (hit?.text) found[key] = hit;
  }
  return found;
}

function cacheOptions(sender) {
  return {
    lookupCache: lookupTranslations,
    storeCache: rememberTranslations,
    onWait(text) {
      const tabId = sender?.tab?.id;
      if (!tabId || !text) return;
      chrome.tabs.sendMessage(tabId, { type: "translate-status", text }).catch(() => {});
    },
  };
}

function presentItem(item) {
  return {
    text: item.text,
    src: item.src,
    label: languageLabel(item.src),
    engine: item.engine || "",
    engineLabel: engineLabel(item.engine),
    skipped: Boolean(item.skipped),
  };
}

async function ensureDefaults() {
  const current = await chrome.storage.local.get(null);
  await chrome.storage.local.set({ ...DEFAULT_SETTINGS, ...current });
}

function createMenu(props) {
  return new Promise((resolve) => {
    chrome.contextMenus.create(props, () => {
      const error = chrome.runtime.lastError;
      if (!error) createdMenus.push(props.title);
      resolve();
    });
  });
}

const createdMenus = [];

async function setupMenus() {
  createdMenus.length = 0;
  await chrome.contextMenus.removeAll();
  await createMenu({
    id: "translate-selection",
    title: "한국어로 번역",
    contexts: ["selection"],
  });
  await createMenu({
    id: "translate-page",
    title: "이 페이지를 한국어로 번역",
    contexts: ["page", "frame"],
  });
  await createMenu({
    id: "restore-page",
    title: "페이지를 원문으로 되돌리기",
    contexts: ["page", "frame"],
  });
  await createMenu({
    id: "translate-image",
    title: "이미지 번역",
    contexts: ["image"],
  });
}

function isScriptable(url = "") {
  return /^https?:\/\//i.test(url);
}

function tellTab(tabId, text) {
  if (!tabId || !text) return;
  chrome.tabs.sendMessage(tabId, { type: "translate-status", text }).catch(() => {});
}

let offscreenCreating = null;

async function ensureOffscreen() {
  if (offscreenCreating) return offscreenCreating;
  const hasDocument = chrome.runtime.getContexts
    ? (await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })).length > 0
    : false;
  if (hasDocument) return;
  offscreenCreating = chrome.offscreen.createDocument({
    url: "offscreen/ocr.html",
    reasons: ["WORKERS"],
    justification: "이미지 속 글자를 인식하는 OCR 워커를 실행합니다.",
  }).catch((error) => {
    if (!String(error?.message || error).includes("single offscreen")) throw error;
  }).finally(() => {
    offscreenCreating = null;
  });
  await offscreenCreating;
}

async function fetchImageBytes(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("이미지를 불러오지 못했습니다.");
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > 12_000_000) throw new Error("이미지가 너무 커서 번역하지 못했습니다.");
  return new Uint8Array(buffer);
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

async function ocrWithTesseract(bytes) {
  await ensureOffscreen();
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const result = await chrome.runtime.sendMessage({ type: "offscreen-ocr", bytes });
      if (result) {
        if (!result.ok) throw new Error(result.error || "이미지에서 글자를 읽지 못했습니다.");
        return result;
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
  }
  throw lastError || new Error("글자 인식 준비를 마치지 못했습니다. 잠시 후 다시 시도해 주세요.");
}

async function ocrWithOllama(bytes, settings) {
  const base = String(settings.localBaseUrl || "http://127.0.0.1:11434").trim().replace(/\/$/, "");
  const root = base.replace(/\/api\/chat$/, "").replace(/\/v1$/, "");
  const model = String(settings.ocrModel || "qwen2.5vl").trim() || "qwen2.5vl";
  const prompt = "이 이미지에 보이는 글자를 줄 단위로 읽으세요. 설명 없이 JSON 배열만 출력하세요. 각 항목은 {\"text\":\"원문\",\"x\":0.1,\"y\":0.2,\"w\":0.4,\"h\":0.08} 형식이고 x,y,w,h는 이미지 크기에 대한 0부터 1까지 비율입니다.";
  let response;
  try {
    response = await fetch(`${root}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [{ role: "user", content: prompt, images: [bytesToBase64(bytes)] }],
      }),
      signal: AbortSignal.timeout(90000),
    });
  } catch {
    throw new Error("비전 모델 서버에 연결하지 못했습니다. Ollama가 실행 중인지 확인해 주세요.");
  }
  if (response.status === 404) {
    throw new Error(`비전 모델 '${model}'이 없습니다. ollama pull ${model} 을 실행하거나 OCR 엔진을 Tesseract로 바꿔 주세요.`);
  }
  if (!response.ok) throw new Error("비전 모델이 이미지를 읽지 못했습니다.");
  const data = await response.json();
  const content = String(data?.message?.content || "").trim();
  const bitmap = await createImageBitmap(new Blob([bytes]));
  const width = bitmap.width;
  const height = bitmap.height;
  bitmap.close?.();
  const match = content.match(/\[[\s\S]*\]/);
  let blocks = [];
  if (match) {
    try {
      const rows = JSON.parse(match[0]);
      blocks = rows.map((row) => ({
        text: String(row.text || "").trim(),
        confidence: 80,
        bbox: {
          x0: Number(row.x || 0) * width,
          y0: Number(row.y || 0) * height,
          x1: (Number(row.x || 0) + Number(row.w || 0.8)) * width,
          y1: (Number(row.y || 0) + Number(row.h || 0.1)) * height,
        },
      })).filter((row) => row.text);
    } catch {
      blocks = [];
    }
  }
  if (!blocks.length && content) {
    blocks = [{
      text: content.replace(/```json|```/g, "").trim(),
      confidence: 70,
      bbox: { x0: width * 0.04, y0: height * 0.62, x1: width * 0.96, y1: height * 0.96 },
    }];
  }
  return { ok: true, width, height, lines: blocks };
}

async function recognizeImage(bytes, settings) {
  if (settings.ocrEngine === "ollama") return ocrWithOllama(bytes, settings);
  return ocrWithTesseract(bytes);
}

async function ocrImageUrl(url, sender) {
  tellTab(sender?.tab?.id, "이미지에서 글자를 읽는 중…");
  const settings = await getSettings();
  const bytes = await fetchImageBytes(url);
  const recognized = await recognizeImage(bytes, settings);
  return {
    ok: true,
    width: recognized.width,
    height: recognized.height,
    lines: recognized.lines || [],
    engine: settings.ocrEngine === "ollama" ? "ollama" : "tesseract",
  };
}

async function ensureContent(tabId) {
  let probe = [];
  try {
    probe = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => Boolean(globalThis.__BKT),
    });
  } catch {
    return false;
  }
  const missing = probe.filter((frame) => !frame.result);
  for (const frame of missing) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId, frameIds: [frame.frameId] },
        files: ["content.js"],
      });
      await chrome.scripting.insertCSS({
        target: { tabId, frameIds: [frame.frameId] },
        files: ["content.css"],
      });
    } catch {
      // Some frames (about:blank sandboxes) cannot be injected. Skip them.
    }
  }
  return true;
}

async function runInFrames(tabId, payload) {
  const injected = await ensureContent(tabId);
  if (!injected) {
    return { ok: false, error: "이 페이지에서는 번역할 수 없습니다. 일반 웹페이지에서 사용해 주세요." };
  }
  let results;
  try {
    results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: (message) => {
        const api = globalThis.__BKT;
        if (!api) return { ok: false, error: "콘텐츠 스크립트가 없습니다. 페이지를 새로고침해 주세요." };
        return api.handle(message);
      },
      args: [payload],
    });
  } catch {
    return { ok: false, error: "이 페이지에서는 번역할 수 없습니다. 일반 웹페이지에서 사용해 주세요." };
  }
  const frames = results.map((entry) => entry?.result).filter(Boolean);
  return summarizeFrames(frames);
}

function summarizeFrames(frames) {
  if (!frames.length) {
    return { ok: false, error: "페이지에 연결하지 못했습니다. 새로고침 후 다시 시도해 주세요." };
  }
  const count = frames.reduce((sum, frame) => sum + (Number(frame.count) || 0), 0);
  const failed = frames.reduce((sum, frame) => sum + (Number(frame.failed) || 0), 0);
  const hardErrors = frames.filter((frame) => frame.ok === false && frame.error);
  if (!count && hardErrors.length && frames.every((frame) => frame.ok === false || frame.action === "skipped-frame")) {
    return { ok: false, error: hardErrors[0].error };
  }
  const action = frames.find((frame) => frame.action && frame.action !== "skipped-frame")?.action || frames[0].action;
  let message = "작업을 마쳤습니다.";
  if (action === "translated") message = count ? `${count}곳을 한국어로 바꿨습니다.` : "번역할 외국어 문장을 찾지 못했습니다.";
  if (action === "already") message = "이미 번역된 페이지입니다. 원문으로 되돌린 뒤 다시 번역할 수 있습니다.";
  if (action === "restored") message = "페이지를 원문으로 되돌렸습니다.";
  if (action === "partial") message = failed
    ? `${count}곳을 번역했고, ${failed}곳은 실패했습니다.`
    : `${count}곳을 한국어로 바꿨습니다.`;
  if (action === "empty") message = "번역할 외국어 문장을 찾지 못했습니다.";
  return {
    ok: hardErrors.length === 0 || count > 0,
    action,
    count,
    failed,
    message,
    error: hardErrors[0]?.error,
  };
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function handleMessage(message, sender) {
  switch (message?.type) {
    case "ping":
      return { ok: true, name: "바로번역" };
    case "translate": {
      const text = String(message.text || "");
      if (!text.trim()) return { ok: false, error: "번역할 텍스트가 없습니다." };
      if (text.length > 12000) {
        return translateWithNote(text.slice(0, 12000), "텍스트가 길어 앞부분만 번역했습니다.", sender);
      }
      return translateWithNote(text, "", sender);
    }
    case "translate-batch": {
      const texts = Array.isArray(message.texts) ? message.texts.map((item) => String(item ?? "")) : [];
      const settings = await getSettings();
      try {
        const items = await translateMany(texts, settings, cacheOptions(sender));
        return {
          ok: true,
          items: items.map(presentItem),
        };
      } catch (error) {
        return { ok: false, error: error?.message || "번역에 실패했습니다." };
      }
    }
    case "get-settings": {
      const settings = await getSettings();
      return { ok: true, settings };
    }
    case "test-local": {
      const settings = await getSettings();
      return testLocalConnection({ ...settings, ...message.settings, localEnabled: true });
    }
    case "ocr-image": {
      if (!message.url) return { ok: false, error: "이미지 주소를 찾지 못했습니다." };
      try {
        return await ocrImageUrl(String(message.url), sender);
      } catch (error) {
        return { ok: false, error: error?.message || "이미지에서 글자를 읽지 못했습니다." };
      }
    }
    case "page-action": {
      const tab = await activeTab();
      if (!tab?.id) return { ok: false, error: "현재 탭을 찾을 수 없습니다." };
      if (!isScriptable(tab.url || "")) {
        return { ok: false, error: "이 페이지에서는 번역할 수 없습니다. 일반 웹페이지에서 사용해 주세요." };
      }
      const action = message.action === "restore"
        ? "restore-page"
        : message.action === "toggle"
          ? "toggle-page"
          : message.action === "translate-images"
            ? "translate-all-images"
            : "translate-page";
      return runInFrames(tab.id, { type: action });
    }
    case "badge": {
      const tabId = message.tabId;
      if (!tabId) return { ok: false };
      await chrome.action.setBadgeText({ tabId, text: message.on ? "한" : "" });
      if (message.on) await chrome.action.setBadgeBackgroundColor({ tabId, color: "#1E3A5F" });
      return { ok: true };
    }
    default:
      return { ok: false, error: "알 수 없는 요청입니다." };
  }
}

async function translateWithNote(text, note, sender) {
  try {
    const settings = await getSettings();
    const result = await translateText(text, settings, cacheOptions(sender));
    return {
      ok: true,
      text: result.text,
      src: result.src,
      label: languageLabel(result.src),
      engine: result.engine || "",
      engineLabel: engineLabel(result.engine),
      skipped: Boolean(result.skipped),
      note,
    };
  } catch (error) {
    return { ok: false, error: error?.message || "번역에 실패했습니다." };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const payload = message?.type === "badge" && sender?.tab?.id
    ? { ...message, tabId: sender.tab.id }
    : message;
  handleMessage(payload, sender)
    .then(sendResponse)
    .catch((error) => sendResponse({ ok: false, error: error?.message || "번역에 실패했습니다." }));
  return true;
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === "translate-selection") {
    const target = info.frameId == null
      ? { tabId: tab.id, allFrames: true }
      : { tabId: tab.id, frameIds: [info.frameId] };
    ensureContent(tab.id)
      .then(() => chrome.scripting.executeScript({
        target,
        func: (text) => globalThis.__BKT?.handle({ type: "translate-selection", text }),
        args: [info.selectionText || ""],
      }))
      .catch(() => {});
    return;
  }
  if (info.menuItemId === "translate-image") {
    const target = info.frameId == null
      ? { tabId: tab.id, allFrames: true }
      : { tabId: tab.id, frameIds: [info.frameId] };
    ensureContent(tab.id)
      .then(() => chrome.scripting.executeScript({
        target,
        func: (url) => globalThis.__BKT?.handle({ type: "translate-image", url }),
        args: [info.srcUrl || ""],
      }))
      .catch(() => {});
    return;
  }
  if (info.menuItemId === "translate-page") {
    runInFrames(tab.id, { type: "translate-page" }).catch(() => {});
  } else if (info.menuItemId === "restore-page") {
    runInFrames(tab.id, { type: "restore-page" }).catch(() => {});
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  const tab = await activeTab();
  if (!tab?.id || !isScriptable(tab.url || "")) return;
  if (command === "translate-selection") {
    await ensureContent(tab.id);
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: () => globalThis.__BKT?.handle({ type: "translate-selection", text: "" }),
    }).catch(() => {});
  } else if (command === "translate-page") {
    await runInFrames(tab.id, { type: "toggle-page" });
  } else if (command === "translate-images") {
    await runInFrames(tab.id, { type: "translate-all-images" });
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  const keys = Object.keys(changes);
  if (keys.length === 1 && keys[0] === CACHE_STORAGE_KEY) return;
  settingsCache = null;
});

chrome.runtime.onInstalled.addListener(() => {
  ensureDefaults().catch(() => {});
  setupMenus().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  setupMenus().catch(() => {});
});

setupMenus().catch(() => {});
ensureDefaults().catch(() => {});

globalThis.__BKT_DEBUG = {
  menus() {
    return createdMenus.slice();
  },
};
