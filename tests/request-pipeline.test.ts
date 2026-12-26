import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "express";
import request from "supertest";
import { createApp } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import {
  ActorNotAllowedError,
  createAdmin,
} from "../src/employees/employees.js";
import { errorHandler } from "../src/http/errors.js";
import { ActorSessionEndedError } from "../src/stock/actor.js";
import { TEST_SCRYPT, createClock, createTestDb } from "./helpers.js";

const PASSWORD = "correct horse battery";
const UNSUPPORTED = { error: "unsupported_media_type" };

describe("request pipeline", () => {
  let db: Db;

  beforeEach(() => {
    db = createTestDb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (db.$client.open) db.$client.close();
  });

  const app = () => {
    const target = createApp(db, {
      now: createClock().now,
      scrypt: TEST_SCRYPT,
      cookieSecure: false,
    });
    const router = Router();
    router.put("/test-route", (_req, res) => res.json({ ok: true }));
    router.patch("/test-route", (_req, res) => res.json({ ok: true }));
    router.delete("/test-route", (_req, res) => res.json({ ok: true }));
    router.post("/test-route", (_req, res) => res.json({ ok: true }));
    target.use(router);
    return target;
  };

  const signIn = async (target: ReturnType<typeof app>) => {
    await createAdmin(db, "admin", PASSWORD, { scrypt: TEST_SCRYPT });
    const res = await request(target)
      .post("/auth/login")
      .set("Content-Type", "application/json")
      .send({ username: "admin", password: PASSWORD });
    const cookies = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
    return cookies[0]!.split(";")[0]!;
  };

  describe("Content-Type check", () => {
    it.each([
      ["text/plain", "text/plain", "x"],
      ["form-urlencoded", "application/x-www-form-urlencoded", "a=b"],
    ])("returns 415 for a login sent as %s", async (_label, type, body) => {
      const res = await request(app())
        .post("/auth/login")
        .set("Content-Type", type)
        .send(body);

      expect(res.status).toBe(415);
      expect(res.body).toEqual(UNSUPPORTED);
    });

    it("returns 415 for a body-less POST without Content-Type", async () => {
      const res = await request(app()).post("/auth/login");

      expect(res.status).toBe(415);
      expect(res.body).toEqual(UNSUPPORTED);
    });

    it("returns 415 for a logout without Content-Type and keeps the session", async () => {
      const target = app();
      const cookie = await signIn(target);

      const res = await request(target)
        .post("/auth/logout")
        .set("Cookie", cookie);

      expect(res.status).toBe(415);
      expect(res.body).toEqual(UNSUPPORTED);
      const me = await request(target).get("/auth/me").set("Cookie", cookie);
      expect(me.status).toBe(200);
    });

    it("returns 415 on a protected route even with a valid session", async () => {
      const target = app();
      const cookie = await signIn(target);

      const res = await request(target)
        .post("/test-route")
        .set("Cookie", cookie)
        .set("Content-Type", "text/plain")
        .send("x");

      expect(res.status).toBe(415);
      expect(res.body).toEqual(UNSUPPORTED);
    });

    it.each(["put", "patch", "delete"] as const)(
      "returns 415 for %s without application/json",
      async (method) => {
        const target = app();
        const cookie = await signIn(target);

        const res = await request(target)
          [method]("/test-route")
          .set("Cookie", cookie);

        expect(res.status).toBe(415);
        expect(res.body).toEqual(UNSUPPORTED);
      },
    );

    it("accepts a body-less request with application/json", async () => {
      const target = app();
      const cookie = await signIn(target);

      const res = await request(target)
        .delete("/test-route")
        .set("Cookie", cookie)
        .set("Content-Type", "application/json");

      expect(res.status).toBe(200);
    });

    it("accepts application/json with a charset parameter", async () => {
      const target = app();
      const cookie = await signIn(target);

      const res = await request(target)
        .post("/test-route")
        .set("Cookie", cookie)
        .set("Content-Type", "application/json; charset=utf-8")
        .send("{}");

      expect(res.status).toBe(200);
    });

    it("lets GET requests through without a Content-Type", async () => {
      const target = app();
      const cookie = await signIn(target);

      const res = await request(target).get("/auth/me").set("Cookie", cookie);

      expect(res.status).toBe(200);
    });

    it("returns 415, not 401, for a wrong Content-Type without a session", async () => {
      const res = await request(app())
        .post("/test-route")
        .set("Content-Type", "text/plain")
        .send("x");

      expect(res.status).toBe(415);
      expect(res.body).toEqual(UNSUPPORTED);
    });
  });

  describe("JSON parsing", () => {
    it("returns 400 invalid_json for malformed JSON", async () => {
      const res = await request(app())
        .post("/auth/login")
        .set("Content-Type", "application/json")
        .send('{"username": "admin",');

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "invalid_json" });
    });

    it("returns 413 for a body over the parser limit", async () => {
      const res = await request(app())
        .post("/auth/login")
        .set("Content-Type", "application/json")
        .send(JSON.stringify({ username: "a".repeat(200_000) }));

      expect(res.status).toBe(413);
      expect(res.body).toEqual({ error: "payload_too_large" });
    });

    it("returns 415 for an unsupported charset", async () => {
      const res = await request(app())
        .post("/auth/login")
        .set("Content-Type", "application/json; charset=latin1")
        .send("{}");

      expect(res.status).toBe(415);
      expect(res.body).toEqual(UNSUPPORTED);
    });
  });

  // In one process a request cannot lose access between `requireAuth` and the
  // write transaction, so a test route raises the errors.
  describe("access lost during a request", () => {
    it.each([
      [
        "ActorSessionEndedError",
        new ActorSessionEndedError(1),
        401,
        "unauthenticated",
      ],
      ["ActorNotAllowedError", new ActorNotAllowedError(1), 403, "forbidden"],
    ])("maps %s to its response", async (_name, error, status, code) => {
      const target = app();
      target.get("/raise", () => {
        throw error;
      });
      // The handler inside createApp comes before this route.
      target.use(errorHandler);
      const cookie = await signIn(target);

      const res = await request(target).get("/raise").set("Cookie", cookie);

      expect(res.status).toBe(status);
      expect(res.body).toEqual({ error: code });
    });
  });

  describe("unexpected errors", () => {
    it("returns 500 internal_error without a stack trace", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const target = app();
      // Login queries the database; a closed database makes the handler throw.
      db.$client.close();

      const res = await request(target)
        .post("/auth/login")
        .set("Content-Type", "application/json")
        .send({ username: "admin", password: PASSWORD });

      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: "internal_error" });
      expect(res.text).not.toMatch(/at .+\.(ts|js)/);
    });
  });
});
