import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src/redact.ts";

describe("redactSecrets", () => {
  it("removes the API key wherever it appears", () => {
    const key = "testkey-SHOULD-NOT-LEAK-0123456789";
    const raw = `error at http://openapi.seoul.go.kr:8088/${key}/json/citydata_ppltn/1/5/POI009 key=${key}`;
    const redacted = redactSecrets(raw, [key]);
    expect(redacted).not.toContain(key);
    expect(redacted).toContain("[REDACTED]");
  });
});
