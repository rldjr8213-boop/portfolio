import {
  COLLECT_SERVICE,
  FETCH_CONCURRENCY,
  apiBase,
  isCollectWindow,
  parseAreaList,
  snapshotKey,
} from "./config.ts";
import { fetchSeoul, mapPool } from "./seoul.ts";
import { uniqueSecrets } from "./redact.ts";
import { getStore } from "./store.ts";
import { addUsage, readUsage, remainingBudget } from "./usage.ts";

export type AreaSnapshot = {
  area: string;
  ok: boolean;
  status: number;
  ms: number;
  body: unknown | null;
  error?: string;
};

export type SnapshotFile = {
  collected_at: string;
  collected_at_kst: string;
  service: string;
  areas_requested: string[];
  ok_count: number;
  fail_count: number;
  results: AreaSnapshot[];
};

export type CollectOutcome = {
  skipped?: "outside_window" | "budget" | "no_areas" | "missing_key";
  snapshot?: SnapshotFile;
  key?: string;
  usage?: { calls: number; remaining: number };
  reason?: string;
};

function kstIso(now: Date): string {
  const fmt = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  return fmt.format(now).replace(" ", "T") + "+09:00";
}

export async function collectSnapshots(
  env: Env,
  options: { now?: Date; force?: boolean } = {},
): Promise<CollectOutcome> {
  const now = options.now ?? new Date();
  if (!options.force && !isCollectWindow(now)) {
    return { skipped: "outside_window" };
  }
  if (!env.SEOUL_OPENAPI_KEY) {
    return { skipped: "missing_key", reason: "SEOUL_OPENAPI_KEY is not set" };
  }
  const areas = parseAreaList(env.COLLECT_AREAS);
  if (areas.length === 0) return { skipped: "no_areas" };

  const store = getStore(env);
  const usage = await readUsage(store, now);
  const remaining = remainingBudget(env, usage);
  if (remaining < areas.length) {
    return {
      skipped: "budget",
      usage: { calls: usage.calls, remaining },
      reason: `Need ${areas.length} calls, ${remaining} remaining`,
    };
  }

  const secrets = uniqueSecrets(env.SEOUL_OPENAPI_KEY, env.RELAY_TOKEN);
  const base = apiBase(env.SEOUL_API_BASE);
  const results = await mapPool(areas, FETCH_CONCURRENCY, async (area) => {
    const fetched = await fetchSeoul(
      base,
      env.SEOUL_OPENAPI_KEY,
      { type: "json", service: COLLECT_SERVICE, start: 1, end: 5, area },
      secrets,
    );
    const item: AreaSnapshot = {
      area,
      ok: fetched.ok && fetched.bodyJson !== null,
      status: fetched.status,
      ms: fetched.ms,
      body: fetched.bodyJson,
    };
    if (!item.ok) item.error = fetched.bodyText.slice(0, 500);
    return item;
  });

  const attempted = results.length;
  const snapshot: SnapshotFile = {
    collected_at: now.toISOString(),
    collected_at_kst: kstIso(now),
    service: COLLECT_SERVICE,
    areas_requested: areas,
    ok_count: results.filter((r) => r.ok).length,
    fail_count: results.filter((r) => !r.ok).length,
    results,
  };

  const key = snapshotKey(now);
  await store.put(key, JSON.stringify(snapshot));
  const nextUsage = await addUsage(store, "collect", attempted, now);
  return {
    snapshot,
    key,
    usage: { calls: nextUsage.calls, remaining: remainingBudget(env, nextUsage) },
  };
}

export function flattenPopulation(body: unknown): {
  area_nm?: string;
  area_cd?: string;
  congest_lvl?: string;
  ppltn_min?: string;
  ppltn_max?: string;
  ppltn_time?: string;
} {
  if (!body || typeof body !== "object") return {};
  const root = body as Record<string, unknown>;
  const list = root["SeoulRtd.citydata_ppltn"];
  const first = Array.isArray(list) ? list[0] : undefined;
  if (!first || typeof first !== "object") return {};
  const row = first as Record<string, unknown>;
  return {
    area_nm: str(row.AREA_NM),
    area_cd: str(row.AREA_CD),
    congest_lvl: str(row.AREA_CONGEST_LVL),
    ppltn_min: str(row.AREA_PPLTN_MIN),
    ppltn_max: str(row.AREA_PPLTN_MAX),
    ppltn_time: str(row.PPLTN_TIME),
  };
}

function str(value: unknown): string | undefined {
  return typeof value === "string" || typeof value === "number" ? String(value) : undefined;
}
