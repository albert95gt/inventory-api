import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import {
  drizzle,
  type BetterSQLite3Database,
} from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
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

/**
 * Applies pending migrations.
 *
 * Skips silently when no migrations were generated yet (no meta/_journal.json),
 * so the app can start before the first table exists. Errors from existing
 * migrations are not caught.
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
  migrate(db, { migrationsFolder });
  return true;
}
