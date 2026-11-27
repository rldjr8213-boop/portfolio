/**
 * Translation core for 바로번역.
 * Auto mode rotates keyless Google and Edge, and any optional engines whose keys are set.
 * A throttled engine cools down instead of failing the whole page.
 */

export const DEFAULT_SETTINGS = {
  floatingButton: true,
  showOriginal: false,
  engineMode: "auto",
  engine: "google",
  deeplKey: "",
  deeplEndpoint: "auto",
  papagoClientId: "",
  papagoClientSecret: "",
  azureKey: "",
  azureRegion: "",
  localEnabled: false,
  localBaseUrl: "http://localhost:11434",
  localModel: "qwen2.5:3b",
  localApiKey: "",
  ocrEngine: "tesseract",
  ocrModel: "qwen2.5vl",
};

export const ENGINE_LABELS = {
  google: "Google 번역",
  edge: "Edge 번역",
  deepl: "DeepL",
  papago: "파파고",
  azure: "Azure 번역",
  local: "로컬 모델",
};

export const LANG_LABELS = {
  ja: "일본어",
  "zh-CN": "중국어(간체)",
  "zh-TW": "중국어(번체)",
  zh: "중국어",
  en: "영어",
  ru: "러시아어",
  ko: "한국어",
  auto: "자동 감지",
  de: "독일어",
  fr: "프랑스어",
  es: "스페인어",
  pt: "포르투갈어",
  it: "이탈리아어",
  vi: "베트남어",
  th: "태국어",
  id: "인도네시아어",
  ar: "아랍어",
  hi: "힌디어",
  nl: "네덜란드어",
  pl: "폴란드어",
  tr: "튀르키예어",
  uk: "우크라이나어",
};

const TRADITIONAL = new Set(Array.from(
  "們這個來時會對說還從開關問東車門學書長電話語請謝見現發經過愛氣點體麼樣應當給讓進種無並為與網頁頭題實業產濟價錢買賣歡聽讀寫認識議論機術醫藥療護環區縣萬億歲號報紙視頻覺觀眾團隊運動場館圖歷藝畫雞魚馬鳥龍風腦絡軟漢習節際難雖僅廣鬆條後裡於著麵乾"
));
const SIMPLIFIED = new Set(Array.from(
  "们这个来时会对说还从开关问东车门学书长电话语请谢见现发经过爱气点体么样应当给让进种无并为与网页头题实业产济价钱买卖欢听读写认识议论机术医药疗护环区县万亿岁号报纸视频觉观众团队运动场馆图历艺画鸡鱼马鸟龙风脑络软汉习节际难虽仅广松条"
));
for (const ch of [...TRADITIONAL]) {
  if (SIMPLIFIED.has(ch)) {
    TRADITIONAL.delete(ch);
    SIMPLIFIED.delete(ch);
  }
}

const JP_MARK = /[駅桜辻込峠雫ヶ〒]/;
const CHUNK_LIMIT = 1800;
const GROUP_CHAR_BUDGET = 3200;
const GROUP_MAX_ITEMS = 40;
const MEMORY_LIMIT = 800;
const LANGUAGE_PARALLEL = 2;

const memoryCache = new Map();
const cooldowns = new Map();
const readyAt = new Map();
const tails = new Map();
let engineCursor = 0;
let googleCursor = 0;
const edgeAuth = { token: "", exp: 0, unsupportedUntil: 0 };

const ENGINE_GAP_MS = { google: 350, edge: 250, deepl: 250, azure: 250, papago: 400, local: 40 };

const GOOGLE_ENDPOINTS = [
  { origin: "https://translate.googleapis.com/translate_a/single", client: "gtx" },
  { origin: "https://translate.googleapis.com/translate_a/single", client: "at" },
  { origin: "https://translate.google.com/translate_a/single", client: "gtx" },
  { origin: "https://translate.google.com/translate_a/single", client: "at" },
];

export function engineLabel(id) {
  return ENGINE_LABELS[id] || "";
}

export function clearMemoryCache() {
  memoryCache.clear();
}

export function resetEngineState() {
  cooldowns.clear();
  readyAt.clear();
  tails.clear();
  engineCursor = 0;
  googleCursor = 0;
}

function cacheKey(sl, core) {
  return `${sl}\u0000${core}`;
}

function readMemory(key) {
  const hit = memoryCache.get(key);
  if (!hit) return null;
  memoryCache.delete(key);
  memoryCache.set(key, hit);
  return hit;
}

function writeMemory(key, value) {
  if (memoryCache.has(key)) memoryCache.delete(key);
  memoryCache.set(key, value);
  while (memoryCache.size > MEMORY_LIMIT) {
    const oldest = memoryCache.keys().next().value;
    memoryCache.delete(oldest);
  }
}

function isCooling(id) {
  return (cooldowns.get(id) || 0) > Date.now();
}

function cool(id, ms) {
  const until = Date.now() + Math.max(0, ms);
  if (until > (cooldowns.get(id) || 0)) cooldowns.set(id, until);
}

