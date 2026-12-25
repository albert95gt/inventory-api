import { describe, expect, it } from "vitest";
import {
  IP_USERNAME_LIMIT,
  createLoginLimiter,
  type LoginLimiter,
} from "../src/auth/login-limiter.js";
import { createClock } from "./helpers.js";

const MINUTE = 60 * 1000;

/** One failed login: the attempt must not be blocked. */
const fail = (limiter: LoginLimiter, ip: string, username: string) => {
  const attempt = limiter.attempt(ip, username);
  if (attempt.blocked) throw new Error(`blocked: ${ip} ${username}`);
  attempt.pending.failed();
};

/** One failure from a new IP adds two entries: IP + username and IP alone. */
const failFromIps = (limiter: LoginLimiter, prefix: string, count: number) => {
  for (let i = 0; i < count; i++) fail(limiter, `${prefix}${i}`, "u");
};

const isBlocked = (limiter: LoginLimiter, ip: string, username: string) => {
  const attempt = limiter.attempt(ip, username);
  if (!attempt.blocked) attempt.pending.release();
  return attempt.blocked;
};

const block = (limiter: LoginLimiter, ip: string, username: string) => {
  for (let i = 0; i < IP_USERNAME_LIMIT; i++) fail(limiter, ip, username);
  expect(isBlocked(limiter, ip, username)).toBe(true);
};

describe("login limiter", () => {
  it("never holds more than 10,000 entries", () => {
    const clock = createClock();
    const limiter = createLoginLimiter(clock.now);

    failFromIps(limiter, "10.0.", 20_000);

    expect(limiter.size()).toBe(10_000);
  });

  it("removes expired entries before evicting an active one when full", () => {
    const clock = createClock();
    const limiter = createLoginLimiter(clock.now);
    // The old entries expire at minute 29, the blocked one at minute 35.
    // The map fills up at minute 20, and the next failure comes at minute 30,
    // less than one window after the previous regular cleanup.
    clock.advance(14 * MINUTE);
    failFromIps(limiter, "old.", 4_999);
    clock.advance(6 * MINUTE);
    block(limiter, "a", "admin");
    expect(limiter.size()).toBe(10_000);

    clock.advance(10 * MINUTE);
    fail(limiter, "new", "u");

    expect(limiter.size()).toBe(4);
    expect(isBlocked(limiter, "a", "admin")).toBe(true);
  });

  it("evicts the oldest entry when full and nothing has expired", () => {
    const clock = createClock();
    const limiter = createLoginLimiter(clock.now);
    block(limiter, "a", "admin");
    clock.advance(MINUTE);
    failFromIps(limiter, "later.", 4_999);
    expect(limiter.size()).toBe(10_000);

    fail(limiter, "new", "u");

    expect(limiter.size()).toBe(10_000);
    expect(isBlocked(limiter, "a", "admin")).toBe(false);
    for (let i = 0; i < IP_USERNAME_LIMIT - 1; i++) {
      fail(limiter, "later.4998", "u");
    }
    expect(isBlocked(limiter, "later.4998", "u")).toBe(true);
  });

  it("removes expired entries regularly, even when not full", () => {
    const clock = createClock();
    const limiter = createLoginLimiter(clock.now);
    failFromIps(limiter, "old.", 100);

    clock.advance(15 * MINUTE);
    fail(limiter, "new", "u");

    expect(limiter.size()).toBe(2);
  });

  it("blocks while logins in progress fill the limit, until one ends", () => {
    const clock = createClock();
    const limiter = createLoginLimiter(clock.now);
    const pending = Array.from({ length: IP_USERNAME_LIMIT }, () => {
      const attempt = limiter.attempt("a", "admin");
      if (attempt.blocked) throw new Error("blocked too early");
      return attempt.pending;
    });

    expect(limiter.attempt("a", "admin")).toEqual({
      blocked: true,
      retryAfterSeconds: 1,
    });

    pending[0]!.release();
    expect(isBlocked(limiter, "a", "admin")).toBe(false);
    expect(limiter.size()).toBe(0);
  });

  it("caps reservations at 10,000 keys without evicting active ones", () => {
    const clock = createClock();
    const limiter = createLoginLimiter(clock.now);
    const reserve = (ip: string, username: string) => {
      const attempt = limiter.attempt(ip, username);
      if (attempt.blocked) throw new Error(`blocked: ${ip} ${username}`);
      return attempt.pending;
    };
    // Each reservation from a new IP holds two keys: IP + username and IP.
    const admin = Array.from({ length: IP_USERNAME_LIMIT }, () =>
      reserve("a", "admin"),
    );
    const others = Array.from({ length: 4_999 }, (_, i) =>
      reserve(`10.0.${i}`, "u"),
    );

    for (let i = 0; i < 1_000; i++) {
      expect(limiter.attempt(`new.${i}`, "u")).toEqual({
        blocked: true,
        retryAfterSeconds: 1,
      });
    }

    // The reservations of "a" are still active: they keep filling its limit.
    expect(isBlocked(limiter, "a", "admin")).toBe(true);
    admin[0]!.release();
    const replacement = reserve("a", "admin");
    expect(isBlocked(limiter, "a", "admin")).toBe(true);

    // Ending a reservation frees its keys for a new IP.
    others[0]!.release();
    expect(isBlocked(limiter, "new.0", "u")).toBe(false);

    // A reservation kept through the cap still counts its failure.
    for (const pending of [...admin, replacement]) pending.failed();
    expect(limiter.attempt("a", "admin")).toEqual({
      blocked: true,
      retryAfterSeconds: 900,
    });
  });
});
