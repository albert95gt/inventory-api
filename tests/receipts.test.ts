import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import { createAdmin, createEmployee } from "../src/employees/employees.js";
import { TEST_SCRYPT, createClock, createTestDb } from "./helpers.js";

const PASSWORD = "correct horse battery";
const JSON_TYPE = "application/json";

describe("receipts", () => {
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

  const postReceipt = (
    productId: number | string,
    body: unknown,
    cookie?: string,
  ) => post(`/products/${productId}/receipts`, body, cookie);

  const getProduct = async (productId: number) => {
    const res = await request(app)
      .get(`/products/${productId}`)
      .set("Cookie", admin.cookie);
    expect(res.status).toBe(200);
    return res.body;
  };

  const getProducts = async () => {
    const res = await request(app).get("/products").set("Cookie", admin.cookie);
    expect(res.status).toBe(200);
    return res.body;
  };

  it("lets an admin and a keeper record a receipt", async () => {
    for (const [sku, employee] of [
      ["A-1", admin],
      ["B-2", keeper],
    ] as const) {
      const productId = await createProduct({ sku });

      const res = await postReceipt(
        productId,
        { quantity: 3, note: "Invoice 42" },
        employee.cookie,
      );

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(Number),
        productId,
        kind: "receipt",
        direction: null,
        quantity: 3,
        note: "Invoice 42",
        reason: null,
        correctsMovementId: null,
        recordedAt: "2026-01-01T00:00:00.000Z",
        recordedBy: { id: employee.id, username: employee.username },
        stockLevelAfter: 3,
      });
    }
  });

  it("refuses a request without a session with 401, also with an invalid body", async () => {
    const productId = await createProduct();

    for (const body of [{ quantity: 3 }, { nonsense: true }]) {
      const res = await postReceipt(productId, body);

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthenticated" });
    }
    expect((await getProduct(productId)).stockLevel).toBe(0);
  });

  it("returns 415 without application/json", async () => {
    const productId = await createProduct();

    const res = await request(app)
      .post(`/products/${productId}/receipts`)
      .set("Cookie", keeper.cookie)
      .set("Content-Type", "text/plain")
      .send(JSON.stringify({ quantity: 3 }));

    expect(res.status).toBe(415);
    expect(res.body).toEqual({ error: "unsupported_media_type" });
  });

  it("adds up the receipts of each product separately", async () => {
    const mug = await createProduct({ sku: "A-1" });
    const plate = await createProduct({ sku: "B-2" });
    const untouched = await createProduct({ sku: "C-3" });

    await postReceipt(mug, { quantity: 3 }, keeper.cookie);
    await postReceipt(plate, { quantity: 10 }, keeper.cookie);
    const second = await postReceipt(mug, { quantity: 4 }, keeper.cookie);

    expect(second.body.stockLevelAfter).toBe(7);
    expect((await getProduct(mug)).stockLevel).toBe(7);
    expect(await getProducts()).toEqual([
      expect.objectContaining({ id: mug, stockLevel: 7 }),
      expect.objectContaining({ id: plate, stockLevel: 10 }),
      expect.objectContaining({ id: untouched, stockLevel: 0 }),
    ]);
  });

  it.each([
    ["below the reorder point", 5, 4, true],
    ["equal to the reorder point", 5, 5, false],
    ["above the reorder point", 5, 6, false],
    ["above a reorder point of 0", 0, 1, false],
  ])(
    "with a stock level %s has the right needsReorder",
    async (_case, reorderPoint, quantity, needsReorder) => {
      const productId = await createProduct({ reorderPoint });

      await postReceipt(productId, { quantity }, keeper.cookie);

      expect((await getProduct(productId)).needsReorder).toBe(needsReorder);
      expect((await getProducts())[0].needsReorder).toBe(needsReorder);
    },
  );

  it.each([1, 1_000_000])("accepts a quantity of %i", async (quantity) => {
    const productId = await createProduct();

    const res = await postReceipt(productId, { quantity }, keeper.cookie);

    expect(res.status).toBe(201);
    expect(res.body.quantity).toBe(quantity);
    expect(res.body.stockLevelAfter).toBe(quantity);
  });

  it("returns an omitted note as null", async () => {
    const productId = await createProduct();

    const res = await postReceipt(productId, { quantity: 1 }, keeper.cookie);

    expect(res.status).toBe(201);
    expect(res.body.note).toBeNull();
  });

  it("trims the note before it checks the length", async () => {
    const productId = await createProduct();
    const note = "a".repeat(500);

    const res = await postReceipt(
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
    const productId = await createProduct();

    const res = await postReceipt(
      productId,
      { quantity: 1, ...override },
      keeper.cookie,
    );

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: "validation_failed",
      details: [{ field, message: expect.any(String) }],
    });
    expect((await getProduct(productId)).stockLevel).toBe(0);
  });

  it("rejects a body that is not an object with 400", async () => {
    const productId = await createProduct();

    const res = await postReceipt(productId, [{ quantity: 1 }], keeper.cookie);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("validation_failed");
  });

  it("returns 404 for an unknown product", async () => {
    const res = await postReceipt(999999, { quantity: 1 }, keeper.cookie);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_found" });
  });

  it("returns 400, not 404, for an invalid body and an unknown product", async () => {
    const res = await postReceipt(999999, { quantity: 0 }, keeper.cookie);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("validation_failed");
  });

  it.each([
    ["a non-numeric id", "abc"],
    ["an unsafe id", "9007199254740992"],
  ])("rejects %s with 400", async (_case, id) => {
    const res = await postReceipt(id, { quantity: 1 }, keeper.cookie);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: "validation_failed",
      details: [{ field: "id", message: expect.any(String) }],
    });
  });
});