function schedule(engine, fn) {
  const previous = tails.get(engine) || Promise.resolve();
  const run = previous.catch(() => {}).then(async () => {
    const wait = Math.max(0, (readyAt.get(engine) || 0) - Date.now(), (cooldowns.get(engine) || 0) - Date.now());
    if (wait) await sleep(wait);
    try {
      return await fn();
    } finally {
      readyAt.set(engine, Date.now() + (ENGINE_GAP_MS[engine] ?? 250));
    }
  });
  tails.set(engine, run);
  return run;
}

export class TranslateError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = "TranslateError";
    this.status = options.status;
  }
}

export function languageLabel(code) {
  if (!code) return LANG_LABELS.auto;
  const normalized = normalizeLang(code);
  return LANG_LABELS[normalized] || LANG_LABELS[code] || `기타 (${normalized})`;
}

export function normalizeLang(code) {
  if (!code) return "auto";
  const value = String(code).trim().toLowerCase().replace(/_/g, "-");
  if (!value || value === "auto" || value === "und") return "auto";
  if (value === "zh-cn" || value === "zh-hans" || value === "zh-sg" || value === "zh") return "zh-CN";
  if (value === "zh-tw" || value === "zh-hk" || value === "zh-hant" || value === "zh-mo") return "zh-TW";
  if (value.startsWith("zh")) return "zh-CN";
  if (value === "ja" || value === "jp" || value === "japanese") return "ja";
  if (value === "en" || value === "eng" || value === "english") return "en";
  if (value === "ru" || value === "rus") return "ru";
  if (value === "ko" || value === "kr" || value === "korean") return "ko";
  const base = value.split("-")[0];
  return LANG_LABELS[base] ? base : value;
}

export function splitEdges(text) {
  const value = String(text ?? "");
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(value);
  return {
    lead: match?.[1] || "",
    core: match?.[2] || "",
    trail: match?.[3] || "",
  };
}

function countChars(text, set) {
  let count = 0;
  for (const ch of text) if (set.has(ch)) count += 1;
  return count;
}

export function detectLanguage(text) {
  const core = String(text ?? "").trim();
  if (!core) return { code: "auto", label: LANG_LABELS.auto };

  const hangul = (core.match(/[가-힣]/g) || []).length;
  const kana = (core.match(/[\u3040-\u30ff]/g) || []).length;
  const han = (core.match(/[\u3400-\u9fff]/g) || []).length;
  const cyr = (core.match(/\p{Script=Cyrillic}/gu) || []).length;
  const lat = (core.match(/\p{Script=Latin}/gu) || []).length;
  const trad = countChars(core, TRADITIONAL);
  const simp = countChars(core, SIMPLIFIED);
  const jpMark = JP_MARK.test(core);

  const hanScript = han + kana;
  if ((kana > 0 || jpMark) && hanScript >= lat && hanScript >= cyr && hangul <= hanScript) {
    return { code: "ja", label: LANG_LABELS.ja };
  }

  if (han > 0 && kana === 0 && han >= lat && han >= cyr && han >= hangul) {
    if (trad > simp) return { code: "zh-TW", label: LANG_LABELS["zh-TW"] };
    return { code: "zh-CN", label: LANG_LABELS["zh-CN"] };
  }

  if (cyr > 0 && cyr >= lat && cyr >= hangul && cyr >= han) {
    return { code: "ru", label: LANG_LABELS.ru };
  }

  const signals = [
    hangul > 0,
    kana > 0 || jpMark,
    han > 0,
    cyr > 0,
    lat > 0,
  ].filter(Boolean).length;

  if (signals > 1) return { code: "auto", label: LANG_LABELS.auto };
  if (lat > 0) return { code: "en", label: LANG_LABELS.en };
  if (hangul > 0) return { code: "ko", label: LANG_LABELS.ko };
  return { code: "auto", label: LANG_LABELS.auto };
}

function isSkippableToken(core) {
  if (!/\p{L}/u.test(core)) return true;
  if (/^(https?:\/\/|www\.)\S+$/i.test(core)) return true;
  if (/^[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}$/.test(core)) return true;
  if (/^[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?:\/\S*)?$/.test(core) && !core.includes(" ")) return true;
  return false;
}

export function shouldTranslate(text) {
  const core = splitEdges(text).core;
  if (!core) return false;
  if (isSkippableToken(core)) return false;
  const { code } = detectLanguage(core);
  if (code === "ko") return false;
  if (code === "en" && /^[A-Za-z]$/.test(core)) return false;
  return true;
}

export function segmentLong(text, limit = CHUNK_LIMIT) {
  const core = String(text ?? "");
  if (core.length <= limit) return [core];
  const chunks = [];
  let start = 0;
  while (start < core.length) {
    let end = Math.min(core.length, start + limit);
    if (end < core.length) {
      const slice = core.slice(start, end);
      const breaks = ["\n", "。", "！", "？", ".", "!", "?", "…", "；", ";"];
      let breakAt = -1;
      for (const mark of breaks) {
        breakAt = Math.max(breakAt, slice.lastIndexOf(mark));
      }
      if (breakAt >= Math.floor(limit * 0.4)) end = start + breakAt + 1;
    }
    const piece = core.slice(start, end);
    if (!piece) break;
    chunks.push(piece);
    start = end;
  }
  return chunks;
}

