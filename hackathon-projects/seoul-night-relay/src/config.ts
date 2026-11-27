/**
 * Official collection targets.
 * Names and codes come from data/places121.json (서울시 주요 121장소 목록).
 * There is no official AREA_NM of just "마포"; 홍대 관광특구 is the closest Mapo commercial zone.
 */
export const DEFAULT_COLLECT_AREAS = [
  "POI105", // 여의도한강공원 (드론라이트쇼 행사장)
  "POI072", // 여의도
  "POI126", // 여의서로
  "POI130", // 시의회 앞
  "POI063", // 노량진
  "POI009", // 광화문·덕수궁 (서울라이트·윈터페스티벌)
  "POI088", // 광화문광장
  "POI064", // 덕수궁길·정동길
  "POI006", // 종로·청계 관광특구
  "POI083", // DDP(동대문디자인플라자)
  "POI002", // 동대문 관광특구
  "POI024", // 동대문역
  "POI093", // 뚝섬한강공원
  "POI025", // 뚝섬역
  "POI007", // 홍대 관광특구 (마포 권역 대리)
  "POI068", // 성수카페거리
] as const;

export const ALLOWED_TYPES = new Set(["json", "xml"]);

/** Proxy allowlist: only documented Seoul real-time citydata services. */
export const ALLOWED_SERVICES = new Set(["citydata", "citydata_ppltn"]);

export const COLLECT_SERVICE = "citydata_ppltn";
export const DEFAULT_API_BASE = "http://openapi.seoul.go.kr:8088";
export const DEFAULT_DAILY_CALL_BUDGET = 900;
export const FETCH_CONCURRENCY = 6;
export const FETCH_TIMEOUT_MS = 15_000;

/** Inclusive 17:00 KST through exclusive 02:00 KST (08:00–17:00 UTC). */
export const WINDOW_START_UTC_HOUR = 8;
export const WINDOW_END_UTC_HOUR = 17; // exclusive

export const AREA_CODE_RE = /^POI\d{3}$/;
export const AREA_NAME_RE = /^[\p{L}\p{N}·.\-_() ]{1,80}$/u;
export const SERVICE_RE = /^[a-z][a-z0-9_]{0,40}$/;

export function parseAreaList(raw: string | undefined): string[] {
  const source = raw?.trim() ? raw : DEFAULT_COLLECT_AREAS.join(",");
  const areas = source
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const area of areas) {
    if (!isValidArea(area) || seen.has(area)) continue;
    seen.add(area);
    unique.push(area);
  }
  return unique;
}

export function isValidArea(area: string): boolean {
  return AREA_CODE_RE.test(area) || AREA_NAME_RE.test(area);
}

export function parseBudget(raw: string | undefined): number {
  const n = Number(raw ?? DEFAULT_DAILY_CALL_BUDGET);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_DAILY_CALL_BUDGET;
  return Math.floor(n);
}

export function apiBase(raw: string | undefined): string {
  const base = (raw ?? DEFAULT_API_BASE).trim().replace(/\/+$/, "");
  if (base !== DEFAULT_API_BASE) {
    // Only the documented Seoul Open API origin is allowed, even if overridden.
    try {
      const url = new URL(base);
      if (url.hostname !== "openapi.seoul.go.kr") return DEFAULT_API_BASE;
      if (url.protocol !== "http:" && url.protocol !== "https:") return DEFAULT_API_BASE;
    } catch {
      return DEFAULT_API_BASE;
    }
  }
  return base || DEFAULT_API_BASE;
}

/**
 * Scheduled window: 17:00–01:50 KST.
 * Cron is already every 10 minutes from 08:00-16:50 UTC; this is a second guard against a 24/7 cron.
 */
export function isCollectWindow(now: Date = new Date()): boolean {
  const hour = now.getUTCHours();
  return hour >= WINDOW_START_UTC_HOUR && hour < WINDOW_END_UTC_HOUR;
}

export function kstDateParts(now: Date = new Date()): {
  date: string;
  hhmm: string;
  year: string;
  month: string;
  day: string;
} {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const year = get("year");
  const month = get("month");
  const day = get("day");
  const hour = get("hour");
  const minute = get("minute");
  return {
    date: `${year}-${month}-${day}`,
    hhmm: `${hour}${minute}`,
    year,
    month,
    day,
  };
}

export function kstUsageKey(now: Date = new Date()): string {
  return `meta/usage/${kstDateParts(now).date}.json`;
}

export function snapshotKey(now: Date = new Date()): string {
  const { date, hhmm } = kstDateParts(now);
  return `snapshots/${date}/${hhmm}.json`;
}

export function ticksPerCollectDay(): number {
  // 08:00, 08:10, ... 16:50 UTC inclusive = 9 hours * 6
  return (WINDOW_END_UTC_HOUR - WINDOW_START_UTC_HOUR) * 6;
}

export function plannedDailyCalls(areaCount: number): number {
  return areaCount * ticksPerCollectDay();
}
