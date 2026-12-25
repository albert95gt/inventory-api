import { afterEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createDb, type Db } from "../src/db/client.js";

describe("GET /health", () => {
  let db: Db;

  afterEach(() => {
    if (db.$client.open) db.$client.close();
  });

  it("returns 200 and status ok when the database is reachable", async () => {
    db = createDb(":memory:");

    const res = await request(createApp(db)).get("/health");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("returns 503 and status error when the database is unavailable", async () => {
    db = createDb(":memory:");
    db.$client.close();

    const res = await request(createApp(db)).get("/health");

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: "error" });
  });
});
