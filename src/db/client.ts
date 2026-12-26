import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { sql } from "drizzle-orm";
import {
  drizzle,
  type BetterSQLite3Database,
} from "drizzle-orm/better-sqlite3";
import { readMigrationFiles } from "drizzle-orm/migrator";
import * as schema from "./schema.js";

export type Db = BetterSQLite3Database<typeof schema> & {
  $client: Database.Database;
};

/** Migrations folder at the project root; resolves the same from src/db and dist/db. */
export const DEFAULT_MIGRATIONS_FOLDER = fileURLToPath(
  new URL("../../drizzle", import.meta.url),
);

export function createDb(databasePath: string): Db {
  if (databasePath !== ":memory:") {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  }
  return drizzle(new Database(databasePath), { schema });
}

function checkForeignKeys(db: Db): void {
  const violations = db.$client.pragma("foreign_key_check") as {
    table: string;
    rowid: number | null;
    parent: string;
  }[];
  const [first] = violations;
  if (first) {
    throw new Error(
      `${violations.length} foreign key violation(s) after migrations, the first in "${first.table}" (rowid ${first.rowid}) referencing "${first.parent}".`,
    );
  }
}

/**
 * Applies pending migrations, all in one transaction.
 *
 * Skips silently when no migrations were generated yet (no meta/_journal.json),
 * so the app can start before the first table exists. Errors from existing
 * migrations are not caught.
 *
 * Foreign keys are off while migrations run: a migration that rebuilds a
 * referenced table has to drop the old one. SQLite ignores the PRAGMA in the
 * migration file, because it runs in a transaction, so it is set here. It is
 * set back to ON afterwards, also when a migration throws.
 *
 * Throws if the database holds a foreign key violation after the migrations.
 * The check runs before the commit, so a violation rolls all of them back.
 * Drizzle's own migrate() commits by itself and leaves no place for the check.
 *
 * @returns true if migrations ran, false if there were none.
 */
export function runMigrations(
  db: Db,
  migrationsFolder: string = DEFAULT_MIGRATIONS_FOLDER,
): boolean {
  const journalPath = path.join(migrationsFolder, "meta", "_journal.json");
  if (!fs.existsSync(journalPath)) {
    return false;
  }
  db.$client.pragma("foreign_keys = OFF");
  try {
    db.transaction(
      () => {
        applyPendingMigrations(db, migrationsFolder);
        checkForeignKeys(db);
      },
      { behavior: "immediate" },
    );
  } finally {
    db.$client.pragma("foreign_keys = ON");
  }
  return true;
}

/**
 * Does what Drizzle's migrate() does, without its transaction. Keeps the same
 * bookkeeping table, so databases migrated by migrate() continue to work.
 */
function applyPendingMigrations(db: Db, migrationsFolder: string): void {
  db.run(sql`CREATE TABLE IF NOT EXISTS __drizzle_migrations (
    id SERIAL PRIMARY KEY,
    hash text NOT NULL,
    created_at numeric
  )`);
  const last = db.get<{ created_at: number } | undefined>(
    sql`SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1`,
  );
  for (const migration of readMigrationFiles({ migrationsFolder })) {
    if (last && Number(last.created_at) >= migration.folderMillis) continue;
    for (const statement of migration.sql) db.run(sql.raw(statement));
    db.run(
      sql`INSERT INTO __drizzle_migrations (hash, created_at) VALUES (${migration.hash}, ${migration.folderMillis})`,
    );
  }
}
