import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createSession, findSessionEmployee } from "../src/auth/sessions.js";
import type { Db } from "../src/db/client.js";
import { employees } from "../src/db/schema.js";
import {
  ActorNotAllowedError,
  createAdmin,
  createEmployee,
  deactivateEmployee,
  listEmployees,
} from "../src/employees/employees.js";
import { TEST_SCRYPT, createClock, createTestDb } from "./helpers.js";

const PASSWORD = "correct horse battery";

// Seam 4: through HTTP the acting admin cannot change between the session
// check and the transaction, because the handler is synchronous.
describe("deactivateEmployee re-checks the acting admin", () => {
  let db: Db;
  const clock = createClock();

  beforeEach(() => {
    db = createTestDb();
  });

  afterEach(() => {
    if (db.$client.open) db.$client.close();
  });

  const seed = async () => {
    const options = { scrypt: TEST_SCRYPT, now: clock.now };
    const admin = await createAdmin(db, "admin", PASSWORD, options);
    const keeper = await createEmployee(
      db,
      { username: "olena", password: PASSWORD, role: "keeper" },
      options,
    );
    const keeperToken = createSession(db, keeper.id, clock.now());
    return { admin, keeper, keeperToken };
  };

  it.each([
    ["is no longer an admin", { role: "keeper" as const }],
    ["is deactivated", { deactivatedAt: new Date("2026-01-01T00:00:00Z") }],
  ])("refuses when the acting admin %s", async (_case, change) => {
    const { admin, keeper, keeperToken } = await seed();
    db.update(employees).set(change).where(eq(employees.id, admin.id)).run();

    expect(() =>
      deactivateEmployee(db, admin.id, keeper.id, clock.now()),
    ).toThrow(ActorNotAllowedError);

    const target = listEmployees(db).find((e) => e.id === keeper.id);
    expect(target?.deactivatedAt).toBeNull();
    expect(findSessionEmployee(db, keeperToken, clock.now())?.id).toBe(
      keeper.id,
    );
  });

  it("refuses a demoted admin before the self-deactivation check", async () => {
    const { admin } = await seed();
    db.update(employees)
      .set({ role: "keeper" })
      .where(eq(employees.id, admin.id))
      .run();

    expect(() =>
      deactivateEmployee(db, admin.id, admin.id, clock.now()),
    ).toThrow(ActorNotAllowedError);
  });
});
