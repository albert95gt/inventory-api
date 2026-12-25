import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Router } from "express";
import { eq } from "drizzle-orm";
import request from "supertest";
import { createApp, type AppOptions } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import { employees, sessions } from "../src/db/schema.js";
import { createAdmin } from "../src/employees/employees.js";
import { TEST_SCRYPT, createClock, createTestDb } from "./helpers.js";

const PASSWORD = "correct horse battery";
const JSON_TYPE = "application/json";
const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

describe("auth", () => {
  let db: Db;
  let clock: ReturnType<typeof createClock>;

  beforeEach(() => {
    db = createTestDb();
    clock = createClock();
  });

  afterEach(() => {
    if (db.$client.open) db.$client.close();
  });

  const app = (options: AppOptions = {}) =>
    createApp(db, {
      now: clock.now,
      scrypt: TEST_SCRYPT,
      cookieSecure: false,
      ...options,
    });

  const seedAdmin = (username = "admin") =>
    createAdmin(db, username, PASSWORD, { scrypt: TEST_SCRYPT });

  const login = (body: unknown, target: ReturnType<typeof app> = app()) =>
    request(target)
      .post("/auth/login")
      .set("Content-Type", JSON_TYPE)
      .send(JSON.stringify(body));

  const sessionCookie = (res: request.Response): string => {
    const cookies = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
    const cookie = cookies.find((c) => c.startsWith("session="));
    if (!cookie) throw new Error("no session cookie");
    return cookie;
  };

  const tokenOf = (res: request.Response): string =>
    sessionCookie(res).split(";")[0]!.slice("session=".length);

  describe("POST /auth/login", () => {
    it("returns the employee and sets the session cookie", async () => {
      const admin = await seedAdmin();

      const res = await login({ username: "admin", password: PASSWORD });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: admin.id,
        username: "admin",
        role: "admin",
      });
      const attributes = sessionCookie(res)
        .split(";")
        .map((part) => part.trim());
      expect(attributes[0]).toMatch(/^session=[A-Za-z0-9_-]{43}$/);
      expect(attributes).toEqual(
        expect.arrayContaining([
          "Max-Age=604800",
          "Path=/",
          "HttpOnly",
          "SameSite=Strict",
        ]),
      );
      expect(attributes).not.toContain("Secure");
    });

    it("sets Secure on the cookie when cookieSecure is on", async () => {
      await seedAdmin();

      const res = await login(
        { username: "admin", password: PASSWORD },
        app({ cookieSecure: true }),
      );

      expect(sessionCookie(res)).toMatch(/; Secure(;|$)/);
    });

    it("sets Secure on the cookie by default", async () => {
      await seedAdmin();

      const res = await login(
        { username: "admin", password: PASSWORD },
        createApp(db, { scrypt: TEST_SCRYPT }),
      );

      expect(sessionCookie(res)).toMatch(/; Secure(;|$)/);
    });

    it("stores the SHA-256 of the token, not the token", async () => {
      const admin = await seedAdmin();

      const res = await login({ username: "admin", password: PASSWORD });

      const token = tokenOf(res);
      const rows = db.select().from(sessions).all();
      expect(rows).toEqual([
        {
          id: createHash("sha256").update(token).digest("hex"),
          employeeId: admin.id,
          createdAt: clock.now(),
          expiresAt: new Date(clock.now().getTime() + SEVEN_DAYS),
        },
      ]);
    });

    it("accepts the username in any letter case", async () => {
      await seedAdmin();

      const res = await login({ username: "AdMiN", password: PASSWORD });

      expect(res.status).toBe(200);
      expect(res.body.username).toBe("admin");
    });

    it("returns the same 401 for a wrong password and an unknown username", async () => {
      await seedAdmin();

      const wrongPassword = await login({
        username: "admin",
        password: "wrong password 123",
      });
      const unknownUser = await login({
        username: "nobody",
        password: PASSWORD,
      });

      for (const res of [wrongPassword, unknownUser]) {
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ error: "invalid_credentials" });
        expect(res.headers["set-cookie"]).toBeUndefined();
      }
      expect(db.select().from(sessions).all()).toEqual([]);
    });

    it("returns 401, not 400, for a username that creation would reject", async () => {
      const res = await login({ username: "x!", password: PASSWORD });

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "invalid_credentials" });
    });
  });

  describe("POST /auth/login validation", () => {
    it.each([
      ["missing username", { password: PASSWORD }, "username"],
      ["missing password", { username: "admin" }, "password"],
      ["non-string username", { username: 42, password: PASSWORD }, "username"],
      [
        "non-string password",
        { username: "admin", password: ["x"] },
        "password",
      ],
      ["empty username", { username: "", password: PASSWORD }, "username"],
      ["empty password", { username: "admin", password: "" }, "password"],
      [
        "password over 128 characters",
        { username: "admin", password: "a".repeat(129) },
        "password",
      ],
      [
        "unknown field",
        { username: "admin", password: PASSWORD, role: "admin" },
        "role",
      ],
    ])("returns 400 for a %s", async (_label, body, field) => {
      await seedAdmin();

      const res = await login(body);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        error: "validation_failed",
        details: [{ field, message: expect.any(String) }],
      });
    });

    it("returns 400 when the body is not a JSON object", async () => {
      const res = await login(["admin", PASSWORD]);

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("validation_failed");
    });

    it("accepts a password of exactly 128 characters (then checks it)", async () => {
      await seedAdmin();

      const res = await login({ username: "admin", password: "a".repeat(128) });

      expect(res.status).toBe(401);
    });
  });

  const loginAsAdmin = async (target: ReturnType<typeof app>) => {
    const admin = await seedAdmin();
    const res = await login({ username: "admin", password: PASSWORD }, target);
    return { admin, cookie: `session=${tokenOf(res)}` };
  };

  describe("GET /auth/me", () => {
    it("returns the current employee", async () => {
      const target = app();
      const { admin, cookie } = await loginAsAdmin(target);

      const res = await request(target).get("/auth/me").set("Cookie", cookie);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: admin.id,
        username: "admin",
        role: "admin",
      });
    });

    it("returns 401 without a cookie", async () => {
      const res = await request(app()).get("/auth/me");

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthenticated" });
    });

    it("returns 401 for an unknown token", async () => {
      const res = await request(app())
        .get("/auth/me")
        .set("Cookie", "session=not-a-real-token");

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthenticated" });
    });
  });

  describe("POST /auth/logout", () => {
    const logout = (target: ReturnType<typeof app>, cookie?: string) => {
      const req = request(target)
        .post("/auth/logout")
        .set("Content-Type", JSON_TYPE);
      return cookie ? req.set("Cookie", cookie) : req;
    };

    it("returns 204, deletes the session and clears the cookie", async () => {
      const target = app();
      const { cookie } = await loginAsAdmin(target);

      const res = await logout(target, cookie);

      expect(res.status).toBe(204);
      expect(res.text).toBe("");
      const attributes = sessionCookie(res)
        .split(";")
        .map((part) => part.trim());
      expect(attributes[0]).toBe("session=");
      expect(attributes).toEqual(
        expect.arrayContaining([
          "Path=/",
          "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
          "HttpOnly",
          "SameSite=Strict",
        ]),
      );
      expect(db.select().from(sessions).all()).toEqual([]);
    });

    it("sets Secure on the cleared cookie when cookieSecure is on", async () => {
      const target = app({ cookieSecure: true });
      const { cookie } = await loginAsAdmin(target);

      const res = await logout(target, cookie);

      expect(sessionCookie(res)).toMatch(/; Secure(;|$)/);
    });

    it("makes the old token return 401", async () => {
      const target = app();
      const { cookie } = await loginAsAdmin(target);
      await logout(target, cookie);

      const res = await request(target).get("/auth/me").set("Cookie", cookie);

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthenticated" });
    });

    it("returns 401 without a session", async () => {
      const res = await logout(app());

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthenticated" });
    });

    it("deletes only the current session of an employee with several", async () => {
      const target = app();
      const { cookie: first } = await loginAsAdmin(target);
      const second = `session=${tokenOf(
        await login({ username: "admin", password: PASSWORD }, target),
      )}`;

      await logout(target, first);
      const res = await request(target).get("/auth/me").set("Cookie", second);

      expect(res.status).toBe(200);
      expect(res.body.username).toBe("admin");
      expect(db.select().from(sessions).all()).toHaveLength(1);
    });
  });

  describe("session lifetime", () => {
    it("works for up to 7 days, is not extended by use, and expires after", async () => {
      const target = app();
      const { cookie } = await loginAsAdmin(target);
      const me = () => request(target).get("/auth/me").set("Cookie", cookie);

      clock.advance(SEVEN_DAYS / 2);
      expect((await me()).status).toBe(200);
      clock.advance(SEVEN_DAYS / 2 - 1);
      expect((await me()).status).toBe(200);
      clock.advance(1);
      const expired = await me();

      expect(expired.status).toBe(401);
      expect(expired.body).toEqual({ error: "unauthenticated" });
    });

    it("a successful login deletes all expired sessions", async () => {
      await seedAdmin();
      await seedAdmin("second");
      const signIn = async (username: string) =>
        tokenOf(await login({ username, password: PASSWORD }));
      const hash = (token: string) =>
        createHash("sha256").update(token).digest("hex");

      await signIn("admin"); // expires at day 7
      await signIn("second"); // expires at day 7, another employee
      clock.advance(SEVEN_DAYS / 2);
      const live = await signIn("admin"); // expires at day 10.5
      clock.advance(SEVEN_DAYS / 2);
      const fresh = await signIn("admin"); // at day 7: the first two expire now

      const ids = db
        .select({ id: sessions.id })
        .from(sessions)
        .all()
        .map((row) => row.id);
      expect(ids.sort()).toEqual([hash(live), hash(fresh)].sort());
    });

    it("a failed login does not delete expired sessions", async () => {
      await seedAdmin();
      await login({ username: "admin", password: PASSWORD });
      clock.advance(SEVEN_DAYS);

      await login({ username: "admin", password: "wrong password 123" });

      expect(db.select().from(sessions).all()).toHaveLength(1);
    });
  });

  describe("authentication by default", () => {
    it("serves GET /health without a cookie", async () => {
      const res = await request(app()).get("/health");

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: "ok" });
    });

    it("protects a route mounted on the app returned by createApp", async () => {
      const target = app();
      const router = Router();
      router.get("/test-route", (_req, res) => {
        res.json({ ok: true });
      });
      target.use(router);

      const anonymous = await request(target).get("/test-route");
      const { cookie } = await loginAsAdmin(target);
      const signedIn = await request(target)
        .get("/test-route")
        .set("Cookie", cookie);

      expect(anonymous.status).toBe(401);
      expect(anonymous.body).toEqual({ error: "unauthenticated" });
      expect(signedIn.status).toBe(200);
    });

    it("returns 401 for an unknown route without a cookie", async () => {
      const res = await request(app()).get("/no-such-route");

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthenticated" });
    });

    it("rejects a session of a deactivated employee while the row still exists", async () => {
      const target = app();
      const { admin, cookie } = await loginAsAdmin(target);
      db.update(employees)
        .set({ deactivatedAt: clock.now() })
        .where(eq(employees.id, admin.id))
        .run();

      const res = await request(target).get("/auth/me").set("Cookie", cookie);

      expect(db.select().from(sessions).all()).toHaveLength(1);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthenticated" });
    });
  });

  describe("stored passwords", () => {
    it("are salted hashes that do not contain the password", async () => {
      await seedAdmin("first");
      await seedAdmin("second");

      const hashes = db
        .select({ hash: employees.passwordHash })
        .from(employees)
        .all()
        .map((row) => row.hash);

      expect(hashes).toHaveLength(2);
      expect(hashes[0]).not.toEqual(hashes[1]);
      for (const hash of hashes) {
        expect(hash).not.toContain(PASSWORD);
        expect(hash).toMatch(/^scrypt\$/);
      }
    });
  });
});
