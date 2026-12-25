import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import request from "supertest";
import { createApp } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import { employees, sessions } from "../src/db/schema.js";
import { createAdmin } from "../src/employees/employees.js";
import { TEST_SCRYPT, createClock, createTestDb } from "./helpers.js";

const PASSWORD = "correct horse battery";
const JSON_TYPE = "application/json";

describe("employees", () => {
  let db: Db;
  let clock: ReturnType<typeof createClock>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    db = createTestDb();
    clock = createClock();
    app = createApp(db, {
      now: clock.now,
      scrypt: TEST_SCRYPT,
      cookieSecure: false,
    });
  });

  afterEach(() => {
    if (db.$client.open) db.$client.close();
  });

  const loginAs = async (username: string, password = PASSWORD) => {
    const res = await request(app)
      .post("/auth/login")
      .set("Content-Type", JSON_TYPE)
      .send(JSON.stringify({ username, password }));
    expect(res.status).toBe(200);
    const cookies = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
    const cookie = cookies.find((c) => c.startsWith("session="));
    if (!cookie) throw new Error("no session cookie");
    return cookie.split(";")[0]!;
  };

  const loginAdmin = async () => {
    await createAdmin(db, "admin", PASSWORD, {
      scrypt: TEST_SCRYPT,
      now: clock.now,
    });
    return loginAs("admin");
  };

  const postEmployee = (body: unknown, cookie?: string) => {
    const req = request(app).post("/employees").set("Content-Type", JSON_TYPE);
    if (cookie) req.set("Cookie", cookie);
    return req.send(JSON.stringify(body));
  };

  describe("POST /employees", () => {
    it("lets an admin create a keeper", async () => {
      const cookie = await loginAdmin();

      const res = await postEmployee(
        { username: "olena", password: PASSWORD, role: "keeper" },
        cookie,
      );

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(Number),
        username: "olena",
        role: "keeper",
        createdAt: "2026-01-01T00:00:00.000Z",
        deactivatedAt: null,
      });
    });

    it("lets an admin create another admin", async () => {
      const cookie = await loginAdmin();

      const res = await postEmployee(
        { username: "maria", password: PASSWORD, role: "admin" },
        cookie,
      );

      expect(res.status).toBe(201);
      expect(res.body.role).toBe("admin");
    });

    it("stores and returns the username in lowercase", async () => {
      const cookie = await loginAdmin();

      const res = await postEmployee(
        { username: "Olena", password: PASSWORD, role: "keeper" },
        cookie,
      );

      expect(res.status).toBe(201);
      expect(res.body.username).toBe("olena");
      const list = await request(app).get("/employees").set("Cookie", cookie);
      expect(list.body.map((e: { username: string }) => e.username)).toEqual([
        "admin",
        "olena",
      ]);
    });

    it.each([
      ["the same letter case", "olena"],
      ["a different letter case", "OLENA"],
    ])("returns 409 for a taken username in %s", async (_case, username) => {
      const cookie = await loginAdmin();
      await postEmployee(
        { username: "olena", password: PASSWORD, role: "keeper" },
        cookie,
      );

      const res = await postEmployee(
        { username, password: PASSWORD, role: "keeper" },
        cookie,
      );

      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: "username_taken" });
    });

    it("returns 409 when SQLite rejects a username the check did not see", async () => {
      const cookie = await loginAdmin();
      // Stands in for a concurrent writer: inserts the same username between
      // the taken-username check and the insert. The trigger does not fire
      // again for its own insert (SQLite recursive triggers are off).
      db.$client.exec(`
        CREATE TRIGGER take_username BEFORE INSERT ON employees
        BEGIN
          INSERT INTO employees (username, password_hash, role, created_at)
          VALUES (NEW.username, 'x', 'keeper', 0);
        END;
      `);

      const res = await postEmployee(
        { username: "olena", password: PASSWORD, role: "keeper" },
        cookie,
      );

      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: "username_taken" });
    });

    describe("validation", () => {
      const valid = { username: "olena", password: PASSWORD, role: "keeper" };

      it.each([
        ["username of 3 characters", { username: "abc" }],
        ["username of 32 characters", { username: "a".repeat(32) }],
        ["username with a-z, 0-9, '.', '_', '-'", { username: "a.b_c-19" }],
        ["password of 12 characters", { password: "a".repeat(12) }],
        ["password of 128 characters", { password: "a".repeat(128) }],
        ["role admin", { role: "admin" }],
      ])("accepts a %s", async (_case, override) => {
        const cookie = await loginAdmin();

        const res = await postEmployee({ ...valid, ...override }, cookie);

        expect(res.status).toBe(201);
      });

      it.each([
        ["username of 2 characters", { username: "ab" }, "username"],
        ["username of 33 characters", { username: "a".repeat(33) }, "username"],
        ["username with a space", { username: "ole na" }, "username"],
        ["username with '@'", { username: "olena@shop" }, "username"],
        ["username with a non-ASCII letter", { username: "олена" }, "username"],
        ["untrimmed username", { username: " olena" }, "username"],
        ["missing username", { username: undefined }, "username"],
        ["non-string username", { username: 123 }, "username"],
        ["password of 11 characters", { password: "a".repeat(11) }, "password"],
        [
          "password of 129 characters",
          { password: "a".repeat(129) },
          "password",
        ],
        ["missing password", { password: undefined }, "password"],
        ["non-string password", { password: ["a".repeat(12)] }, "password"],
        ["role other than admin or keeper", { role: "owner" }, "role"],
        ["role in a different letter case", { role: "Admin" }, "role"],
        ["missing role", { role: undefined }, "role"],
        ["unknown field", { isAdmin: true }, "isAdmin"],
      ])("rejects a %s with 400", async (_case, override, field) => {
        const cookie = await loginAdmin();

        const res = await postEmployee({ ...valid, ...override }, cookie);

        expect(res.status).toBe(400);
        expect(res.body).toEqual({
          error: "validation_failed",
          details: [{ field, message: expect.any(String) }],
        });
      });

      it("rejects a body that is not an object with 400", async () => {
        const cookie = await loginAdmin();

        const res = await postEmployee([valid], cookie);

        expect(res.status).toBe(400);
        expect(res.body.error).toBe("validation_failed");
      });

      it("does not trim the password", async () => {
        const cookie = await loginAdmin();
        // 10 characters plus 2 spaces: 12 only when the spaces count.
        const password = " abcdefghij ";

        const res = await postEmployee({ ...valid, password }, cookie);

        expect(res.status).toBe(201);
        await loginAs("olena", password);
        const trimmed = await request(app)
          .post("/auth/login")
          .set("Content-Type", JSON_TYPE)
          .send(JSON.stringify({ username: "olena", password: "abcdefghij" }));
        expect(trimmed.status).toBe(401);
      });
    });

    it("refuses a keeper with 403", async () => {
      const admin = await loginAdmin();
      await postEmployee(
        { username: "olena", password: PASSWORD, role: "keeper" },
        admin,
      );
      const keeper = await loginAs("olena");

      const res = await postEmployee(
        { username: "petro", password: PASSWORD, role: "keeper" },
        keeper,
      );

      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: "forbidden" });
    });

    it("refuses a request without a session with 401", async () => {
      const res = await postEmployee({
        username: "petro",
        password: PASSWORD,
        role: "keeper",
      });

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthenticated" });
    });
  });

  describe("GET /employees", () => {
    const getEmployees = (cookie: string) =>
      request(app).get("/employees").set("Cookie", cookie);

    it("lists all employees for an admin, deactivated ones included", async () => {
      const cookie = await loginAdmin();
      clock.advance(60_000);
      const created = await postEmployee(
        { username: "olena", password: PASSWORD, role: "keeper" },
        cookie,
      );
      // Sets the state directly to control the deactivation time.
      db.update(employees)
        .set({ deactivatedAt: new Date("2026-02-01T12:00:00.000Z") })
        .where(eq(employees.id, created.body.id))
        .run();

      const res = await getEmployees(cookie);

      expect(res.status).toBe(200);
      expect(res.body).toEqual([
        {
          id: expect.any(Number),
          username: "admin",
          role: "admin",
          createdAt: "2026-01-01T00:00:00.000Z",
          deactivatedAt: null,
        },
        {
          id: created.body.id,
          username: "olena",
          role: "keeper",
          createdAt: "2026-01-01T00:01:00.000Z",
          deactivatedAt: "2026-02-01T12:00:00.000Z",
        },
      ]);
    });

    it("refuses a keeper with 403", async () => {
      const admin = await loginAdmin();
      await postEmployee(
        { username: "olena", password: PASSWORD, role: "keeper" },
        admin,
      );
      const keeper = await loginAs("olena");

      const res = await getEmployees(keeper);

      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: "forbidden" });
    });

    it("refuses a request without a session with 401", async () => {
      const res = await request(app).get("/employees");

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthenticated" });
    });
  });

  const postAction = (path: string, cookie?: string) => {
    const req = request(app).post(path).set("Content-Type", JSON_TYPE);
    if (cookie) req.set("Cookie", cookie);
    return req;
  };

  const createKeeper = async (admin: string, username = "olena") => {
    const res = await postEmployee(
      { username, password: PASSWORD, role: "keeper" },
      admin,
    );
    expect(res.status).toBe(201);
    return res.body.id as number;
  };

  const tryLogin = (username: string, password = PASSWORD) =>
    request(app)
      .post("/auth/login")
      .set("Content-Type", JSON_TYPE)
      .send(JSON.stringify({ username, password }));

  it.each(["deactivate", "reactivate"])(
    "returns 415 for a %s POST without Content-Type",
    async (action) => {
      const admin = await loginAdmin();
      const keeperId = await createKeeper(admin);

      const res = await request(app)
        .post(`/employees/${keeperId}/${action}`)
        .set("Cookie", admin);

      expect(res.status).toBe(415);
      expect(res.body).toEqual({ error: "unsupported_media_type" });
    },
  );

  describe("POST /employees/:id/deactivate", () => {
    it("signs the employee out everywhere and stops them from logging in", async () => {
      const admin = await loginAdmin();
      const keeperId = await createKeeper(admin);
      const phone = await loginAs("olena");
      const laptop = await loginAs("olena");

      const res = await postAction(`/employees/${keeperId}/deactivate`, admin);

      expect(res.status).toBe(204);
      expect(
        db
          .select()
          .from(sessions)
          .where(eq(sessions.employeeId, keeperId))
          .all(),
      ).toEqual([]);
      for (const cookie of [phone, laptop]) {
        const me = await request(app).get("/auth/me").set("Cookie", cookie);
        expect(me.status).toBe(401);
      }
      const login = await tryLogin("olena");
      expect(login.status).toBe(401);
      expect(login.body).toEqual({ error: "invalid_credentials" });
    });

    it("shows deactivatedAt in the list and keeps it when repeated", async () => {
      const admin = await loginAdmin();
      const keeperId = await createKeeper(admin);
      clock.advance(60_000);
      const first = await postAction(
        `/employees/${keeperId}/deactivate`,
        admin,
      );
      clock.advance(60_000);

      const second = await postAction(
        `/employees/${keeperId}/deactivate`,
        admin,
      );

      expect(first.status).toBe(204);
      expect(second.status).toBe(204);
      const list = await request(app).get("/employees").set("Cookie", admin);
      const keeper = list.body.find((e: { id: number }) => e.id === keeperId);
      expect(keeper.deactivatedAt).toBe("2026-01-01T00:01:00.000Z");
    });

    it("refuses a keeper with 403", async () => {
      const admin = await loginAdmin();
      await createKeeper(admin);
      const otherId = await createKeeper(admin, "petro");
      const keeper = await loginAs("olena");

      const res = await postAction(`/employees/${otherId}/deactivate`, keeper);

      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: "forbidden" });
      await loginAs("petro");
    });

    it("refuses a request without a session with 401", async () => {
      const admin = await loginAdmin();
      const keeperId = await createKeeper(admin);

      const res = await postAction(`/employees/${keeperId}/deactivate`);

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthenticated" });
      await loginAs("olena");
    });

    it("refuses an admin who deactivates themselves with 409", async () => {
      const admin = await loginAdmin();
      const me = await request(app).get("/auth/me").set("Cookie", admin);

      const res = await postAction(
        `/employees/${me.body.id}/deactivate`,
        admin,
      );

      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: "cannot_deactivate_self" });
      const after = await request(app).get("/auth/me").set("Cookie", admin);
      expect(after.status).toBe(200);
    });

    it("returns 404 for an unknown id", async () => {
      const admin = await loginAdmin();

      const res = await postAction("/employees/999999/deactivate", admin);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "not_found" });
    });

    it.each([
      ["a non-numeric id", "abc"],
      ["a zero id", "0"],
      ["a negative id", "-1"],
      ["a fractional id", "1.5"],
      ["an unsafe id", "9007199254740992"],
      ["an id in exponent notation", "1e3"],
    ])("rejects %s with 400", async (_case, id) => {
      const admin = await loginAdmin();

      const res = await postAction(`/employees/${id}/deactivate`, admin);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        error: "validation_failed",
        details: [{ field: "id", message: expect.any(String) }],
      });
    });
  });

  describe("POST /employees/:id/reactivate", () => {
    it("lets the employee log in again without bringing old sessions back", async () => {
      const admin = await loginAdmin();
      const keeperId = await createKeeper(admin);
      const old = await loginAs("olena");
      await postAction(`/employees/${keeperId}/deactivate`, admin);

      const res = await postAction(`/employees/${keeperId}/reactivate`, admin);

      expect(res.status).toBe(204);
      const login = await tryLogin("olena");
      expect(login.status).toBe(200);
      const me = await request(app).get("/auth/me").set("Cookie", old);
      expect(me.status).toBe(401);
      const list = await request(app).get("/employees").set("Cookie", admin);
      const keeper = list.body.find((e: { id: number }) => e.id === keeperId);
      expect(keeper.deactivatedAt).toBeNull();
    });

    it("returns 204 for an active employee", async () => {
      const admin = await loginAdmin();
      const keeperId = await createKeeper(admin);

      const res = await postAction(`/employees/${keeperId}/reactivate`, admin);

      expect(res.status).toBe(204);
      await loginAs("olena");
    });

    it("returns 404 for an unknown id", async () => {
      const admin = await loginAdmin();

      const res = await postAction("/employees/999999/reactivate", admin);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "not_found" });
    });

    it.each([
      ["a non-numeric id", "abc"],
      ["an unsafe id", "9007199254740992"],
    ])("rejects %s with 400", async (_case, id) => {
      const admin = await loginAdmin();

      const res = await postAction(`/employees/${id}/reactivate`, admin);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        error: "validation_failed",
        details: [{ field: "id", message: expect.any(String) }],
      });
    });

    it("refuses a keeper with 403", async () => {
      const admin = await loginAdmin();
      await createKeeper(admin);
      const otherId = await createKeeper(admin, "petro");
      await postAction(`/employees/${otherId}/deactivate`, admin);
      const keeper = await loginAs("olena");

      const res = await postAction(`/employees/${otherId}/reactivate`, keeper);

      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: "forbidden" });
      expect((await tryLogin("petro")).status).toBe(401);
    });

    it("refuses a request without a session with 401", async () => {
      const admin = await loginAdmin();
      const keeperId = await createKeeper(admin);
      await postAction(`/employees/${keeperId}/deactivate`, admin);

      const res = await postAction(`/employees/${keeperId}/reactivate`);

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthenticated" });
      expect((await tryLogin("olena")).status).toBe(401);
    });
  });
});
