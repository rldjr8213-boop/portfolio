import { describe, expect, it } from "vitest";
import { extractRelayToken, isAuthorized, timingSafeEqualString } from "../src/auth.ts";

describe("timingSafeEqualString", () => {
  it("accepts equal strings", () => {
    expect(timingSafeEqualString("abc", "abc")).toBe(true);
  });
  it("rejects different strings and lengths", () => {
    expect(timingSafeEqualString("abc", "abd")).toBe(false);
    expect(timingSafeEqualString("abc", "ab")).toBe(false);
    expect(timingSafeEqualString("", "a")).toBe(false);
  });
});

describe("isAuthorized", () => {
  it("accepts a Bearer token or X-Relay-Token", () => {
    const token = "super-secret-token";
    const bearer = new Request("https://relay.test/export", {
      headers: { Authorization: "Bearer super-secret-token" },
    });
    const header = new Request("https://relay.test/export", {
      headers: { "X-Relay-Token": "super-secret-token" },
    });
    expect(isAuthorized(bearer, token)).toBe(true);
    expect(isAuthorized(header, token)).toBe(true);
  });
  it("rejects missing, wrong, or empty configured tokens", () => {
    const req = new Request("https://relay.test/export", {
      headers: { Authorization: "Bearer nope" },
    });
    expect(isAuthorized(req, "super-secret-token")).toBe(false);
    expect(isAuthorized(new Request("https://relay.test/export"), "token")).toBe(false);
    expect(isAuthorized(req, "")).toBe(false);
    expect(extractRelayToken(new Request("https://relay.test/export"))).toBeNull();
  });
});
