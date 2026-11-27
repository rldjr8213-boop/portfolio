import { isAuthorized, jsonError, unauthorized } from "./auth.ts";
import { collectSnapshots } from "./collect.ts";
import {
  ALLOWED_SERVICES,
  COLLECT_SERVICE,
  apiBase,
  parseAreaList,
  parseBudget,
  plannedDailyCalls,
  ticksPerCollectDay,
} from "./config.ts";
import { loadRows, parseFormat, toCsv, toJsonl } from "./export.ts";
import { uniqueSecrets, redactSecrets } from "./redact.ts";
import { fetchSeoul, parseProxyPath } from "./seoul.ts";
import { ensureSchema, getStore } from "./store.ts";
import { addUsage, readUsage, remainingBudget } from "./usage.ts";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "GET" && (path === "/" || path === "/health")) {
      return health(env);
    }

    if (!isAuthorized(request, env.RELAY_TOKEN)) {
      return unauthorized();
    }

    try {
      if (env.DB) await ensureSchema(env.DB);
      if (request.method === "GET" && path.startsWith("/proxy/")) {
        return await proxy(request, env, path);
      }
      if (request.method === "POST" && path === "/collect") {
        return await manualCollect(env);
      }
      if (request.method === "GET" && path === "/export") {
        return await exportSnapshots(url, env);
      }
      if (request.method === "GET" && path === "/snapshots") {
        return await listSnapshots(env);
      }
      if (request.method === "GET" && path === "/usage") {
        const usage = await readUsage(getStore(env));
        return Response.json({
          ok: true,
          usage,
          budget: parseBudget(env.DAILY_CALL_BUDGET),
          remaining: remainingBudget(env, usage),
        });
      }
      if (request.method === "GET" && path === "/diag/reachability") {
        ctx; // keep handler signature consistent
        return await reachability(env);
      }
      return jsonError(404, "Not found");
    } catch (error) {
      const secrets = uniqueSecrets(env.SEOUL_OPENAPI_KEY, env.RELAY_TOKEN);
      const message = redactSecrets(error instanceof Error ? error.message : String(error), secrets);
      return jsonError(500, message);
    }
  },

  async scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    if (env.DB) await ensureSchema(env.DB);
    const result = await collectSnapshots(env);
    console.log(
      JSON.stringify({
        event: "scheduled_collect",
        skipped: result.skipped ?? null,
        key: result.key ?? null,
        ok_count: result.snapshot?.ok_count ?? null,
        fail_count: result.snapshot?.fail_count ?? null,
        calls: result.usage?.calls ?? null,
        remaining: result.usage?.remaining ?? null,
      }),
    );
  },
} satisfies ExportedHandler<Env>;

function health(env: Env): Response {
  const areas = parseAreaList(env.COLLECT_AREAS);
  return Response.json({
    ok: true,
    service: "seoul-night-relay",
    collect_service: COLLECT_SERVICE,
    areas,
    ticks_per_day: ticksPerCollectDay(),
    planned_daily_calls: plannedDailyCalls(areas.length),
    daily_budget: parseBudget(env.DAILY_CALL_BUDGET),
    api_base: apiBase(env.SEOUL_API_BASE),
  });
}

async function proxy(_request: Request, env: Env, path: string): Promise<Response> {
  const parsed = parseProxyPath(path);
  if ("error" in parsed) return jsonError(400, parsed.error);

  const usage = await readUsage(getStore(env));
  if (remainingBudget(env, usage) < 1) {
    return jsonError(429, "Daily Seoul API call budget exhausted", {
      usage,
      budget: parseBudget(env.DAILY_CALL_BUDGET),
    });
  }
  if (!env.SEOUL_OPENAPI_KEY) return jsonError(500, "SEOUL_OPENAPI_KEY is not set");

  const secrets = uniqueSecrets(env.SEOUL_OPENAPI_KEY, env.RELAY_TOKEN);
  const result = await fetchSeoul(apiBase(env.SEOUL_API_BASE), env.SEOUL_OPENAPI_KEY, parsed, secrets);
  await addUsage(getStore(env), "proxy", 1);

  if (parsed.type === "json" && result.bodyJson !== null) {
    return Response.json(result.bodyJson, { status: result.status || 502 });
  }
  return new Response(result.bodyText, {
    status: result.status || 502,
    headers: { "Content-Type": result.contentType || "text/plain; charset=utf-8" },
  });
}

async function manualCollect(env: Env): Promise<Response> {
  const result = await collectSnapshots(env, { force: true });
  if (result.skipped) {
    const status = result.skipped === "budget" ? 429 : 400;
    return jsonError(status, result.reason ?? result.skipped, result);
  }
  return Response.json({ ok: true, key: result.key, usage: result.usage, snapshot: result.snapshot });
}

async function exportSnapshots(url: URL, env: Env): Promise<Response> {
  const format = parseFormat(url.searchParams.get("format"));
  if (!format) return jsonError(400, "format must be jsonl, csv, or json");
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const rows = await loadRows(getStore(env), from, to);
  if (format === "csv") {
    return new Response(toCsv(rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="seoul-citydata.csv"',
      },
    });
  }
  if (format === "json") {
    return Response.json({ ok: true, count: rows.length, rows });
  }
  return new Response(toJsonl(rows), {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Content-Disposition": 'attachment; filename="seoul-citydata.jsonl"',
    },
  });
}

async function listSnapshots(env: Env): Promise<Response> {
  const listed = await getStore(env).list({ prefix: "snapshots/", limit: 1000 });
  return Response.json({
    ok: true,
    truncated: listed.truncated,
    count: listed.objects.length,
    keys: listed.objects.map((obj) => ({ key: obj.key, size: obj.size, uploaded: obj.uploaded })),
  });
}

/**
 * Reachability check uses only the public `sample` key (광화문·덕수궁 only).
 * It does not consume the user key or the daily budget.
 */
async function reachability(env: Env): Promise<Response> {
  const base = apiBase(env.SEOUL_API_BASE);
  const candidates = [
    { label: "http-8088", url: `${base}/sample/json/${COLLECT_SERVICE}/1/5/POI009` },
    { label: "https-443", url: "https://openapi.seoul.go.kr/sample/json/citydata_ppltn/1/5/POI009" },
    { label: "http-80", url: "http://openapi.seoul.go.kr/sample/json/citydata_ppltn/1/5/POI009" },
  ];
  const probes = [];
  for (const candidate of candidates) {
    const started = Date.now();
    try {
      const response = await fetch(candidate.url, { method: "GET" });
      const text = await response.text();
      probes.push({
        label: candidate.label,
        ok: response.ok,
        status: response.status,
        ms: Date.now() - started,
        bytes: text.length,
        looks_like_citydata: text.includes("SeoulRtd.citydata_ppltn") || text.includes("CITYDATA"),
      });
    } catch (error) {
      probes.push({
        label: candidate.label,
        ok: false,
        status: 0,
        ms: Date.now() - started,
        error: error instanceof Error ? error.name + ": " + error.message : String(error),
      });
    }
  }
  return Response.json({
    ok: probes.some((p) => p.ok),
    allowlisted_services: [...ALLOWED_SERVICES],
    probes,
  });
}
