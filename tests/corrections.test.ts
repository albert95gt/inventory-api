import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import { createAdmin, createEmployee } from "../src/employees/employees.js";
import { TEST_SCRYPT, createClock, createTestDb } from "./helpers.js";

const PASSWORD = "correct horse battery";
const JSON_TYPE = "application/json";
const VALID = { direction: "increase", quantity: 1, reason: "Miscounted" };

describe("corrections", () => {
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

  const postCorrection = (
    productId: number | string,
    body: unknown,
    cookie?: string,
  ) => post(`/products/${productId}/corrections`, body, cookie);

  /** Records a correction and returns the movement. */
  const recordCorrection = async (productId: number, override: object = {}) => {
    const res = await postCorrection(
      productId,
      { ...VALID, ...override },
      admin.cookie,
    );
    expect(res.status).toBe(201);
    return res.body;
  };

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

  it("lets an admin increase and decrease the stock level", async () => {
    const productId = await createStockedProduct(10);
    for (const [direction, stockLevelAfter] of [
      ["increase", 13],
      ["decrease", 10],
    ] as const) {
      const res = await postCorrection(
        productId,
        { direction, quantity: 3, reason: "  Miscounted " },
        admin.cookie,
      );

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(Number),
        productId,
        kind: "correction",
        direction,
        quantity: 3,
        note: null,
        reason: "Miscounted",
        correctsMovementId: null,
        recordedAt: "2026-01-01T00:00:00.000Z",
        recordedBy: { id: admin.id, username: "admin" },
        stockLevelAfter,
      });
      expect((await getProduct(productId)).stockLevel).toBe(stockLevelAfter);
    }
  });

  it("shows corrections in the movement history", async () => {
    const productId = await createStockedProduct(10);
    const [receipt] = await getMovements(productId);
    const decrease = await recordCorrection(productId, {
      direction: "decrease",
      quantity: 4,
      reason: "Counted twice",
      correctsMovementId: receipt.id,
    });
    const increase = await recordCorrection(productId, {
      direction: "increase",
      quantity: 1,
      reason: "Found one",
    });

    const movements = await getMovements(productId);

    expect(movements).toEqual([receipt, decrease, increase]);
    expect(movements.slice(1)).toEqual([
      expect.objectContaining({
        kind: "correction",
        direction: "decrease",
        note: null,
        reason: "Counted twice",
        correctsMovementId: receipt.id,
        stockLevelAfter: 6,
      }),
      expect.objectContaining({
        kind: "correction",
        direction: "increase",
        note: null,
        reason: "Found one",
        correctsMovementId: null,
        stockLevelAfter: 7,
      }),
    ]);
  });

  it("refuses a reference to an unknown movement or one of another product", async () => {
    const productId = await createStockedProduct(10);
    const otherId = await createStockedProduct(10, "PLATE-1");
    const [otherReceipt] = await getMovements(otherId);
    const before = await getMovements(productId);

    for (const correctsMovementId of [
      999999,
      Number.MAX_SAFE_INTEGER,
      otherReceipt.id,
    ]) {
      const res = await postCorrection(
        productId,
        // Also more than the stock level: the reference is checked first.
        { ...VALID, direction: "decrease", quantity: 11, correctsMovementId },
        admin.cookie,
      );

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        error: "validation_failed",
        details: [{ field: "correctsMovementId", message: expect.any(String) }],
      });
    }
    expect(await getMovements(productId)).toEqual(before);
  });

  it("accepts a reference to a corrected movement and to a correction", async () => {
    const productId = await createStockedProduct(10);
    const [receipt] = await getMovements(productId);

    const first = await recordCorrection(productId, {
      correctsMovementId: receipt.id,
    });
    const second = await recordCorrection(productId, {
      correctsMovementId: receipt.id,
    });
    const third = await recordCorrection(productId, {
      correctsMovementId: first.id,
    });

    expect(first.correctsMovementId).toBe(receipt.id);
    expect(second.correctsMovementId).toBe(receipt.id);
    expect(third.correctsMovementId).toBe(first.id);
  });

  it("does not limit the quantity by the corrected movement", async () => {
    const productId = await createStockedProduct(10);
    const [receipt] = await getMovements(productId);

    const increase = await recordCorrection(productId, {
      quantity: 50,
      correctsMovementId: receipt.id,
    });
    const decrease = await recordCorrection(productId, {
      direction: "decrease",
      quantity: 11,
      correctsMovementId: receipt.id,
    });

    expect(increase.stockLevelAfter).toBe(60);
    expect(decrease.stockLevelAfter).toBe(49);
  });

  it("lets a decrease take exactly the stock level", async () => {
    const productId = await createStockedProduct(10);

    const { stockLevelAfter } = await recordCorrection(productId, {
      direction: "decrease",
      quantity: 10,
    });

    expect(stockLevelAfter).toBe(0);
    expect((await getProduct(productId)).stockLevel).toBe(0);
  });

  it.each([
    ["one piece more than the stock level", 10, 11],
    ["anything from a stock level of 0", 0, 1],
  ])(
    "refuses to decrease by %s with 409",
    async (_case, stockLevel, quantity) => {
      const productId = await createStockedProduct(stockLevel);
      const before = await getMovements(productId);

      const res = await postCorrection(
        productId,
        { ...VALID, direction: "decrease", quantity },
        admin.cookie,
      );

      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: "insufficient_stock" });
      expect(await getMovements(productId)).toEqual(before);
      expect((await getProduct(productId)).stockLevel).toBe(stockLevel);
    },
  );

  it("refuses a keeper with 403, also with an invalid body", async () => {
    const productId = await createStockedProduct(10);

    for (const body of [VALID, { nonsense: true }]) {
      const res = await postCorrection(productId, body, keeper.cookie);

      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: "forbidden" });
    }
    expect((await getProduct(productId)).stockLevel).toBe(10);
  });

  it("refuses a request without a session with 401, also with an invalid body", async () => {
    const productId = await createStockedProduct(10);

    for (const body of [VALID, { nonsense: true }]) {
      const res = await postCorrection(productId, body);

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthenticated" });
    }
    expect((await getProduct(productId)).stockLevel).toBe(10);
  });

  it("returns 415 without application/json", async () => {
    const productId = await createStockedProduct(10);

    const res = await request(app)
      .post(`/products/${productId}/corrections`)
      .set("Cookie", admin.cookie)
      .set("Content-Type", "text/plain")
      .send(JSON.stringify(VALID));

    expect(res.status).toBe(415);
    expect(res.body).toEqual({ error: "unsupported_media_type" });
  });

  it.each([1, 1_000_000])("accepts a quantity of %i", async (quantity) => {
    const productId = await createStockedProduct(0);

    const correction = await recordCorrection(productId, { quantity });

    expect(correction.quantity).toBe(quantity);
  });

  it("trims the reason before it checks the length", async () => {
    const productId = await createStockedProduct(0);
    const reason = "a".repeat(500);

    const correction = await recordCorrection(productId, {
      reason: `  ${reason}\t `,
    });

    expect(correction.reason).toBe(reason);
  });

  it.each([
    ["missing reason", { reason: undefined }, "reason"],
    ["empty reason", { reason: "" }, "reason"],
    ["whitespace-only reason", { reason: "   " }, "reason"],
    ["reason of 501 characters", { reason: "a".repeat(501) }, "reason"],
    ["null reason", { reason: null }, "reason"],
    ["non-string reason", { reason: 5 }, "reason"],
    ["missing direction", { direction: undefined }, "direction"],
    ["unknown direction", { direction: "up" }, "direction"],
    ["null direction", { direction: null }, "direction"],
    ["quantity of 0", { quantity: 0 }, "quantity"],
    ["quantity of -1", { quantity: -1 }, "quantity"],
    ["quantity of 1,000,001", { quantity: 1_000_001 }, "quantity"],
    ["fractional quantity", { quantity: 1.5 }, "quantity"],
    ["string quantity", { quantity: "5" }, "quantity"],
    ["missing quantity", { quantity: undefined }, "quantity"],
    ["reference of 0", { correctsMovementId: 0 }, "correctsMovementId"],
    ["reference of -1", { correctsMovementId: -1 }, "correctsMovementId"],
    ["fractional reference", { correctsMovementId: 1.5 }, "correctsMovementId"],
    [
      "unsafe reference",
      { correctsMovementId: 9007199254740992 },
      "correctsMovementId",
    ],
    ["string reference", { correctsMovementId: "1" }, "correctsMovementId"],
    ["null reference", { correctsMovementId: null }, "correctsMovementId"],
    ["note", { note: "Broken" }, "note"],
    ["unknown field", { recordedAt: "2020-01-01" }, "recordedAt"],
  ])("rejects a %s with 400", async (_case, override, field) => {
    const productId = await createStockedProduct(10);

    const res = await postCorrection(
      productId,
      { ...VALID, ...override },
      admin.cookie,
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

    const res = await postCorrection(productId, [VALID], admin.cookie);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("validation_failed");
  });

  it("returns 404 for an unknown product, but 400 with an invalid body", async () => {
    const unknown = await postCorrection(999999, VALID, admin.cookie);
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ error: "not_found" });

    const invalid = await postCorrection(999999, {}, admin.cookie);
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toBe("validation_failed");
  });

  it.each([
    ["a non-numeric id", "abc"],
    ["an unsafe id", "9007199254740992"],
  ])("rejects %s with 400", async (_case, id) => {
    const res = await postCorrection(id, VALID, admin.cookie);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: "validation_failed",
      details: [{ field: "id", message: expect.any(String) }],
    });
  });
});
