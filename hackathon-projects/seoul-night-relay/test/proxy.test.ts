import { describe, expect, it } from "vitest";
import { buildSeoulUrl, parseProxyPath, validateSeoulRequest } from "../src/seoul.ts";

describe("parseProxyPath", () => {
  it("accepts an allowlisted service and POI code", () => {
    const parsed = parseProxyPath("/proxy/json/citydata_ppltn/1/5/POI009");
    expect(parsed).toEqual({
      type: "json",
      service: "citydata_ppltn",
      start: 1,
      end: 5,
      area: "POI009",
    });
  });

  it("accepts a decoded official area name", () => {
    const parsed = parseProxyPath("/proxy/json/citydata/1/5/%EA%B4%91%ED%99%94%EB%AC%B8%C2%B7%EB%8D%95%EC%88%98%EA%B6%81");
    expect("error" in parsed).toBe(false);
    if ("error" in parsed) return;
    expect(parsed.service).toBe("citydata");
    expect(parsed.area).toBe("광화문·덕수궁");
  });

  it("rejects services outside the allowlist and unsafe areas", () => {
    expect(parseProxyPath("/proxy/json/not_a_service/1/5/POI009")).toMatchObject({ error: expect.any(String) });
    expect(parseProxyPath("/proxy/json/citydata_ppltn/1/5/../../secret")).toMatchObject({ error: expect.any(String) });
    expect(validateSeoulRequest({ type: "json", service: "citydata_ppltn", start: 1, end: 99, area: "POI009" })).toMatchObject({
      error: expect.any(String),
    });
  });

  it("inserts the key only as a path segment and encodes names", () => {
    const url = buildSeoulUrl("http://openapi.seoul.go.kr:8088", "fake-key", {
      type: "json",
      service: "citydata_ppltn",
      start: 1,
      end: 5,
      area: "광화문·덕수궁",
    });
    expect(url.startsWith("http://openapi.seoul.go.kr:8088/fake-key/json/citydata_ppltn/1/5/")).toBe(true);
    expect(url).toContain(encodeURIComponent("광화문·덕수궁"));
  });
});
