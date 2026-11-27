import {
  ALLOWED_SERVICES,
  ALLOWED_TYPES,
  AREA_CODE_RE,
  FETCH_TIMEOUT_MS,
  SERVICE_RE,
  apiBase,
  isValidArea,
} from "./config.ts";
import { redactSecrets } from "./redact.ts";

export type SeoulRequest = {
  type: string;
  service: string;
  start: number;
  end: number;
  area: string;
};

export function parseProxyPath(pathname: string): SeoulRequest | { error: string } {
  // /proxy/{type}/{service}/{start}/{end}/{area}
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] !== "proxy" || parts.length < 6) {
    return { error: "Path must be /proxy/{type}/{service}/{start}/{end}/{area}" };
  }
  const type = parts[1]!.toLowerCase();
  const service = parts[2]!.toLowerCase();
  const start = Number(parts[3]);
  const end = Number(parts[4]);
  const area = decodeURIComponent(parts.slice(5).join("/")).trim();
  return validateSeoulRequest({ type, service, start, end, area });
}

export function validateSeoulRequest(req: {
  type: string;
  service: string;
  start: number;
  end: number;
  area: string;
}): SeoulRequest | { error: string } {
  if (!ALLOWED_TYPES.has(req.type)) return { error: "Type must be json or xml" };
  if (!SERVICE_RE.test(req.service) || !ALLOWED_SERVICES.has(req.service)) {
    return { error: "Service is not on the allowlist" };
  }
  if (!Number.isInteger(req.start) || !Number.isInteger(req.end) || req.start < 1 || req.end < req.start) {
    return { error: "start and end must be integers with 1 <= start <= end" };
  }
  if (req.end - req.start + 1 > 10) return { error: "Index range cannot exceed 10 rows" };
  if (!req.area || !isValidArea(req.area) || req.area.includes("/") || req.area.includes("\\") || req.area.includes("..")) {
    return { error: "Invalid area code or name" };
  }
  return {
    type: req.type,
    service: req.service,
    start: req.start,
    end: req.end,
    area: req.area,
  };
}

export function buildSeoulUrl(base: string, key: string, req: SeoulRequest): string {
  const areaPath = AREA_CODE_RE.test(req.area) ? req.area : encodeURIComponent(req.area);
  return `${apiBase(base)}/${encodeURIComponent(key)}/${req.type}/${req.service}/${req.start}/${req.end}/${areaPath}`;
}

export type SeoulFetchResult = {
  ok: boolean;
  status: number;
  ms: number;
  contentType: string;
  bodyText: string;
  bodyJson: unknown | null;
};

export async function fetchSeoul(
  base: string,
  key: string,
  req: SeoulRequest,
  secrets: readonly string[],
): Promise<SeoulFetchResult> {
  const url = buildSeoulUrl(base, key, req);
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      headers: { Accept: req.type === "json" ? "application/json" : "application/xml" },
    });
    const raw = await response.text();
    const bodyText = redactSecrets(raw, secrets);
    let bodyJson: unknown | null = null;
    if (req.type === "json") {
      try {
        bodyJson = JSON.parse(raw);
      } catch {
        bodyJson = null;
      }
    }
    return {
      ok: response.ok,
      status: response.status,
      ms: Date.now() - started,
      contentType: response.headers.get("content-type") ?? "",
      bodyText,
      bodyJson,
    };
  } catch (error) {
    const message = redactSecrets(error instanceof Error ? error.message : String(error), secrets);
    return {
      ok: false,
      status: 0,
      ms: Date.now() - started,
      contentType: "",
      bodyText: message,
      bodyJson: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function mapPool<T, R>(items: readonly T[], concurrency: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await worker(items[index]!, index);
    }
  });
  await Promise.all(runners);
  return results;
}