function shieldMarkers(text) {
  return String(text).replaceAll("⟦", "⟨").replaceAll("⟧", "⟩");
}

export function joinIndexed(parts) {
  return parts.map((part, index) => `⟦${index}⟧${part}`).join("\n");
}

export function splitIndexed(translated, count) {
  const source = String(translated ?? "");
  if (count === 1 && !source.includes("⟦")) return [source];
  const matches = [...source.matchAll(/⟦(\d+)⟧/g)];
  if (matches.length !== count) return null;
  const parts = new Array(count);
  for (let i = 0; i < matches.length; i += 1) {
    const id = Number(matches[i][1]);
    if (!Number.isInteger(id) || id < 0 || id >= count || parts[id] != null) return null;
    const start = matches[i].index + matches[i][0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : source.length;
    let value = source.slice(start, end);
    if (value.startsWith("\n")) value = value.slice(1);
    else if (value.startsWith(" ")) value = value.slice(1);
    if (value.endsWith("\n")) value = value.slice(0, -1);
    parts[id] = value;
  }
  if (parts.some((part) => part == null)) return null;
  return parts;
}

function packGroups(parts) {
  const groups = [];
  let current = [];
  let size = 0;
  for (const part of parts) {
    const extra = part.length + 6;
    const overflow = current.length >= GROUP_MAX_ITEMS || size + extra > GROUP_CHAR_BUDGET;
    if (current.length && overflow) {
      groups.push(current);
      current = [];
      size = 0;
    }
    current.push(part);
    size += extra;
  }
  if (current.length) groups.push(current);
  return groups;
}

async function mapPool(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await fn(items[index], index);
    }
  }
  const workers = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return results;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readBody(response) {
  const raw = await response.text();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function headerValue(response, name) {
  const headers = response?.headers;
  if (!headers) return "";
  if (typeof headers.get === "function") return headers.get(name) || headers.get(name.toLowerCase()) || "";
  return headers[name] || headers[name.toLowerCase()] || "";
}

function retryAfterMs(response) {
  const raw = String(headerValue(response, "retry-after")).trim();
  if (!raw) return 0;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.min(30000, Math.max(0, seconds * 1000));
  const when = Date.parse(raw);
  if (!Number.isNaN(when)) return Math.min(30000, Math.max(0, when - Date.now()));
  return 0;
}

function withJitter(ms) {
  const base = Math.max(250, ms || 0);
  return Math.min(30000, base + Math.floor(Math.random() * Math.min(500, base * 0.3 + 80)));
}

function throttleError(message, status = 429, retryAfter = 0) {
  const error = new TranslateError(message, { status });
  error.throttle = true;
  error.retryAfter = retryAfter || (status === 429 ? 8000 : 2000);
  return error;
}

function isThrottle(error) {
  return Boolean(error?.throttle) || error?.status === 429 || (error?.status >= 500);
}

function looksBlocked(body, status) {
  if (typeof body !== "string") return false;
  return status === 429 || /<html|sorry|unusual traffic|captcha|automated queries/i.test(body);
}

async function requestJson(url, options, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(url, {
      ...options,
      signal: options.signal || AbortSignal.timeout(options.timeoutMs || 20000),
    });
  } catch (error) {
    const aborted = error?.name === "TimeoutError" || error?.name === "AbortError";
    const wrapped = new TranslateError(aborted
      ? "번역 요청 시간이 초과되었습니다. 잠시 후 다시 이어갑니다."
      : "네트워크 오류가 발생했습니다. 다른 엔진으로 이어갑니다.");
    wrapped.throttle = true;
    wrapped.retryAfter = aborted ? 2500 : 1500;
    throw wrapped;
  }
  const retryAfter = retryAfterMs(response);
  if (response.status === 429 || response.status >= 500) {
    await response.text?.().catch(() => "");
    throw throttleError(
      response.status === 429
        ? "번역 서버가 잠시 바쁩니다. 다른 엔진으로 이어갑니다."
        : "번역 서버가 일시적으로 응답하지 않습니다. 다른 엔진으로 이어갑니다.",
      response.status,
      retryAfter
    );
  }
  const body = await readBody(response);
  if (!response.ok) {
    if (looksBlocked(body, response.status) || response.status === 403) {
      const blocked = throttleError("번역 서버가 자동 요청을 잠시 막고 있습니다. 다른 엔진으로 이어갑니다.", response.status || 429, retryAfter || 15000);
      blocked.forbidden = response.status === 403;
      throw blocked;
    }
    const detail = body && typeof body === "object"
      ? body.message || body.errorMessage || body.error?.message
      : "";
    throw new TranslateError(detail
      ? `번역 요청이 거절되었습니다. ${String(detail).slice(0, 160)}`
      : "번역 요청이 거절되었습니다. 설정을 확인해 주세요.", { status: response.status });
  }
  if (looksBlocked(body, response.status)) {
    throw throttleError("번역 서버가 자동 요청을 잠시 막고 있습니다. 다른 엔진으로 이어갑니다.", 429, 15000);
  }
  if (body == null || typeof body === "string") {
    throw new TranslateError("번역 서버의 응답을 해석하지 못했습니다.");
  }
  return body;
}

