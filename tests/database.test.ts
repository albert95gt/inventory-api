import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.js";
import {
  employees,
  products,
  sessions,
  stockMovements,
} from "../src/db/schema.js";
import { createTestDb } from "./helpers.js";

describe("database", () => {
  let db: Db;

  beforeEach(() => {
    db = createTestDb();
  });

  afterEach(() => {
    db.$client.close();
  });

  it("refuses a session that references a missing employee", () => {
    const now = new Date();

    expect(() =>
      db
        .insert(sessions)
        .values({ id: "x", employeeId: 999, createdAt: now, expiresAt: now })
        .run(),
    ).toThrow(/FOREIGN KEY/);
  });

  describe("stock movements", () => {
    const now = new Date();

    const insertMovement = (
      override: Partial<typeof stockMovements.$inferInsert> = {},
    ) =>
      db
        .insert(stockMovements)
        .values({
          productId: 1,
          kind: "receipt",
          quantity: 1,
          recordedBy: 1,
          recordedAt: now,
          ...override,
        })
        .run();

    const correction = {
      kind: "correction",
      direction: "increase",
      note: "Miscounted",
    } as const;

    beforeEach(() => {
      db.insert(employees)
        .values({
          id: 1,
          username: "admin",
          passwordHash: "x",
          role: "admin",
          createdAt: now,
        })
        .run();
      db.insert(products)
        .values({
          id: 1,
          name: "Blue mug",
          sku: "MUG-1",
          unit: "pcs",
          reorderPoint: 0,
          createdAt: now,
        })
        .run();
    });

    it("accepts a receipt, a write-off and a correction", () => {
      insertMovement({ id: 1 });
      insertMovement({ kind: "write_off" });
      insertMovement({ ...correction, correctsMovementId: 1 });

      expect(db.select().from(stockMovements).all()).toHaveLength(3);
    });

    it.each([
      ["a quantity of 0", { quantity: 0 }],
      ["a negative quantity", { quantity: -1 }],
      ["a receipt with a direction", { direction: "increase" }],
      [
        "a write-off with a direction",
        { kind: "write_off", direction: "decrease" },
      ],
      ["a correction without a direction", { ...correction, direction: null }],
      ["a correction without a note", { ...correction, note: null }],
    ] as const)("refuses %s", (_case, override) => {
      expect(() => insertMovement(override)).toThrow(/CHECK/);
    });

    it.each([
      ["product", { productId: 999 }],
      ["employee", { recordedBy: 999 }],
      ["corrected movement", { ...correction, correctsMovementId: 999 }],
    ])("refuses a reference to a missing %s", (_case, override) => {
      expect(() => insertMovement(override)).toThrow(/FOREIGN KEY/);
    });
  });
});
