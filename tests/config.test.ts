import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("turns COOKIE_SECURE on by default", () => {
    expect(loadConfig({}).cookieSecure).toBe(true);
    expect(loadConfig({ COOKIE_SECURE: "" }).cookieSecure).toBe(true);
  });

  it.each([
    ["true", true],
    ["false", false],
  ])("reads COOKIE_SECURE=%s", (value, expected) => {
    expect(loadConfig({ COOKIE_SECURE: value }).cookieSecure).toBe(expected);
  });

  it("rejects an invalid COOKIE_SECURE", () => {
    expect(() => loadConfig({ COOKIE_SECURE: "yes" })).toThrow(/COOKIE_SECURE/);
  });

  it("turns TRUST_PROXY off by default", () => {
    expect(loadConfig({}).trustProxy).toBe(false);
    expect(loadConfig({ TRUST_PROXY: "" }).trustProxy).toBe(false);
  });

  it.each([
    ["true", true],
    ["false", false],
  ])("reads TRUST_PROXY=%s", (value, expected) => {
    expect(loadConfig({ TRUST_PROXY: value }).trustProxy).toBe(expected);
  });

  it("rejects an invalid TRUST_PROXY", () => {
    expect(() => loadConfig({ TRUST_PROXY: "1" })).toThrow(/TRUST_PROXY/);
  });
});