export function parseGoogle(data) {
  if (data && Array.isArray(data.sentences)) {
    const text = data.sentences
      .filter((sentence) => typeof sentence?.trans === "string")
      .map((sentence) => sentence.trans)
      .join("");
    return { text, src: normalizeLang(data.src) };
  }
  if (Array.isArray(data)) {
    const rows = Array.isArray(data[0]) ? data[0] : [];
    const text = rows.map((row) => (Array.isArray(row) ? row[0] || "" : "")).join("");
    const src = typeof data[2] === "string" ? normalizeLang(data[2]) : "auto";
    return { text, src };
  }
  return { text: "", src: "auto" };
}

function msLang(sl) {
  if (sl === "zh-CN") return "zh-Hans";
  if (sl === "zh-TW") return "zh-Hant";
  if (sl === "en" || sl === "ja" || sl === "ru" || sl === "ko") return sl;
  return "";
}

function parseMicrosoft(data, count) {
  if (!Array.isArray(data) || data.length !== count) return null;
  return data.map((row) => {
    const text = row?.translations?.[0]?.text;
    if (!text) throw new TranslateError("번역 결과가 비어 있습니다.");
    return text;
  });
}

function jwtExp(token) {
  try {
    const part = String(token).split(".")[1];
    if (!part) return 0;
    const padded = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
    const json = JSON.parse(atob(padded));
    return json.exp ? json.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

async function googleRequest(text, sl, fetchImpl) {
  let lastError = null;
  for (let step = 0; step < GOOGLE_ENDPOINTS.length; step += 1) {
    const index = (googleCursor + step) % GOOGLE_ENDPOINTS.length;
    const endpoint = GOOGLE_ENDPOINTS[index];
    const endpointId = `google-endpoint:${index}`;
    if (isCooling(endpointId)) continue;
    const params = new URLSearchParams();
    params.set("client", endpoint.client);
    params.set("sl", sl || "auto");
    params.set("tl", "ko");
    params.append("dt", "t");
    params.set("dj", "1");
    params.set("q", text);
    try {
      const data = await requestJson(endpoint.origin, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: params.toString(),
      }, fetchImpl);
      const parsed = parseGoogle(data);
      if (!parsed.text) throw new TranslateError("번역 결과가 비어 있습니다.");
      googleCursor = index;
      return parsed;
    } catch (error) {
      lastError = error;
      if (!isThrottle(error)) throw error;
      cool(endpointId, withJitter(error.retryAfter || 20000));
    }
  }
  throw lastError || throttleError("Google 번역이 잠시 바쁩니다. 다른 엔진으로 이어갑니다.");
}

async function runGoogle(parts, sl, fetchImpl) {
  const payload = parts.length === 1 ? parts[0] : joinIndexed(parts);
  const parsed = await googleRequest(payload, sl, fetchImpl);
  if (parts.length === 1) return [parsed.text];
  const split = splitIndexed(parsed.text, parts.length);
  if (!split || split.some((part) => !String(part).trim())) {
    throw new TranslateError("Google 번역 결과를 나누지 못했습니다. 다른 엔진으로 이어갑니다.");
  }
  return split;
}

async function fetchEdgeToken(fetchImpl) {
  if (edgeAuth.token && edgeAuth.exp - 60000 > Date.now()) return edgeAuth.token;
  if (edgeAuth.unsupportedUntil > Date.now()) return "";
  try {
    const response = await fetchImpl("https://edge.microsoft.com/translate/auth", {
      headers: { Accept: "*/*" },
      signal: AbortSignal.timeout(8000),
    });
    const token = String(await response.text()).trim();
    if (!response.ok || token.split(".").length < 3) {
      edgeAuth.unsupportedUntil = Date.now() + 30 * 60 * 1000;
      edgeAuth.token = "";
      return "";
    }
    edgeAuth.token = token;
    edgeAuth.exp = jwtExp(token) || (Date.now() + 8 * 60 * 1000);
    edgeAuth.unsupportedUntil = 0;
    return token;
  } catch {
    edgeAuth.unsupportedUntil = Date.now() + 10 * 60 * 1000;
    return "";
  }
}

async function runEdge(parts, sl, fetchImpl) {
  const from = msLang(sl);
  const token = await fetchEdgeToken(fetchImpl);
  if (token) {
    const url = `https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=ko${from ? `&from=${encodeURIComponent(from)}` : ""}`;
    const data = await requestJson(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(parts.map((text) => ({ Text: text }))),
    }, fetchImpl);
    const parsed = parseMicrosoft(data, parts.length);
    if (!parsed) throw new TranslateError("Edge 번역 결과 수가 맞지 않습니다.");
    return parsed;
  }
  const url = `https://edge.microsoft.com/translate/translatetext?to=ko&isEnterpriseClient=false${from ? `&from=${encodeURIComponent(from)}` : ""}`;
  const data = await requestJson(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(parts),
  }, fetchImpl);
  const parsed = parseMicrosoft(data, parts.length);
  if (!parsed) throw new TranslateError("Edge 번역 결과 수가 맞지 않습니다.");
  return parsed;
}

