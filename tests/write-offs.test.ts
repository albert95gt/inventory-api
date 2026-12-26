import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import { createAdmin, createEmployee } from "../src/employees/employees.js";
import { TEST_SCRYPT, createClock, createTestDb } from "./helpers.js";

const PASSWORD = "correct horse battery";
const JSON_TYPE = "application/json";

describe("write-offs", () => {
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

  /** A product whose stock level comes from one receipt; none for 0. */
  const createStockedProduct = async (stockLevel: number, sku = "MUG-1") => {
    const productId = await createProduct({ sku });
    if (stockLevel > 0) {
      const res = await post(
        `/products/${productId}/receipts`,
        { quantity: stockLevel },
        admin.cookie,
      );
      expect(res.status).toBe(201);
    }
    return productId;
  };

  const postWriteOff = (
    productId: number | string,
    body: unknown,
    cookie?: string,
  ) => post(`/products/${productId}/write-offs`, body, cookie);

  const getMovements = async (productId: number) => {
    const res = await request(app)
      .get(`/products/${productId}/movements`)
      .set("Cookie", admin.cookie);
    expect(res.status).toBe(200);
    return res.body;
  };

  const getProduct = async (productId: number) => {
    const res = await request(app)
      .get(`/products/${productId}`)
      .set("Cookie", admin.cookie);
    expect(res.status).toBe(200);
    return res.body;
  };

  it("lets an admin and a keeper record a write-off", async () => {
    for (const [sku, employee] of [
      ["A-1", admin],
      ["B-2", keeper],
    ] as const) {
      const productId = await createStockedProduct(10, sku);

      const res = await postWriteOff(
        productId,
        { quantity: 3, note: "  Broken " },
        employee.cookie,
      );

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(Number),
        productId,
        kind: "write_off",
        direction: null,
        quantity: 3,
        note: "Broken",
        reason: null,
        correctsMovementId: null,
        recordedAt: "2026-01-01T00:00:00.000Z",
        recordedBy: { id: employee.id, username: employee.username },
        stockLevelAfter: 7,
      });
      expect((await getProduct(productId)).stockLevel).toBe(7);
      expect((await getMovements(productId)).at(-1)).toEqual(res.body);
    }
  });

  it("lets a write-off take exactly the stock level", async () => {
    const productId = await createStockedProduct(10);

    const res = await postWriteOff(productId, { quantity: 10 }, keeper.cookie);

    expect(res.status).toBe(201);
    expect(res.body.stockLevelAfter).toBe(0);
    expect((await getProduct(productId)).stockLevel).toBe(0);
  });

  it.each([
    ["one piece more than the stock level", 10, 11],
    ["anything from a stock level of 0", 0, 1],
  ])("refuses to take %s with 409", async (_case, stockLevel, quantity) => {
    const productId = await createStockedProduct(stockLevel);
    const before = await getMovements(productId);

    const res = await postWriteOff(productId, { quantity }, keeper.cookie);

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "insufficient_stock" });
    expect(await getMovements(productId)).toEqual(before);
    expect((await getProduct(productId)).stockLevel).toBe(stockLevel);
  });

  it.each([1, 1_000_000])("accepts a quantity of %i", async (quantity) => {
    const productId = await createStockedProduct(1_000_000);

    const res = await postWriteOff(productId, { quantity }, keeper.cookie);

    expect(res.status).toBe(201);
    expect(res.body.quantity).toBe(quantity);
  });

  it("lets only the write-offs that fit pass when several arrive at once", async () => {
    const productId = await createStockedProduct(10);

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        postWriteOff(productId, { quantity: 3 }, keeper.cookie),
      ),
    );

    const passed = responses.filter((res) => res.status === 201);
    const refused = responses.filter((res) => res.status === 409);
    expect(passed).toHaveLength(3);
    expect(refused.map((res) => res.body)).toEqual([
      { error: "insufficient_stock" },
      { error: "insufficient_stock" },
    ]);
    expect((await getProduct(productId)).stockLevel).toBe(1);
    const levels = (await getMovements(productId)).map(
      (movement: { stockLevelAfter: number }) => movement.stockLevelAfter,
    );
    expect(levels).toEqual([10, 7, 4, 1]);
  });

  it("refuses a request without a session with 401, also with an invalid body", async () => {
    const productId = await createStockedProduct(10);

    for (const body of [{ quantity: 3 }, { nonsense: true }]) {
      const res = await postWriteOff(productId, body);

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthenticated" });
    }
    expect((await getProduct(productId)).stockLevel).toBe(10);
  });

  it("returns 415 without application/json", async () => {
    const productId = await createStockedProduct(10);

    const res = await request(app)
      .post(`/products/${productId}/write-offs`)
      .set("Cookie", keeper.cookie)
      .set("Content-Type", "text/plain")
      .send(JSON.stringify({ quantity: 3 }));

    expect(res.status).toBe(415);
    expect(res.body).toEqual({ error: "unsupported_media_type" });
  });

  it("returns an omitted note as null", async () => {
    const productId = await createStockedProduct(10);

    const res = await postWriteOff(productId, { quantity: 1 }, keeper.cookie);

    expect(res.status).toBe(201);
    expect(res.body.note).toBeNull();
  });

  it("trims the note before it checks the length", async () => {
    const productId = await createStockedProduct(10);
    const note = "a".repeat(500);

    const res = await postWriteOff(
      productId,
      { quantity: 1, note: `  ${note}\t ` },
      keeper.cookie,
    );

    expect(res.status).toBe(201);
    expect(res.body.note).toBe(note);
  });

  it.each([
    ["quantity of 0", { quantity: 0 }, "quantity"],
    ["quantity of -1", { quantity: -1 }, "quantity"],
    ["quantity of 1,000,001", { quantity: 1_000_001 }, "quantity"],
    ["fractional quantity", { quantity: 1.5 }, "quantity"],
    ["string quantity", { quantity: "5" }, "quantity"],
    ["missing quantity", { quantity: undefined }, "quantity"],
    ["note of 501 characters", { note: "a".repeat(501) }, "note"],
    ["empty note", { note: "" }, "note"],
    ["whitespace-only note", { note: "   " }, "note"],
    ["null note", { note: null }, "note"],
    ["non-string note", { note: 5 }, "note"],
    ["unknown field", { recordedAt: "2020-01-01" }, "recordedAt"],
  ])("rejects a %s with 400", async (_case, override, field) => {
    const productId = await createStockedProduct(10);

    const res = await postWriteOff(
      productId,
      { quantity: 1, ...override },
      keeper.cookie,
    );

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: "validation_failed",
      details: [{ field, message: expect.any(String) }],
    });
    expect((await getProduct(productId)).stockLevel).toBe(10);
  });

  it("rejects a body that is not an object with 400", async () => {
    const productId = await createStockedProduct(10);

    const res = await postWriteOff(productId, [{ quantity: 1 }], keeper.cookie);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("validation_failed");
  });

  it("returns 404 for an unknown product", async () => {
    const res = await postWriteOff(999999, { quantity: 1 }, keeper.cookie);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_found" });
  });

  it("returns 400, not 404, for an invalid body and an unknown product", async () => {
    const res = await postWriteOff(999999, { quantity: 0 }, keeper.cookie);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("validation_failed");
  });

  it.each([
    ["a non-numeric id", "abc"],
    ["an unsafe id", "9007199254740992"],
  ])("rejects %s with 400", async (_case, id) => {
    const res = await postWriteOff(id, { quantity: 1 }, keeper.cookie);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: "validation_failed",
      details: [{ field: "id", message: expect.any(String) }],
    });
  });
});
