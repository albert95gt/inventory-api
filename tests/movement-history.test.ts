import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import { createAdmin, createEmployee } from "../src/employees/employees.js";
import { TEST_SCRYPT, createClock, createTestDb } from "./helpers.js";

const PASSWORD = "correct horse battery";
const JSON_TYPE = "application/json";

describe("movement history", () => {
  let db: Db;
  let clock: ReturnType<typeof createClock>;
  let app: ReturnType<typeof createApp>;
  let admin: { id: number; username: string; cookie: string };
  let keeper: { id: number; username: string; cookie: string };

  beforeEach(async () => {
    db = createTestDb();
    clock = createClock();
    app = createApp(db, {
      now: clock.now,
      scrypt: TEST_SCRYPT,
      cookieSecure: false,
    });
    const options = { scrypt: TEST_SCRYPT, now: clock.now };
    const { id: adminId } = await createAdmin(db, "admin", PASSWORD, options);
    const { id: keeperId } = await createEmployee(
      db,
      { username: "olena", password: PASSWORD, role: "keeper" },
      options,
    );
    admin = {
      id: adminId,
      username: "admin",
      cookie: await loginAs("admin"),
    };
    keeper = {
      id: keeperId,
      username: "olena",
      cookie: await loginAs("olena"),
    };
  });

  afterEach(() => {
    if (db.$client.open) db.$client.close();
  });

  const loginAs = async (username: string) => {
    const res = await request(app)
      .post("/auth/login")
      .set("Content-Type", JSON_TYPE)
      .send(JSON.stringify({ username, password: PASSWORD }));
    expect(res.status).toBe(200);
    const cookies = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
    const cookie = cookies.find((c) => c.startsWith("session="));
    if (!cookie) throw new Error("no session cookie");
    return cookie.split(";")[0]!;
  };

  const post = (path: string, body: unknown, cookie?: string) => {
    const req = request(app).post(path).set("Content-Type", JSON_TYPE);
    if (cookie) req.set("Cookie", cookie);
    return req.send(JSON.stringify(body));
  };

  const createProduct = async (override: object = {}): Promise<number> => {
    const res = await post(
      "/products",
      { name: "Blue mug", sku: "MUG-1", reorderPoint: 5, ...override },
      admin.cookie,
    );
    expect(res.status).toBe(201);
    return res.body.id;
  };

  const recordReceipt = async (
    productId: number,
    body: object,
    cookie = keeper.cookie,
  ) => {
    const res = await post(`/products/${productId}/receipts`, body, cookie);
    expect(res.status).toBe(201);
    return res.body;
  };

  const getMovements = (productId: number | string, cookie?: string) => {
    const req = request(app).get(`/products/${productId}/movements`);
    if (cookie) req.set("Cookie", cookie);
    return req;
  };

  it("shows an admin and a keeper every movement of one product, oldest first", async () => {
    const mug = await createProduct({ sku: "A-1" });
    const plate = await createProduct({ sku: "B-2" });
    const first = await recordReceipt(
      mug,
      { quantity: 3, note: "Invoice 42" },
      admin.cookie,
    );
    clock.advance(1000);
    await recordReceipt(plate, { quantity: 10 });
    clock.advance(1000);
    const second = await recordReceipt(mug, { quantity: 4 });

    for (const { cookie } of [admin, keeper]) {
      const res = await getMovements(mug, cookie);

      expect(res.status).toBe(200);
      expect(res.body).toEqual([
        {
          id: first.id,
          productId: mug,
          kind: "receipt",
          direction: null,
          quantity: 3,
          note: "Invoice 42",
          reason: null,
          correctsMovementId: null,
          recordedAt: "2026-01-01T00:00:00.000Z",
          recordedBy: { id: admin.id, username: "admin" },
          stockLevelAfter: 3,
        },
        {
          id: second.id,
          productId: mug,
          kind: "receipt",
          direction: null,
          quantity: 4,
          note: null,
          reason: null,
          correctsMovementId: null,
          recordedAt: "2026-01-01T00:00:02.000Z",
          recordedBy: { id: keeper.id, username: "olena" },
          stockLevelAfter: 7,
        },
      ]);
    }
  });

  it("returns 404 for an unknown product", async () => {
    const res = await getMovements(999999, keeper.cookie);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_found" });
  });

  it("returns an empty list for a product without movements", async () => {
    const productId = await createProduct();

    const res = await getMovements(productId, keeper.cookie);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it("refuses a request without a session with 401", async () => {
    const productId = await createProduct();

    const res = await getMovements(productId);

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "unauthenticated" });
  });

  it.each([
    ["a non-numeric id", "abc"],
    ["an unsafe id", "9007199254740992"],
  ])("rejects %s with 400", async (_case, id) => {
    const res = await getMovements(id, keeper.cookie);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: "validation_failed",
      details: [{ field: "id", message: expect.any(String) }],
    });
  });

  it("orders movements recorded at the same time by id", async () => {
    const productId = await createProduct();
    const first = await recordReceipt(productId, { quantity: 5 });
    const second = await recordReceipt(productId, { quantity: 2 });
    const third = await recordReceipt(productId, { quantity: 9 });

    const { body } = await getMovements(productId, keeper.cookie);

    expect(first.id).toBeLessThan(second.id);
    expect(second.id).toBeLessThan(third.id);
    expect(body).toEqual([
      expect.objectContaining({ id: first.id, stockLevelAfter: 5 }),
      expect.objectContaining({ id: second.id, stockLevelAfter: 7 }),
      expect.objectContaining({ id: third.id, stockLevelAfter: 16 }),
    ]);
    expect(body[1].recordedAt).toBe(body[0].recordedAt);
    expect(body[2].recordedAt).toBe(body[0].recordedAt);
  });

  it("keeps the recording order when the clock goes back", async () => {
    const productId = await createProduct();
    clock.advance(60_000);
    const first = await recordReceipt(productId, { quantity: 5 });
    clock.advance(-30_000);
    const second = await recordReceipt(productId, { quantity: 2 });

    const { body } = await getMovements(productId, keeper.cookie);

    expect(first.id).toBeLessThan(second.id);
    expect(body).toEqual([
      expect.objectContaining({ id: first.id, stockLevelAfter: 5 }),
      expect.objectContaining({ id: second.id, stockLevelAfter: 7 }),
    ]);
    expect(Date.parse(body[1].recordedAt)).toBeLessThan(
      Date.parse(body[0].recordedAt),
    );
  });

  it("still names an employee who was deactivated later", async () => {
    const productId = await createProduct();
    await recordReceipt(productId, { quantity: 3 });
    const deactivated = await post(
      `/employees/${keeper.id}/deactivate`,
      {},
      admin.cookie,
    );
    expect(deactivated.status).toBe(204);

    const { body } = await getMovements(productId, admin.cookie);

    expect(body).toEqual([
      expect.objectContaining({
        recordedBy: { id: keeper.id, username: "olena" },
      }),
    ]);
  });

  it.each(["patch", "delete"] as const)(
    "has no route to %s a movement",
    async (method) => {
      const productId = await createProduct();
      const { id } = await recordReceipt(productId, { quantity: 3 });
      const send = (path: string) =>
        request(app)
          [method](path)
          .set("Cookie", admin.cookie)
          .set("Content-Type", JSON_TYPE)
          .send(JSON.stringify({ quantity: 1 }));

      const unknown = await send("/no-such-route");
      expect(unknown.status).toBe(404);
      for (const path of [
        `/products/${productId}/movements/${id}`,
        `/movements/${id}`,
      ]) {
        const res = await send(path);

        expect(res.status).toBe(unknown.status);
        expect(res.type).toBe(unknown.type);
        // The default 404 page repeats the requested path.
        expect(res.text).toBe(unknown.text.replace("/no-such-route", path));
      }
      const { body } = await getMovements(productId, admin.cookie);
      expect(body).toEqual([expect.objectContaining({ id, quantity: 3 })]);
    },
  );
});
