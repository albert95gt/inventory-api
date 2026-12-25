import { createDb, runMigrations, type Db } from "../src/db/client.js";
import type { ScryptParams } from "../src/auth/password.js";

/** Cheap scrypt parameters so tests do not spend time on hashing. */
export const TEST_SCRYPT: ScryptParams = { N: 16, r: 1, p: 1 };

export function createTestDb(): Db {
  const db = createDb(":memory:");
  runMigrations(db);
  return db;
}

/** A clock the test can move forward. */
export function createClock(start = new Date("2026-01-01T00:00:00.000Z")) {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    advance(ms: number) {
      current += ms;
    },
  };
}
