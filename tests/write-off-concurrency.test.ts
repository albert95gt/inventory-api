import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSession, hashToken } from "../src/auth/sessions.js";
import { createDb, runMigrations, type Db } from "../src/db/client.js";
import { createAdmin } from "../src/employees/employees.js";
import { listMovements, recordReceipt } from "../src/stock/movements.js";
import { createProduct, getProduct } from "../src/stock/products.js";
import { TEST_SCRYPT } from "./helpers.js";
import type { WriteOffResult, WriteOffWorkerData } from "./write-off-worker.js";

// Seam 2: one process has one synchronous connection, so only independent
// connections in their own threads can write at the same time.
describe("write-offs from two connections", () => {
  let tmpDir: string;
  let db: Db;
  let workers: Worker[];

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "inventory-api-"));
    db = createDb(path.join(tmpDir, "test.db"));
    runMigrations(db);
    workers = [];
  });

  afterEach(async () => {
    await Promise.all(workers.map((worker) => worker.terminate()));
    db.$client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("lets exactly one of two simultaneous write-offs pass when only one fits", async () => {
    const now = new Date("2026-01-01T00:00:00.000Z");
    const { id: employeeId } = await createAdmin(
      db,
      "admin",
      "correct horse battery",
      { scrypt: TEST_SCRYPT, now: () => now },
    );
    const sessionId = hashToken(createSession(db, employeeId, now));
    const actor = { employeeId, sessionId };
    const { id: productId } = createProduct(
      db,
      { name: "Blue mug", sku: "MUG-1", reorderPoint: 0 },
      actor,
      now,
    );
    recordReceipt(db, productId, { quantity: 10 }, actor, now);
    const flags = new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT);

    for (const role of ["holder", "contender"] as const) {
      const workerData: WriteOffWorkerData = {
        role,
        databasePath: path.join(tmpDir, "test.db"),
        productId,
        quantity: 6,
        actor,
        now,
        flags,
      };
      workers.push(
        new Worker(new URL("./write-off-worker.ts", import.meta.url), {
          workerData,
          // Node alone cannot resolve the `.js` imports to TypeScript files.
          execArgv: ["--import", "tsx"],
        }),
      );
    }
    // `once` rejects when the worker emits `error`.
    const results: WriteOffResult[] = await Promise.all(
      workers.map(async (worker) => (await once(worker, "message"))[0]),
    );

    // SQLITE_BUSY proves the overlap: the contender tried to write while the
    // holder's transaction was open, after its stock level read.
    expect(results).toEqual([
      { outcome: "recorded", whilePaused: [] },
      {
        outcome: "insufficient_stock",
        whilePaused: ["SQLITE_BUSY", "SQLITE_BUSY"],
      },
    ]);
    expect(getProduct(db, productId).stockLevel).toBe(4);
    expect(
      listMovements(db, productId).map((movement) => movement.stockLevelAfter),
    ).toEqual([10, 4]);
  }, 20_000);
});
