import { describe, expect, it, vi, afterEach } from "vitest";
import { collectSnapshots } from "../src/collect.ts";
import { MemoryStore } from "../src/store.ts";

function env(overrides: Partial<Env> = {}): Env {
  return {
    STORE: new MemoryStore(),
    SEOUL_OPENAPI_KEY: "fake-key",
    RELAY_TOKEN: "fake-token",
    COLLECT_AREAS: "POI009,POI072",
    DAILY_CALL_BUDGET: "900",
    SEOUL_API_BASE: "http://openapi.seoul.go.kr:8088",
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("collectSnapshots", () => {
  it("skips outside the 17:00–02:00 KST window unless forced", async () => {
    const result = await collectSnapshots(env(), { now: new Date("2026-12-11T07:00:00Z") });
    expect(result.skipped).toBe("outside_window");
  });

  it("stores one snapshot object and counts calls against the budget", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const area = String(url).split("/").pop();
        return new Response(
          JSON.stringify({
            "SeoulRtd.citydata_ppltn": [{ AREA_CD: area, AREA_NM: area, AREA_PPLTN_MIN: "1", AREA_PPLTN_MAX: "2", PPLTN_TIME: "2026-12-11 17:00" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );
    const testEnv = env();
    const result = await collectSnapshots(testEnv, { now: new Date("2026-12-11T08:00:00Z") });
    expect(result.skipped).toBeUndefined();
    expect(result.key).toBe("snapshots/2026-12-11/1700.json");
    expect(result.snapshot?.ok_count).toBe(2);
    expect(result.usage?.calls).toBe(2);
    const stored = await testEnv.STORE!.get("snapshots/2026-12-11/1700.json");
    expect(stored).not.toBeNull();
  });

  it("does not call the API when the remaining budget is too small", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const testEnv = env({ DAILY_CALL_BUDGET: "1", COLLECT_AREAS: "POI009,POI072" });
    const result = await collectSnapshots(testEnv, { now: new Date("2026-12-11T08:00:00Z"), force: true });
    expect(result.skipped).toBe("budget");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
