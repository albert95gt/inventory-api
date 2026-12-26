import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import { createAdmin, createEmployee } from "../src/employees/employees.js";
import { TEST_SCRYPT, createClock, createTestDb } from "./helpers.js";

const PASSWORD = "correct horse battery";
const JSON_TYPE = "application/json";

describe("products", () => {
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

  const loginAdmin = async () => {
    await createAdmin(db, "admin", PASSWORD, {
      scrypt: TEST_SCRYPT,
      now: clock.now,
    });
    return loginAs("admin");
  };

  const loginKeeper = async () => {
    await createEmployee(
      db,
      { username: "olena", password: PASSWORD, role: "keeper" },
      { scrypt: TEST_SCRYPT, now: clock.now },
    );
    return loginAs("olena");
  };

  const valid = { name: "Blue mug", sku: "MUG-1", reorderPoint: 5 };

  const postProduct = (body: unknown, cookie?: string) => {
    const req = request(app).post("/products").set("Content-Type", JSON_TYPE);
    if (cookie) req.set("Cookie", cookie);
    return req.send(JSON.stringify(body));
  };

  const getPath = (path: string, cookie?: string) => {
    const req = request(app).get(path);
    if (cookie) req.set("Cookie", cookie);
    return req;
  };

  const patchProduct = (
    id: number | string,
    body: unknown,
    cookie?: string,
  ) => {
    const req = request(app)
      .patch(`/products/${id}`)
      .set("Content-Type", JSON_TYPE);
    if (cookie) req.set("Cookie", cookie);
    return req.send(JSON.stringify(body));
  };

  const createProduct = async (cookie: string, override: object = {}) => {
    const res = await postProduct({ ...valid, ...override }, cookie);
    expect(res.status).toBe(201);
    return res.body;
  };

  const recordReceipt = async (
    id: number,
    quantity: number,
    cookie: string,
  ) => {
    const res = await request(app)
      .post(`/products/${id}/receipts`)
      .set("Content-Type", JSON_TYPE)
      .set("Cookie", cookie)
      .send(JSON.stringify({ quantity }));
    expect(res.status).toBe(201);
  };

  describe("POST /products", () => {
    it("lets an admin create a product with a stock level of 0", async () => {
      const cookie = await loginAdmin();

      const res = await postProduct(valid, cookie);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(Number),
        name: "Blue mug",
        sku: "MUG-1",
        unit: "pcs",
        reorderPoint: 5,
        stockLevel: 0,
        needsReorder: true,
        createdAt: "2026-01-01T00:00:00.000Z",
      });
    });

    it("refuses a keeper with 403, also with an invalid body", async () => {
      const cookie = await loginKeeper();

      for (const body of [valid, { nonsense: true }]) {
        const res = await postProduct(body, cookie);

        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: "forbidden" });
      }
    });

    it("refuses a request without a session with 401, also with an invalid body", async () => {
      for (const body of [valid, { nonsense: true }]) {
        const res = await postProduct(body);

        expect(res.status).toBe(401);
        expect(res.body).toEqual({ error: "unauthenticated" });
      }
    });

    it("returns 415 without application/json", async () => {
      const cookie = await loginAdmin();

      const res = await request(app)
        .post("/products")
        .set("Cookie", cookie)
        .set("Content-Type", "text/plain")
        .send(JSON.stringify(valid));

      expect(res.status).toBe(415);
      expect(res.body).toEqual({ error: "unsupported_media_type" });
    });

    it.each([
      [0, false],
      [1, true],
    ])(
      "with reorder point %i has needsReorder %s",
      async (reorderPoint, needsReorder) => {
        const cookie = await loginAdmin();

        const res = await postProduct({ ...valid, reorderPoint }, cookie);

        expect(res.status).toBe(201);
        expect(res.body.needsReorder).toBe(needsReorder);
      },
    );

    it("stores and returns the SKU in upper case", async () => {
      const cookie = await loginAdmin();

      const res = await postProduct({ ...valid, sku: "mug-1a" }, cookie);

      expect(res.status).toBe(201);
      expect(res.body.sku).toBe("MUG-1A");
      const view = await getPath(`/products/${res.body.id}`, cookie);
      expect(view.body.sku).toBe("MUG-1A");
    });

    it.each([
      ["the same letter case", "MUG-1"],
      ["a different letter case", "mug-1"],
    ])("returns 409 for a taken SKU in %s", async (_case, sku) => {
      const cookie = await loginAdmin();
      await postProduct(valid, cookie);

      const res = await postProduct({ ...valid, sku }, cookie);

      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: "sku_taken" });
    });

    it("returns 409 when SQLite rejects an SKU the check did not see", async () => {
      const cookie = await loginAdmin();
      // Inserts the same SKU between the taken-SKU check and the insert, so
      // only the unique constraint can catch it. The trigger does not fire
      // again for its own insert (SQLite recursive triggers are off).
      db.$client.exec(`
        CREATE TRIGGER take_sku BEFORE INSERT ON products
        BEGIN
          INSERT INTO products (name, sku, unit, reorder_point, created_at)
          VALUES ('x', NEW.sku, 'pcs', 0, 0);
        END;
      `);

      const res = await postProduct(valid, cookie);

      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: "sku_taken" });
    });

    it("lets two products share a name", async () => {
      const cookie = await loginAdmin();
      await postProduct(valid, cookie);

      const res = await postProduct({ ...valid, sku: "MUG-2" }, cookie);

      expect(res.status).toBe(201);
      expect(res.body.name).toBe("Blue mug");
    });

    describe("validation", () => {
      it.each([
        ["name of 1 character", { name: "a" }],
        ["name of 200 characters", { name: "a".repeat(200) }],
        ["SKU of 1 character", { sku: "A" }],
        ["SKU of 64 characters", { sku: "A".repeat(64) }],
        ["SKU with A-Z, a-z, 0-9, '-', '_', '.'", { sku: "AZaz09-_." }],
        ["reorder point of 0", { reorderPoint: 0 }],
        ["reorder point of 1,000,000", { reorderPoint: 1_000_000 }],
        ["unit pcs", { unit: "pcs" }],
      ])("accepts a %s", async (_case, override) => {
        const cookie = await loginAdmin();

        const res = await postProduct({ ...valid, ...override }, cookie);

        expect(res.status).toBe(201);
      });

      it("trims the name before it checks the length", async () => {
        const cookie = await loginAdmin();
        const name = "a".repeat(200);

        const res = await postProduct(
          { ...valid, name: `  ${name}\t ` },
          cookie,
        );

        expect(res.status).toBe(201);
        expect(res.body.name).toBe(name);
      });

      it.each([
        ["empty name", { name: "" }, "name"],
        ["whitespace-only name", { name: "   " }, "name"],
        ["name of 201 characters", { name: "a".repeat(201) }, "name"],
        ["missing name", { name: undefined }, "name"],
        ["non-string name", { name: 5 }, "name"],
        ["empty SKU", { sku: "" }, "sku"],
        ["SKU of 65 characters", { sku: "A".repeat(65) }, "sku"],
        ["SKU with a space", { sku: "MUG 1" }, "sku"],
        ["untrimmed SKU", { sku: " MUG-1" }, "sku"],
        ["SKU with a trailing line break", { sku: "MUG-1\n" }, "sku"],
        // In upper case this letter is a plain ASCII "I".
        ["SKU with a dotless i", { sku: "m\u0131g" }, "sku"],
        ["missing SKU", { sku: undefined }, "sku"],
        ["non-string SKU", { sku: 123 }, "sku"],
        ["reorder point of -1", { reorderPoint: -1 }, "reorderPoint"],
        [
          "reorder point of 1,000,001",
          { reorderPoint: 1_000_001 },
          "reorderPoint",
        ],
        ["fractional reorder point", { reorderPoint: 1.5 }, "reorderPoint"],
        ["string reorder point", { reorderPoint: "5" }, "reorderPoint"],
        ["missing reorder point", { reorderPoint: undefined }, "reorderPoint"],
        ["unit other than pcs", { unit: "kg" }, "unit"],
        ["null unit", { unit: null }, "unit"],
        ["unknown field", { stockLevel: 5 }, "stockLevel"],
      ])("rejects a %s with 400", async (_case, override, field) => {
        const cookie = await loginAdmin();

        const res = await postProduct({ ...valid, ...override }, cookie);

        expect(res.status).toBe(400);
        expect(res.body).toEqual({
          error: "validation_failed",
          details: [{ field, message: expect.any(String) }],
        });
        expect((await getPath("/products", cookie)).body).toEqual([]);
      });

      it("rejects a body that is not an object with 400", async () => {
        const cookie = await loginAdmin();

        const res = await postProduct([valid], cookie);

        expect(res.status).toBe(400);
        expect(res.body.error).toBe("validation_failed");
      });
    });
  });

  describe("GET /products", () => {
    it("lists all products by SKU for admins and keepers", async () => {
      const admin = await loginAdmin();
      const keeper = await loginKeeper();
      for (const sku of ["b-2", "C-3", "A-1"]) {
        await postProduct({ ...valid, sku }, admin);
      }

      for (const cookie of [admin, keeper]) {
        const res = await getPath("/products", cookie);

        expect(res.status).toBe(200);
        expect(res.body.map((p: { sku: string }) => p.sku)).toEqual([
          "A-1",
          "B-2",
          "C-3",
        ]);
        expect(res.body[0]).toEqual({
          id: expect.any(Number),
          name: "Blue mug",
          sku: "A-1",
          unit: "pcs",
          reorderPoint: 5,
          stockLevel: 0,
          needsReorder: true,
          createdAt: "2026-01-01T00:00:00.000Z",
        });
      }
    });

    it("refuses a request without a session with 401", async () => {
      const res = await getPath("/products");

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthenticated" });
    });
  });

  describe("GET /products/:id", () => {
    it("returns one product for admins and keepers", async () => {
      const admin = await loginAdmin();
      const keeper = await loginKeeper();
      await postProduct({ ...valid, sku: "OTHER" }, admin);
      const created = await postProduct(valid, admin);

      for (const cookie of [admin, keeper]) {
        const res = await getPath(`/products/${created.body.id}`, cookie);

        expect(res.status).toBe(200);
        expect(res.body).toEqual(created.body);
      }
    });

    it("returns 404 for an unknown id", async () => {
      const cookie = await loginAdmin();

      const res = await getPath("/products/999999", cookie);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "not_found" });
    });

    it.each([
      ["a non-numeric id", "abc"],
      ["an unsafe id", "9007199254740992"],
    ])("rejects %s with 400", async (_case, id) => {
      const cookie = await loginAdmin();

      const res = await getPath(`/products/${id}`, cookie);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        error: "validation_failed",
        details: [{ field: "id", message: expect.any(String) }],
      });
    });

    it("refuses a request without a session with 401", async () => {
      const res = await getPath("/products/1");

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthenticated" });
    });
  });

  describe("PATCH /products/:id", () => {
    it.each([
      ["name", { name: "  Red mug " }, { name: "Red mug" }],
      ["SKU", { sku: "mug-2" }, { sku: "MUG-2" }],
      [
        "reorder point",
        { reorderPoint: 0 },
        { reorderPoint: 0, needsReorder: false },
      ],
      ["unit", { unit: "pcs" }, { unit: "pcs" }],
      [
        "every field at once",
        { name: "Red mug", sku: "MUG-2", reorderPoint: 7, unit: "pcs" },
        { name: "Red mug", sku: "MUG-2", reorderPoint: 7 },
      ],
    ])(
      "lets an admin change the %s and nothing else",
      async (_case, patch, changed) => {
        const cookie = await loginAdmin();
        const other = await createProduct(cookie, { sku: "A-OTHER" });
        const product = await createProduct(cookie);
        clock.advance(1000);

        const res = await patchProduct(product.id, patch, cookie);

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ ...product, ...changed });
        expect((await getPath("/products", cookie)).body).toEqual([
          other,
          res.body,
        ]);
      },
    );

    it("keeps the history and stock level when the SKU changes", async () => {
      const cookie = await loginAdmin();
      const { id } = await createProduct(cookie);
      await recordReceipt(id, 3, cookie);
      await recordReceipt(id, 4, cookie);
      const history = await getPath(`/products/${id}/movements`, cookie);

      const res = await patchProduct(id, { sku: "MUG-2" }, cookie);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id,
        sku: "MUG-2",
        stockLevel: 7,
        needsReorder: false,
      });
      const after = await getPath(`/products/${id}/movements`, cookie);
      expect(after.body).toHaveLength(2);
      expect(after.body).toEqual(history.body);
    });

    it("changes the name and reorder point of a product with movements", async () => {
      const cookie = await loginAdmin();
      const { id } = await createProduct(cookie);
      await recordReceipt(id, 7, cookie);

      const res = await patchProduct(
        id,
        { name: "Red mug", reorderPoint: 8 },
        cookie,
      );

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        name: "Red mug",
        reorderPoint: 8,
        stockLevel: 7,
        needsReorder: true,
      });
    });

    it.each([
      ["the same letter case", "MUG-2"],
      ["a different letter case", "mug-2"],
    ])("returns 409 for a taken SKU in %s", async (_case, sku) => {
      const cookie = await loginAdmin();
      const product = await createProduct(cookie);
      await createProduct(cookie, { sku: "MUG-2" });

      const res = await patchProduct(product.id, { name: "x", sku }, cookie);

      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: "sku_taken" });
      const view = await getPath(`/products/${product.id}`, cookie);
      expect(view.body).toEqual(product);
    });

    it("returns 409 when SQLite rejects an SKU the check did not see", async () => {
      const cookie = await loginAdmin();
      const product = await createProduct(cookie);
      // Takes the SKU between the taken-SKU check and the update, so only the
      // unique constraint can catch it.
      db.$client.exec(`
        CREATE TRIGGER take_sku BEFORE UPDATE ON products
        BEGIN
          INSERT INTO products (name, sku, unit, reorder_point, created_at)
          VALUES ('x', NEW.sku, 'pcs', 0, 0);
        END;
      `);

      const res = await patchProduct(product.id, { sku: "MUG-2" }, cookie);

      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: "sku_taken" });
    });

    it("accepts the product's own SKU in another letter case", async () => {
      const cookie = await loginAdmin();
      const product = await createProduct(cookie);

      const res = await patchProduct(product.id, { sku: "mug-1" }, cookie);

      expect(res.status).toBe(200);
      expect(res.body).toEqual(product);
    });

    it.each([
      ["name of 1 character", { name: "a" }],
      ["name of 200 characters", { name: "a".repeat(200) }],
      ["SKU of 1 character", { sku: "A" }],
      ["SKU of 64 characters", { sku: "A".repeat(64) }],
      ["reorder point of 1,000,000", { reorderPoint: 1_000_000 }],
    ])("accepts a %s", async (_case, patch) => {
      const cookie = await loginAdmin();
      const { id } = await createProduct(cookie);

      const res = await patchProduct(id, patch, cookie);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject(patch);
    });

    it.each([
      ["whitespace-only name", { name: "   " }, "name"],
      ["name of 201 characters", { name: "a".repeat(201) }, "name"],
      ["null name", { name: null }, "name"],
      ["empty SKU", { sku: "" }, "sku"],
      ["SKU of 65 characters", { sku: "A".repeat(65) }, "sku"],
      ["untrimmed SKU", { sku: " MUG-1" }, "sku"],
      ["SKU with a dotless i", { sku: "m\u0131g" }, "sku"],
      ["non-string SKU", { sku: 123 }, "sku"],
      ["reorder point of -1", { reorderPoint: -1 }, "reorderPoint"],
      [
        "reorder point of 1,000,001",
        { reorderPoint: 1_000_001 },
        "reorderPoint",
      ],
      ["fractional reorder point", { reorderPoint: 1.5 }, "reorderPoint"],
      ["string reorder point", { reorderPoint: "5" }, "reorderPoint"],
      ["unit other than pcs", { unit: "kg" }, "unit"],
      ["null unit", { unit: null }, "unit"],
      ["lone unknown field", { stockLevel: 5 }, "stockLevel"],
      [
        "unknown field next to a valid one",
        { name: "x", stockLevel: 5 },
        "stockLevel",
      ],
      ["body without fields", {}, "body"],
      ["body that is not an object", [{ name: "x" }], "body"],
    ])("rejects a %s with 400", async (_case, patch, field) => {
      const cookie = await loginAdmin();
      const product = await createProduct(cookie);

      const res = await patchProduct(product.id, patch, cookie);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        error: "validation_failed",
        details: [{ field, message: expect.any(String) }],
      });
      const view = await getPath(`/products/${product.id}`, cookie);
      expect(view.body).toEqual(product);
    });

    it("rejects a request without a body with 400", async () => {
      const cookie = await loginAdmin();
      const { id } = await createProduct(cookie);

      const res = await request(app)
        .patch(`/products/${id}`)
        .set("Cookie", cookie)
        .set("Content-Type", JSON_TYPE);

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("validation_failed");
    });

    it("refuses a keeper with 403, also with an invalid body", async () => {
      const admin = await loginAdmin();
      const keeper = await loginKeeper();
      const product = await createProduct(admin);

      for (const body of [{ name: "x" }, { nonsense: true }]) {
        const res = await patchProduct(product.id, body, keeper);

        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: "forbidden" });
      }
      const view = await getPath(`/products/${product.id}`, admin);
      expect(view.body).toEqual(product);
    });

    it("refuses a request without a session with 401, also with an invalid body", async () => {
      for (const body of [{ name: "x" }, { nonsense: true }]) {
        const res = await patchProduct(1, body);

        expect(res.status).toBe(401);
        expect(res.body).toEqual({ error: "unauthenticated" });
      }
    });

    it("returns 415 without application/json", async () => {
      const cookie = await loginAdmin();
      const { id } = await createProduct(cookie);

      const res = await request(app)
        .patch(`/products/${id}`)
        .set("Cookie", cookie)
        .set("Content-Type", "text/plain")
        .send(JSON.stringify({ name: "x" }));

      expect(res.status).toBe(415);
      expect(res.body).toEqual({ error: "unsupported_media_type" });
    });

    it("returns 404 for an unknown id", async () => {
      const cookie = await loginAdmin();

      const res = await patchProduct(999999, { name: "x" }, cookie);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "not_found" });
    });

    it("returns 400, not 404, for an invalid body and an unknown id", async () => {
      const cookie = await loginAdmin();

      const res = await patchProduct(999999, { name: "" }, cookie);

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("validation_failed");
    });

    it.each([
      ["a non-numeric id", "abc"],
      ["an unsafe id", "9007199254740992"],
    ])("rejects %s with 400", async (_case, id) => {
      const cookie = await loginAdmin();

      const res = await patchProduct(id, { name: "x" }, cookie);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        error: "validation_failed",
        details: [{ field: "id", message: expect.any(String) }],
      });
    });
  });

  describe("DELETE /products/:id", () => {
    const deleteProduct = (id: number | string, cookie?: string) => {
      const req = request(app)
        .delete(`/products/${id}`)
        .set("Content-Type", JSON_TYPE);
      if (cookie) req.set("Cookie", cookie);
      return req;
    };

    it("lets an admin delete a product without movements and reuse its SKU", async () => {
      const cookie = await loginAdmin();
      const other = await createProduct(cookie, { sku: "OTHER" });
      await recordReceipt(other.id, 1, cookie);
      const { id } = await createProduct(cookie);

      const res = await deleteProduct(id, cookie);

      expect(res.status).toBe(204);
      expect(res.text).toBe("");
      expect((await getPath(`/products/${id}`, cookie)).status).toBe(404);
      const list = await getPath("/products", cookie);
      expect(list.body.map((p: { sku: string }) => p.sku)).toEqual(["OTHER"]);
      expect((await postProduct(valid, cookie)).status).toBe(201);
    });

    it.each([
      ["the same SKU", "MUG-1"],
      ["another SKU", "MUG-2"],
    ])(
      "never gives the id of a deleted product to a new product with %s",
      async (_case, sku) => {
        const cookie = await loginAdmin();
        await createProduct(cookie, { sku: "OTHER" });
        const { id: deletedId } = await createProduct(cookie);
        expect((await deleteProduct(deletedId, cookie)).status).toBe(204);

        const created = await createProduct(cookie, { sku });

        expect(created.id).not.toBe(deletedId);
        const responses = [
          await getPath(`/products/${deletedId}`, cookie),
          await patchProduct(deletedId, { name: "Red mug" }, cookie),
          await deleteProduct(deletedId, cookie),
          await request(app)
            .post(`/products/${deletedId}/receipts`)
            .set("Content-Type", JSON_TYPE)
            .set("Cookie", cookie)
            .send(JSON.stringify({ quantity: 1 })),
        ];
        for (const res of responses) {
          expect(res.status).toBe(404);
          expect(res.body).toEqual({ error: "not_found" });
        }
        const view = await getPath(`/products/${created.id}`, cookie);
        expect(view.body).toEqual(created);
      },
    );

    it("returns 409 for a product with a movement and keeps it", async () => {
      const cookie = await loginAdmin();
      const { id } = await createProduct(cookie);
      await recordReceipt(id, 3, cookie);
      const before = await getPath(`/products/${id}`, cookie);

      const res = await deleteProduct(id, cookie);

      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: "product_has_movements" });
      const view = await getPath(`/products/${id}`, cookie);
      expect(view.status).toBe(200);
      expect(view.body).toEqual(before.body);
      const history = await getPath(`/products/${id}/movements`, cookie);
      expect(history.body).toHaveLength(1);
    });

    it.each([
      ["an empty object", {}],
      ["unknown fields", { nonsense: true }],
    ])("ignores a body with %s", async (_case, body) => {
      const cookie = await loginAdmin();
      const { id } = await createProduct(cookie);

      const res = await deleteProduct(id, cookie).send(JSON.stringify(body));

      expect(res.status).toBe(204);
    });

    it("returns 415 without application/json and keeps the product", async () => {
      const cookie = await loginAdmin();
      const product = await createProduct(cookie);

      const res = await request(app)
        .delete(`/products/${product.id}`)
        .set("Cookie", cookie);

      expect(res.status).toBe(415);
      expect(res.body).toEqual({ error: "unsupported_media_type" });
      const view = await getPath(`/products/${product.id}`, cookie);
      expect(view.body).toEqual(product);
    });

    it("refuses a keeper with 403", async () => {
      const admin = await loginAdmin();
      const keeper = await loginKeeper();
      const product = await createProduct(admin);

      const res = await deleteProduct(product.id, keeper);

      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: "forbidden" });
      const view = await getPath(`/products/${product.id}`, admin);
      expect(view.body).toEqual(product);
    });

    it("refuses a request without a session with 401", async () => {
      const res = await deleteProduct(1);

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "unauthenticated" });
    });

    it("returns 404 for an unknown id", async () => {
      const cookie = await loginAdmin();

      const res = await deleteProduct(999999, cookie);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "not_found" });
    });

    it.each([
      ["a non-numeric id", "abc"],
      ["an unsafe id", "9007199254740992"],
    ])("rejects %s with 400", async (_case, id) => {
      const cookie = await loginAdmin();

      const res = await deleteProduct(id, cookie);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        error: "validation_failed",
        details: [{ field: "id", message: expect.any(String) }],
      });
    });
  });
});
