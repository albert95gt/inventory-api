import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MIGRATIONS_FOLDER,
  createDb,
  runMigrations,
  type Db,
} from "../src/db/client.js";
import { listProducts } from "../src/stock/products.js";

interface Journal {
  entries: { idx: number; when: number; tag: string }[];
}

describe("migrations", () => {
  let tmpDir: string;
  let db: Db;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "inventory-api-"));
    db = createDb(":memory:");
  });

  afterEach(() => {
    db.$client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const journalPath = () => path.join(tmpDir, "meta", "_journal.json");
  const readJournal = () =>
    JSON.parse(fs.readFileSync(journalPath(), "utf8")) as Journal;

  /** Copies the real migrations up to and including the given one. */
  const copyMigrationsUpTo = (lastIdx: number) => {
    fs.cpSync(DEFAULT_MIGRATIONS_FOLDER, tmpDir, { recursive: true });
    const journal = readJournal();
    journal.entries = journal.entries.filter(({ idx }) => idx <= lastIdx);
    fs.writeFileSync(journalPath(), JSON.stringify(journal));
  };

  const queryAll = (sqlText: string) => db.$client.prepare(sqlText).all();

  /** Adds a migration after the real ones. */
  const addMigration = (tag: string, sqlText: string) => {
    copyMigrationsUpTo(Infinity);
    const journal = readJournal();
    const last = journal.entries.at(-1)!;
    journal.entries.push({
      ...last,
      idx: last.idx + 1,
      when: last.when + 1,
      tag,
    });
    fs.writeFileSync(journalPath(), JSON.stringify(journal));
    fs.writeFileSync(path.join(tmpDir, `${tag}.sql`), sqlText);
  };

  const insertOrphanSession =
    "INSERT INTO sessions (id, employee_id, created_at, expires_at) VALUES ('x', 999, 0, 0);";

  const expectForeignKeysEnforced = () =>
    expect(() => db.$client.exec(insertOrphanSession)).toThrow(/FOREIGN KEY/);

  it("enforces foreign keys after the migrations", () => {
    runMigrations(db);

    expectForeignKeysEnforced();
  });

  it("enforces foreign keys after a migration that throws", () => {
    runMigrations(db);
    addMigration("9999_broken", "CREATE TABLE broken (;");

    expect(() => runMigrations(db, tmpDir)).toThrow(/broken/);

    expectForeignKeysEnforced();
  });

  it("rolls back every pending migration on a foreign key violation", () => {
    copyMigrationsUpTo(2);
    runMigrations(db, tmpDir);
    const state = () => ({
      schema: queryAll("SELECT * FROM sqlite_master ORDER BY name"),
      applied: queryAll("SELECT * FROM __drizzle_migrations"),
      sessions: queryAll("SELECT * FROM sessions"),
    });
    const before = state();
    addMigration("9999_orphan", insertOrphanSession);

    expect(() => runMigrations(db, tmpDir)).toThrow(/sessions.*employees/);

    expect(state()).toEqual(before);
    expect(db.$client.inTransaction).toBe(false);
    expectForeignKeysEnforced();
    // Without the faulty migration, the same database migrates.
    expect(runMigrations(db)).toBe(true);
    expect(queryAll("SELECT * FROM __drizzle_migrations")).toHaveLength(4);
  });

  it("leaves the same database as the Drizzle migrator", () => {
    const reference = createDb(":memory:");
    try {
      migrate(reference, { migrationsFolder: DEFAULT_MIGRATIONS_FOLDER });
      runMigrations(db);
      runMigrations(db);

      for (const query of [
        "SELECT type, name, sql FROM sqlite_master WHERE name <> '__drizzle_migrations' ORDER BY name",
        "PRAGMA table_info(__drizzle_migrations)",
        "SELECT * FROM __drizzle_migrations",
      ]) {
        expect(queryAll(query)).toEqual(reference.$client.prepare(query).all());
      }
    } finally {
      reference.$client.close();
    }
  });

  describe("0003_never_reuse_product_ids", () => {
    // Raw SQL, because the Drizzle schema describes the newest version only.
    beforeEach(() => {
      copyMigrationsUpTo(2);
      // Existing databases were migrated by the Drizzle migrator.
      migrate(db, { migrationsFolder: tmpDir });
      db.$client.exec(`
        INSERT INTO employees (id, username, password_hash, role, created_at)
          VALUES (1, 'admin', 'x', 'admin', 1000);
        INSERT INTO products (id, name, sku, unit, reorder_point, created_at)
          VALUES (2, 'Blue mug', 'MUG-1', 'pcs', 5, 2000),
                 (5, 'Red mug', 'MUG-2', 'pcs', 0, 3000),
                 (9, 'Plate', 'PLATE-1', 'pcs', 1, 4000);
        INSERT INTO stock_movements
          (id, product_id, kind, direction, quantity, note,
           corrects_movement_id, recorded_by, recorded_at)
          VALUES (1, 2, 'receipt', NULL, 10, 'First', NULL, 1, 5000),
                 (2, 5, 'receipt', NULL, 7, NULL, NULL, 1, 6000),
                 (3, 2, 'write_off', NULL, 4, NULL, NULL, 1, 7000),
                 (4, 2, 'correction', 'decrease', 3, 'Miscounted', 1, 1, 8000);
      `);
    });

    it("keeps products, movements and stock levels", () => {
      const products = queryAll("SELECT * FROM products ORDER BY id");
      const movements = queryAll("SELECT * FROM stock_movements ORDER BY id");

      runMigrations(db);

      expect(queryAll("SELECT * FROM products ORDER BY id")).toEqual(products);
      expect(queryAll("SELECT * FROM stock_movements ORDER BY id")).toEqual(
        movements,
      );
      expect(
        listProducts(db).map(({ id, stockLevel }) => ({ id, stockLevel })),
      ).toEqual([
        { id: 2, stockLevel: 3 },
        { id: 5, stockLevel: 7 },
        { id: 9, stockLevel: 0 },
      ]);
    });

    it("does not reuse the id of a product that existed before it", () => {
      runMigrations(db);

      db.$client.exec("DELETE FROM products WHERE id = 9");
      const { lastInsertRowid } = db.$client
        .prepare(
          "INSERT INTO products (name, sku, unit, reorder_point, created_at) VALUES ('Bowl', 'BOWL-1', 'pcs', 0, 9000)",
        )
        .run();

      expect(lastInsertRowid).toBe(10);
    });

    // A known limitation (ADR-0003): the database holds no record of these ids.
    it.each([
      ["the highest id", "id = 9", 6],
      ["all ids", "id > 0", 1],
    ])(
      "cannot protect ids freed before it (%s), but protects ids freed after it",
      (_case, deleted, firstNewId) => {
        const insertProduct = () =>
          db.$client
            .prepare(
              "INSERT INTO products (name, sku, unit, reorder_point, created_at) VALUES ('Bowl', 'BOWL-1', 'pcs', 0, 9000)",
            )
            .run().lastInsertRowid;
        const deleteBowl = () =>
          db.$client.exec("DELETE FROM products WHERE sku = 'BOWL-1'");
        // Only products without movements can be deleted.
        db.$client.exec("DELETE FROM stock_movements");
        db.$client.exec(`DELETE FROM products WHERE ${deleted}`);

        runMigrations(db);

        expect(insertProduct()).toBe(firstNewId);
        deleteBowl();
        expect(insertProduct()).toBe(firstNewId + 1);
      },
    );

    it.each([
      [
        "a taken SKU",
        "INSERT INTO products (name, sku, unit, reorder_point, created_at) VALUES ('Mug', 'MUG-1', 'pcs', 0, 9000)",
        /UNIQUE/,
      ],
      [
        "a negative reorder point",
        "INSERT INTO products (name, sku, unit, reorder_point, created_at) VALUES ('Mug', 'MUG-3', 'pcs', -1, 9000)",
        /CHECK/,
      ],
      [
        "the deletion of a product with movements",
        "DELETE FROM products WHERE id = 2",
        /FOREIGN KEY/,
      ],
    ])("still refuses %s", (_case, sqlText, message) => {
      runMigrations(db);

      expect(() => db.$client.exec(sqlText)).toThrow(message);
    });
  });
});
