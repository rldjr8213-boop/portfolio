import { describe, expect, it } from "vitest";
import {
  DEFAULT_COLLECT_AREAS,
  apiBase,
  isCollectWindow,
  isValidArea,
  kstDateParts,
  parseAreaList,
  plannedDailyCalls,
  snapshotKey,
  ticksPerCollectDay,
} from "../src/config.ts";

describe("areas and budget", () => {
  it("keeps the default list at 16 official POI codes", () => {
    expect(DEFAULT_COLLECT_AREAS).toHaveLength(16);
    expect(new Set(DEFAULT_COLLECT_AREAS).size).toBe(16);
    for (const area of DEFAULT_COLLECT_AREAS) expect(isValidArea(area)).toBe(true);
    expect(ticksPerCollectDay()).toBe(54);
    expect(plannedDailyCalls(16)).toBe(864);
    expect(DEFAULT_COLLECT_AREAS).toContain("POI068");
  });

  it("parses overrides and rejects empty or invalid tokens", () => {
    expect(parseAreaList("POI009, POI072")).toEqual(["POI009", "POI072"]);
    expect(parseAreaList("POI009,../etc,POI009")).toEqual(["POI009"]);
    expect(isValidArea("광화문·덕수궁")).toBe(true);
    expect(isValidArea("DDP(동대문디자인플라자)")).toBe(true);
    expect(isValidArea("bad/name")).toBe(false);
  });

  it("pins the API origin to openapi.seoul.go.kr", () => {
    expect(apiBase(undefined)).toBe("http://openapi.seoul.go.kr:8088");
    expect(apiBase("https://evil.example/")).toBe("http://openapi.seoul.go.kr:8088");
    expect(apiBase("https://openapi.seoul.go.kr")).toBe("https://openapi.seoul.go.kr");
  });
});

describe("time window and keys", () => {
  it("is open at 17:00 KST and closed at 16:50 and 02:00 KST", () => {
    expect(isCollectWindow(new Date("2026-12-11T08:00:00Z"))).toBe(true); // 17:00 KST
    expect(isCollectWindow(new Date("2026-12-11T16:50:00Z"))).toBe(true); // 01:50 KST
    expect(isCollectWindow(new Date("2026-12-11T07:50:00Z"))).toBe(false); // 16:50 KST
    expect(isCollectWindow(new Date("2026-12-11T17:00:00Z"))).toBe(false); // 02:00 KST
  });

  it("names snapshot objects in Asia/Seoul", () => {
    const parts = kstDateParts(new Date("2026-12-11T08:00:00Z"));
    expect(parts.date).toBe("2026-12-11");
    expect(parts.hhmm).toBe("1700");
    expect(snapshotKey(new Date("2026-12-11T08:00:00Z"))).toBe("snapshots/2026-12-11/1700.json");
  });
});
