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
});
