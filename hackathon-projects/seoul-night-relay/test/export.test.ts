import { describe, expect, it } from "vitest";
import { flattenPopulation, type SnapshotFile } from "../src/collect.ts";
import { flattenSnapshot, inRange, toCsv, toJsonl } from "../src/export.ts";

const snapshot: SnapshotFile = {
  collected_at: "2026-12-11T08:00:00.000Z",
  collected_at_kst: "2026-12-11T17:00:00+09:00",
  service: "citydata_ppltn",
  areas_requested: ["POI009"],
  ok_count: 1,
  fail_count: 0,
  results: [
    {
      area: "POI009",
      ok: true,
      status: 200,
      ms: 40,
      body: {
        "SeoulRtd.citydata_ppltn": [
          {
            AREA_NM: "광화문·덕수궁",
            AREA_CD: "POI009",
            AREA_CONGEST_LVL: "보통",
            AREA_PPLTN_MIN: "1000",
            AREA_PPLTN_MAX: "1200",
            PPLTN_TIME: "2026-12-11 17:00",
          },
        ],
      },
    },
  ],
};

describe("flatten and export", () => {
  it("reads official population fields", () => {
    expect(flattenPopulation(snapshot.results[0]!.body)).toMatchObject({
      area_nm: "광화문·덕수궁",
      area_cd: "POI009",
      ppltn_min: "1000",
    });
  });

  it("emits CSV and JSONL rows", () => {
    const rows = flattenSnapshot("snapshots/2026-12-11/1700.json", snapshot);
    const csv = toCsv(rows);
    expect(csv.split("\n")[0]).toContain("area_nm");
    expect(csv).toContain("광화문·덕수궁");
    expect(toJsonl(rows).trim()).toContain('"area_cd":"POI009"');
  });

  it("filters snapshot keys by KST date", () => {
    const key = "snapshots/2026-12-11/1700.json";
    expect(inRange(key, "2026-12-11", "2026-12-11")).toBe(true);
    expect(inRange(key, "2026-12-12", null)).toBe(false);
    expect(inRange(key, "2026-12-11T18:00:00+09:00", null)).toBe(false);
    expect(inRange("meta/usage/2026-12-11.json", "2026-12-11", "2026-12-11")).toBe(false);
  });
});
