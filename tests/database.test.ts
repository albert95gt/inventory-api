import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.js";
import { sessions } from "../src/db/schema.js";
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
});