function deeplLang(sl) {
  switch (sl) {
    case "en": return "EN";
    case "ja": return "JA";
    case "ru": return "RU";
    case "zh-CN": return "ZH";
    case "zh-TW": return "ZH";
    default: return "";
  }
}

function deeplUrl(settings) {
  const key = String(settings.deeplKey || "").trim();
  const mode = settings.deeplEndpoint || "auto";
  if (mode === "pro") return "https://api.deepl.com/v2/translate";
  if (mode === "free") return "https://api-free.deepl.com/v2/translate";
  return key.endsWith(":fx")
    ? "https://api-free.deepl.com/v2/translate"
    : "https://api.deepl.com/v2/translate";
}

async function runDeepl(parts, sl, settings, fetchImpl) {
  const key = String(settings.deeplKey || "").trim();
  if (!key) throw new TranslateError("DeepL API 키가 없습니다. 설정에서 키를 입력하거나 자동 모드를 사용해 주세요.");
  const body = new URLSearchParams();
  for (const text of parts) body.append("text", text);
  body.set("target_lang", "KO");
  const source = deeplLang(sl);
  if (source) body.set("source_lang", source);
  const data = await requestJson(deeplUrl(settings), {
    method: "POST",
    headers: {
      Authorization: `DeepL-Auth-Key ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
  }, fetchImpl);
  const rows = data.translations;
  if (!Array.isArray(rows) || rows.length !== parts.length) {
    throw new TranslateError("DeepL 응답 형식이 예상과 다릅니다.");
  }
  return rows.map((row) => {
    if (!row?.text) throw new TranslateError("번역 결과가 비어 있습니다.");
    return row.text;
  });
}

function papagoSource(sl) {
  if (sl === "zh-CN" || sl === "zh-TW" || sl === "ja" || sl === "en" || sl === "ru" || sl === "ko") return sl;
  return "";
}

async function runPapago(parts, sl, settings, fetchImpl) {
  const id = String(settings.papagoClientId || "").trim();
  const secret = String(settings.papagoClientSecret || "").trim();
  if (!id || !secret) {
    throw new TranslateError("파파고 Client ID와 Client Secret이 없습니다. 설정에서 입력하거나 자동 모드를 사용해 주세요.");
  }
  let source = papagoSource(sl);
  if (!source) {
    const detected = await requestJson("https://openapi.naver.com/v1/papago/detectLangs", {
      method: "POST",
      headers: {
        "X-Naver-Client-Id": id,
        "X-Naver-Client-Secret": secret,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ query: parts[0].slice(0, 400) }).toString(),
    }, fetchImpl);
    source = papagoSource(normalizeLang(detected.langCode));
  }
  if (!source) throw new TranslateError("파파고가 원문 언어를 감지하지 못했습니다.");
  if (source === "ko") return parts.slice();
  const payload = parts.length === 1 ? parts[0] : joinIndexed(parts);
  const data = await requestJson("https://openapi.naver.com/v1/papago/n2mt", {
    method: "POST",
    headers: {
      "X-Naver-Client-Id": id,
      "X-Naver-Client-Secret": secret,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ source, target: "ko", text: payload }).toString(),
  }, fetchImpl);
  const translated = data?.message?.result?.translatedText;
  if (!translated) throw new TranslateError("파파고 번역 결과가 비어 있습니다.");
  if (parts.length === 1) return [translated];
  const split = splitIndexed(translated, parts.length);
  if (!split) throw new TranslateError("파파고 번역 결과를 나누지 못했습니다. 다른 엔진으로 이어갑니다.");
  return split;
}

async function runAzure(parts, sl, settings, fetchImpl) {
  const key = String(settings.azureKey || "").trim();
  const region = String(settings.azureRegion || "").trim();
  if (!key) throw new TranslateError("Azure 번역 키가 없습니다. 설정에서 키를 입력하거나 자동 모드를 사용해 주세요.");
  const from = msLang(sl);
  const url = `https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=ko${from ? `&from=${encodeURIComponent(from)}` : ""}`;
  const headers = {
    "Ocp-Apim-Subscription-Key": key,
    "Content-Type": "application/json",
  };
  if (region) headers["Ocp-Apim-Subscription-Region"] = region;
  const data = await requestJson(url, {
    method: "POST",
    headers,
    body: JSON.stringify(parts.map((text) => ({ Text: text }))),
  }, fetchImpl);
  const parsed = parseMicrosoft(data, parts.length);
  if (!parsed) throw new TranslateError("Azure 번역 결과 수가 맞지 않습니다.");
  return parsed;
}

function localEndpoints(settings) {
  const raw = String(settings.localBaseUrl || DEFAULT_SETTINGS.localBaseUrl).trim().replace(/\/$/, "");
  if (raw.endsWith("/chat/completions")) return { kind: "openai", chat: raw, tags: "" };
  if (raw.endsWith("/api/chat")) return { kind: "ollama", chat: raw, tags: raw.replace(/\/api\/chat$/, "/api/tags") };
  if (raw.endsWith("/v1")) return { kind: "openai", chat: `${raw}/chat/completions`, tags: "" };
  return { kind: "ollama", chat: `${raw}/api/chat`, tags: `${raw}/api/tags` };
}

function localModelName(settings) {
  return String(settings.localModel || DEFAULT_SETTINGS.localModel).trim() || "qwen2.5:3b";
}

const LOCAL_SYSTEM = "당신은 번역가입니다. 사용자가 준 문장을 자연스러운 한국어로만 번역하세요. 설명, 따옴표, 원문은 붙이지 마세요.";

function localUserPrompt(parts) {
  if (parts.length === 1) return `다음 문장을 자연스러운 한국어로 번역하세요.\n\n${parts[0]}`;
  return `각 항목을 자연스러운 한국어로 번역하세요. ⟦번호⟧ 표시는 그대로 두고, 그 내용만 번역하세요. 다른 말은 하지 마세요.\n\n${joinIndexed(parts)}`;
}

function localDownError(error) {
  const message = String(error?.message || "");
  if (error?.forbidden || error?.status === 403 || /origin|OLLAMA_ORIGINS|403/i.test(message)) {
    return new TranslateError("Ollama가 확장 프로그램의 접속을 막고 있습니다. Windows 환경 변수 OLLAMA_ORIGINS 에 chrome-extension://* 를 넣은 뒤 Ollama를 완전히 종료하고 다시 실행해 주세요.");
  }
  return new TranslateError("로컬 번역 서버에 연결하지 못했습니다. Ollama가 실행 중인지 확인해 주세요.");
}

async function localChat(settings, prompt, fetchImpl) {
  const endpoint = localEndpoints(settings);
  const model = localModelName(settings);
  const headers = { "Content-Type": "application/json" };
  const key = String(settings.localApiKey || "").trim();
  if (key) headers.Authorization = `Bearer ${key}`;
  const timeoutMs = 90000;
  if (endpoint.kind === "openai") {
    const data = await requestJson(endpoint.chat, {
      method: "POST",
      headers,
      timeoutMs,
      body: JSON.stringify({
        model,
        temperature: 0,
        messages: [
          { role: "system", content: LOCAL_SYSTEM },
          { role: "user", content: prompt },
        ],
      }),
    }, fetchImpl);
    const content = data?.choices?.[0]?.message?.content;
    if (!content) throw new TranslateError("로컬 모델 응답이 비어 있습니다. 주소와 모델 이름을 확인해 주세요.");
    return String(content).trim();
  }
  const data = await requestJson(endpoint.chat, {
    method: "POST",
    headers,
    timeoutMs,
    body: JSON.stringify({
      model,
      stream: false,
      messages: [
        { role: "system", content: LOCAL_SYSTEM },
        { role: "user", content: prompt },
      ],
      options: { temperature: 0 },
    }),
  }, fetchImpl);
  const content = data?.message?.content;
  if (!content) throw new TranslateError("로컬 모델 응답이 비어 있습니다. 주소와 모델 이름을 확인해 주세요.");
  return String(content).trim();
}

async function runLocal(parts, settings, fetchImpl) {
  const outputs = [];
  for (let start = 0; start < parts.length; start += 6) {
    const slice = parts.slice(start, start + 6);
    let content;
    try {
      content = await localChat(settings, localUserPrompt(slice), fetchImpl);
    } catch (error) {
      if (isThrottle(error) && error.status !== 403) throw error;
      throw localDownError(error);
    }
    if (slice.length === 1) {
      outputs.push(content);
      continue;
    }
    const split = splitIndexed(content, slice.length);
    if (!split) throw new TranslateError("로컬 모델 결과를 나누지 못했습니다. 잠시 후 다시 시도해 주세요.");
    outputs.push(...split);
  }
  return outputs;
}

export function onlineEngines(settings) {
  const cfg = { ...DEFAULT_SETTINGS, ...settings };
  if (cfg.engineMode === "fixed") {
    const chosen = cfg.engine || "google";
    return chosen === "local" ? [] : [chosen];
  }
  const list = ["google", "edge"];
  if (String(cfg.deeplKey || "").trim()) list.push("deepl");
  if (String(cfg.papagoClientId || "").trim() && String(cfg.papagoClientSecret || "").trim()) list.push("papago");
  if (String(cfg.azureKey || "").trim()) list.push("azure");
  return list;
}

function localEnabled(settings) {
  const cfg = { ...DEFAULT_SETTINGS, ...settings };
  if (cfg.engineMode === "fixed" && cfg.engine === "local") return true;
  return Boolean(cfg.localEnabled);
}

function pickOnline(settings, blocked) {
  const list = onlineEngines(settings);
  const open = list.filter((id) => !blocked.has(id) && !isCooling(id));
  if (!open.length) return "";
  const choice = open[engineCursor % open.length];
  engineCursor += 1;
  return choice;
}

async function runEngine(engine, parts, sl, settings, fetchImpl) {
  if (engine === "google") return runGoogle(parts, sl, fetchImpl);
  if (engine === "edge") return runEdge(parts, sl, fetchImpl);
  if (engine === "deepl") return runDeepl(parts, sl, settings, fetchImpl);
  if (engine === "papago") return runPapago(parts, sl, settings, fetchImpl);
  if (engine === "azure") return runAzure(parts, sl, settings, fetchImpl);
  if (engine === "local") return runLocal(parts, settings, fetchImpl);
  throw new TranslateError("알 수 없는 번역 엔진입니다. 설정에서 엔진을 다시 선택해 주세요.");
}

async function translateWithFailover(parts, sl, settings, fetchImpl, hooks) {
  const blocked = new Set();
  const online = onlineEngines(settings);
  const allowLocal = localEnabled(settings);
  for (let round = 0; round < 8; round += 1) {
    const engine = pickOnline(settings, blocked);
    if (!engine) {
      if (allowLocal && !blocked.has("local") && !isCooling("local")) {
        hooks.onWait?.("온라인 번역이 잠시 막혀 로컬 모델로 번역합니다.");
        try {
          const texts = await schedule("local", () => runLocal(parts, settings, fetchImpl));
          if (texts.length !== parts.length) throw new TranslateError("로컬 모델 결과 수가 맞지 않습니다.");
          return { texts, engine: "local" };
        } catch (error) {
          blocked.add("local");
          cool("local", 60000);
          hooks.onWait?.(error?.message || "로컬 번역 서버에 연결하지 못했습니다. 온라인 번역을 잠시 기다립니다.");
        }
      }
      const waits = online.map((id) => (cooldowns.get(id) || 0) - Date.now()).filter((ms) => ms > 0);
      if (!waits.length || round >= 5) {
        throw new TranslateError("번역 서버가 잠시 바쁩니다. 조금 뒤에 다시 시도해 주세요. 이미 번역된 문장은 그대로 두었습니다.");
      }
      const wait = Math.min(12000, Math.min(...waits));
      hooks.onWait?.("요청이 많아 잠시 쉬었다가 이어서 번역합니다.");
      await sleep(withJitter(wait));
      blocked.clear();
      continue;
    }
    try {
      const texts = await schedule(engine, () => runEngine(engine, parts, sl, settings, fetchImpl));
      if (!texts || texts.length !== parts.length) throw new TranslateError("번역 결과 수가 맞지 않습니다. 다시 시도해 주세요.");
      return { texts, engine };
    } catch (error) {
      blocked.add(engine);
      if (isThrottle(error)) {
        cool(engine, withJitter(error.retryAfter || Math.min(20000, 1000 * (2 ** Math.min(blocked.size, 4)))));
        const another = online.some((id) => !blocked.has(id) && !isCooling(id));
        hooks.onWait?.(another
          ? `${engineLabel(engine)} 응답이 바빠 다른 엔진으로 이어갑니다.`
          : "요청이 많아 잠시 쉬었다가 이어서 번역합니다.");
        continue;
      }
      if (online.length === 1 && !allowLocal) throw error;
      hooks.onWait?.(`${engineLabel(engine)} 대신 다른 엔진으로 번역합니다.`);
    }
  }
  throw new TranslateError("번역 서버가 잠시 바쁩니다. 조금 뒤에 다시 시도해 주세요. 이미 번역된 문장은 그대로 두었습니다.");
}

async function translateFlat(parts, sl, settings, fetchImpl, hooks) {
  const packs = sl === "auto" ? parts.map((part) => [part]) : packGroups(parts);
  const texts = [];
  let engine = "";
  for (const pack of packs) {
    const result = await translateWithFailover(pack, sl, settings, fetchImpl, hooks);
    texts.push(...result.texts);
    engine = result.engine || engine;
  }
  return { texts, engine };
}

export async function testLocalConnection(settings = {}, fetchImpl = globalThis.fetch.bind(globalThis)) {
  const cfg = { ...DEFAULT_SETTINGS, ...settings, localEnabled: true };
  const endpoint = localEndpoints(cfg);
  const model = localModelName(cfg);
  try {
    if (endpoint.tags) {
      const response = await fetchImpl(endpoint.tags, { signal: AbortSignal.timeout(8000) });
      if (response.status === 403) {
        return { ok: false, message: "Ollama가 확장 프로그램의 접속을 막고 있습니다. Windows 환경 변수 OLLAMA_ORIGINS 에 chrome-extension://* 를 넣은 뒤 Ollama를 완전히 종료하고 다시 실행해 주세요." };
      }
      if (!response.ok) {
        return { ok: false, message: "로컬 번역 서버에 연결하지 못했습니다. Ollama가 실행 중인지 확인해 주세요." };
      }
      const data = await response.json();
      const names = (data.models || []).map((item) => item.name || item.model || "");
      const present = names.some((name) => name === model || name.startsWith(`${model}:`) || model.startsWith(`${name}:`) || name.startsWith(model));
      if (names.length && !present) {
        return { ok: false, message: `서버에는 연결했지만 '${model}' 모델이 없습니다. PowerShell에서 ollama pull ${model} 를 실행해 주세요.` };
      }
    }
    const [sample] = await runLocal(["Hello"], cfg, fetchImpl);
    if (!/[가-힣]/.test(sample || "")) {
      return { ok: false, message: "서버에는 연결했지만 한국어 번역이 나오지 않았습니다. 모델 이름을 확인해 주세요." };
    }
    return { ok: true, message: `연결되었습니다. 시험 번역: ${sample}` };
  } catch (error) {
    const message = String(error?.message || "");
    if (/OLLAMA_ORIGINS|확장 프로그램의 접속/.test(message)) return { ok: false, message };
    if (/ECONNREFUSED|ENOTFOUND|fetch|network|Failed to fetch|ECONNRESET/i.test(message)) {
      return { ok: false, message: "로컬 번역 서버에 연결하지 못했습니다. Ollama가 실행 중인지 확인해 주세요." };
    }
    return { ok: false, message: message || "로컬 번역 서버에 연결하지 못했습니다. Ollama가 실행 중인지 확인해 주세요." };
  }
}

export async function translateMany(texts, settings = {}, opts = {}) {
  const fetchImpl = opts.fetchImpl || globalThis.fetch.bind(globalThis);
  const cfg = { ...DEFAULT_SETTINGS, ...settings };
  const hooks = { onWait: typeof opts.onWait === "function" ? opts.onWait : () => {} };
  const items = (Array.isArray(texts) ? texts : []).map((raw) => {
    const text = String(raw ?? "");
    const edges = splitEdges(text);
    const detection = detectLanguage(edges.core);
    return {
      text,
      ...edges,
      detection,
      skip: !edges.core || !shouldTranslate(edges.core),
    };
  });

  const groups = new Map();
  items.forEach((item, index) => {
    if (item.skip) return;
    const sl = item.detection.code || "auto";
    if (!groups.has(sl)) groups.set(sl, []);
    groups.get(sl).push(index);
  });

  const translated = new Map();
  const pending = [];
  for (const [sl, indices] of groups) {
    for (const index of indices) {
      const core = items[index].core;
      const key = cacheKey(sl, core);
      if (opts.cache !== false) {
        const hit = readMemory(key);
        if (hit) {
          translated.set(index, hit);
          continue;
        }
      }
      pending.push({ index, sl, core, key });
    }
  }

  if (opts.cache !== false && opts.lookupCache && pending.length) {
    const found = await opts.lookupCache(pending.map((item) => item.key));
    for (const item of pending) {
      const hit = found?.[item.key];
      if (!hit?.text) continue;
      const value = { text: hit.text, src: hit.src || item.sl, engine: hit.engine || "" };
      writeMemory(item.key, value);
      translated.set(item.index, value);
      item.done = true;
    }
  }

  const misses = pending.filter((item) => !item.done);
  const byLanguage = new Map();
  for (const item of misses) {
    if (!byLanguage.has(item.sl)) byLanguage.set(item.sl, new Map());
    const cores = byLanguage.get(item.sl);
    if (!cores.has(item.core)) cores.set(item.core, []);
    cores.get(item.core).push(item.index);
  }

  const storeEntries = [];
  await mapPool([...byLanguage.entries()], LANGUAGE_PARALLEL, async ([sl, coreMap]) => {
    const cores = [...coreMap.keys()];
    const expanded = [];
    const spans = cores.map((core) => {
      const pieces = segmentLong(shieldMarkers(core));
      const start = expanded.length;
      expanded.push(...pieces);
      return { start, count: pieces.length };
    });
    const flat = await translateFlat(expanded, sl, cfg, fetchImpl, hooks);
    if (flat.texts.length !== expanded.length) {
      throw new TranslateError("번역 결과 수가 맞지 않습니다. 다시 시도해 주세요.");
    }
    spans.forEach((span, offset) => {
      const text = flat.texts.slice(span.start, span.start + span.count).join("");
      const value = { text, src: sl === "auto" ? sl : sl, engine: flat.engine };
      const core = cores[offset];
      const key = cacheKey(sl, core);
      if (opts.cache !== false) writeMemory(key, value);
      if (opts.cache !== false && core.length <= 500) {
        storeEntries.push({ key, text: value.text, src: value.src, engine: value.engine });
      }
      for (const index of coreMap.get(core)) translated.set(index, value);
    });
  });
  if (storeEntries.length && opts.storeCache) opts.storeCache(storeEntries);

  return items.map((item, index) => {
    if (item.skip || !translated.has(index)) {
      return { text: item.text, src: item.detection.code, engine: "", skipped: true };
    }
    const out = translated.get(index);
    return {
      text: item.lead + out.text + item.trail,
      src: out.src || item.detection.code,
      engine: out.engine || "",
      skipped: false,
    };
  });
}

export async function translateText(text, settings = {}, opts = {}) {
  const [result] = await translateMany([text], settings, opts);
  return result || { text: String(text ?? ""), src: "auto", engine: "", skipped: true };
}
