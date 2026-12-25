import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp, type AppOptions } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import {
  createAdmin,
  createEmployee,
  deactivateEmployee,
} from "../src/employees/employees.js";
import { TEST_SCRYPT, createClock, createTestDb } from "./helpers.js";

const PASSWORD = "correct horse battery";
const WRONG = "wrong password 123";

describe("login rate limiting", () => {
  let db: Db;
  let clock: ReturnType<typeof createClock>;

  beforeEach(async () => {
    db = createTestDb();
    clock = createClock();
    await createAdmin(db, "admin", PASSWORD, { scrypt: TEST_SCRYPT });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (db.$client.open) db.$client.close();
  });

  // The limiter lives in the app, so each test reuses one app for all requests.
  const app = (options: AppOptions = {}) =>
    createApp(db, {
      now: clock.now,
      scrypt: TEST_SCRYPT,
      cookieSecure: false,
      ...options,
    });

  const login = (
    target: ReturnType<typeof app>,
    username: string,
    password: string,
    headers: Record<string, string> = {},
  ) =>
    request(target)
      .post("/auth/login")
      .set("Content-Type", "application/json")
      .set(headers)
      .send(JSON.stringify({ username, password }));

  const fail = async (
    target: ReturnType<typeof app>,
    times: number,
    username = "admin",
  ) => {
    for (let i = 0; i < times; i++) {
      const res = await login(target, username, WRONG);
      expect(res.status).toBe(401);
    }
  };

  it("blocks an IP + username after 5 failures, even with the correct password", async () => {
    const target = app();
    await fail(target, 5);

    const res = await login(target, "admin", PASSWORD);

    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: "too_many_attempts" });
    expect(res.headers["retry-after"]).toBe("900");
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("counts a deactivated employee's login with the correct password as a failure", async () => {
    const admin = (await login(app(), "admin", PASSWORD)).body as {
      id: number;
    };
    const keeper = await createEmployee(
      db,
      { username: "olena", password: PASSWORD, role: "keeper" },
      { scrypt: TEST_SCRYPT },
    );
    deactivateEmployee(db, admin.id, keeper.id, clock.now());
    const target = app();
    for (let i = 0; i < 5; i++) {
      const res = await login(target, "olena", PASSWORD);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "invalid_credentials" });
    }

    const res = await login(target, "olena", PASSWORD);

    expect(res.status).toBe(429);
  });

  it("does not let concurrent failed logins pass the limit", async () => {
    const target = app();

    const results = await Promise.all(
      Array.from({ length: 10 }, () => login(target, "admin", WRONG)),
    );

    const statuses = results.map((res) => res.status).sort();
    expect(statuses).toEqual([
      401, 401, 401, 401, 401, 429, 429, 429, 429, 429,
    ]);
  });

  it("does not count concurrent successful logins as failures", async () => {
    const target = app();
    for (let i = 0; i < 45; i++) await fail(target, 1, `user${i}`);

    const results = await Promise.all(
      Array.from({ length: 5 }, () => login(target, "admin", PASSWORD)),
    );
    expect(results.map((res) => res.status)).toEqual([200, 200, 200, 200, 200]);

    // 49 failures from this IP so far: one below the IP limit.
    for (let i = 45; i < 49; i++) await fail(target, 1, `user${i}`);
    const res = await login(target, "admin", PASSWORD);
    expect(res.status).toBe(200);
  });

  it("does not count a login that fails with a server error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const target = app();
    // Without the table the login query throws, so the handler returns 500.
    db.$client.exec("ALTER TABLE employees RENAME TO employees_hidden");
    for (let i = 0; i < 5; i++) {
      const res = await login(target, "admin", WRONG);
      expect(res.status).toBe(500);
    }
    db.$client.exec("ALTER TABLE employees_hidden RENAME TO employees");

    await fail(target, 5);
    const res = await login(target, "admin", PASSWORD);
    expect(res.status).toBe(429);
  });

  it("blocks an IP after 50 failures across different usernames", async () => {
    const target = app();
    for (let i = 0; i < 50; i++) await fail(target, 1, `user${i}`);

    const res = await login(target, "admin", PASSWORD);

    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: "too_many_attempts" });
    expect(res.headers["retry-after"]).toBe("900");
  });

  it("does not count successful logins towards the IP limit", async () => {
    const target = app();
    for (let i = 0; i < 49; i++) await fail(target, 1, `user${i}`);

    expect((await login(target, "admin", PASSWORD)).status).toBe(200);
    expect((await login(target, "admin", PASSWORD)).status).toBe(200);
  });

  it("allows logins again after the window ends", async () => {
    const target = app();
    await fail(target, 5);

    clock.advance(15 * 60 * 1000 - 1000);
    const blocked = await login(target, "admin", PASSWORD);
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBe("1");

    clock.advance(1000);
    const res = await login(target, "admin", PASSWORD);
    expect(res.status).toBe(200);
  });

  it("resets the IP + username counter after a successful login", async () => {
    const target = app();
    await fail(target, 4);
    expect((await login(target, "admin", PASSWORD)).status).toBe(200);

    await fail(target, 4);
    const res = await login(target, "admin", PASSWORD);

    expect(res.status).toBe(200);
  });

  it("counts failures for a username in any letter case together", async () => {
    const target = app();
    await fail(target, 5, "ADMIN");

    const res = await login(target, "admin", PASSWORD);

    expect(res.status).toBe(429);
  });

  it("ignores X-Forwarded-For by default", async () => {
    const target = app();
    for (let i = 0; i < 5; i++) {
      const res = await login(target, "admin", WRONG, {
        "X-Forwarded-For": `203.0.113.${i}`,
      });
      expect(res.status).toBe(401);
    }

    const res = await login(target, "admin", PASSWORD, {
      "X-Forwarded-For": "203.0.113.99",
    });

    expect(res.status).toBe(429);
  });

  it("uses X-Forwarded-For as the client IP when trustProxy is on", async () => {
    const target = app({ trustProxy: true });
    for (let i = 0; i < 5; i++) {
      const res = await login(target, "admin", WRONG, {
        "X-Forwarded-For": "203.0.113.1",
      });
      expect(res.status).toBe(401);
    }

    const res = await login(target, "admin", PASSWORD, {
      "X-Forwarded-For": "203.0.113.2",
    });

    expect(res.status).toBe(200);
  });
});
