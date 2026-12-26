import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  SESSION_TTL_MS,
  createSession,
  deleteSession,
  hashToken,
} from "../src/auth/sessions.js";
import type { Db } from "../src/db/client.js";
import { employees } from "../src/db/schema.js";
import {
  ActorNotAllowedError,
  createAdmin,
  createEmployee,
  deactivateEmployee,
} from "../src/employees/employees.js";
import {
  ActorSessionEndedError,
  type ActorContext,
} from "../src/stock/actor.js";
import {
  listMovements,
  recordCorrection,
  recordReceipt,
} from "../src/stock/movements.js";
import { createProduct, getProduct } from "../src/stock/products.js";
import type { CorrectionInput } from "../src/validation.js";
import { TEST_SCRYPT, createClock, createTestDb } from "./helpers.js";

const PASSWORD = "correct horse battery";

// Seam 2: through HTTP in one process nothing can change between the session
// check and the transaction, because the handler is synchronous.
describe("recordCorrection re-checks the actor", () => {
  let db: Db;
  let clock: ReturnType<typeof createClock>;

  beforeEach(() => {
    db = createTestDb();
    clock = createClock();
  });

  afterEach(() => {
    if (db.$client.open) db.$client.close();
  });

  const signIn = (employeeId: number) => {
    const token = createSession(db, employeeId, clock.now());
    return { token, actor: { employeeId, sessionId: hashToken(token) } };
  };

  /**
   * A product with a stock level of 3 and three signed-in employees: the
   * acting admin, another admin and a keeper.
   */
  const seed = async () => {
    const options = { scrypt: TEST_SCRYPT, now: clock.now };
    const admin = await createAdmin(db, "admin", PASSWORD, options);
    const otherAdmin = await createEmployee(
      db,
      { username: "petro", password: PASSWORD, role: "admin" },
      options,
    );
    const keeper = await createEmployee(
      db,
      { username: "olena", password: PASSWORD, role: "keeper" },
      options,
    );
    const session = signIn(admin.id);
    const { id: productId } = createProduct(
      db,
      { name: "Blue mug", sku: "MUG-1", reorderPoint: 5 },
      session.actor,
      clock.now(),
    );
    recordReceipt(db, productId, { quantity: 3 }, session.actor, clock.now());
    return {
      admin,
      otherAdmin,
      otherAdminActor: signIn(otherAdmin.id).actor,
      keeperActor: signIn(keeper.id).actor,
      productId,
      ...session,
    };
  };

  const record = (
    productId: number,
    actor: ActorContext,
    override: Partial<CorrectionInput> = {},
  ) =>
    recordCorrection(
      db,
      productId,
      { direction: "decrease", quantity: 2, reason: "Miscounted", ...override },
      actor,
      clock.now(),
    );

  const expectRefused = (
    productId: number,
    actor: ActorContext,
    error: typeof ActorSessionEndedError | typeof ActorNotAllowedError,
  ) => {
    for (const override of [
      {},
      // The re-check comes before the checks of the stock and the reference.
      { quantity: 4 },
      { correctsMovementId: 999999 },
    ]) {
      expect(() => record(productId, actor, override)).toThrow(error);
    }
    expect(() => record(999999, actor)).toThrow(error);
    expect(listMovements(db, productId)).toHaveLength(1);
    expect(getProduct(db, productId).stockLevel).toBe(3);
  };

  it("records the correction for an active admin with a valid session", async () => {
    const { admin, actor, productId } = await seed();

    const correction = record(productId, actor);

    expect(correction.recordedBy).toEqual({ id: admin.id, username: "admin" });
    expect(correction.stockLevelAfter).toBe(1);
    expect(getProduct(db, productId).stockLevel).toBe(1);
  });

  it("refuses a deactivated admin", async () => {
    const { admin, otherAdmin, actor, productId } = await seed();
    deactivateEmployee(db, otherAdmin.id, admin.id, clock.now());

    expectRefused(productId, actor, ActorSessionEndedError);
  });

  it("refuses a deactivated admin whose session row still exists", async () => {
    const { admin, actor, productId } = await seed();
    db.update(employees)
      .set({ deactivatedAt: clock.now() })
      .where(eq(employees.id, admin.id))
      .run();

    expectRefused(productId, actor, ActorSessionEndedError);
  });

  it("refuses a deleted session", async () => {
    const { token, actor, productId } = await seed();
    deleteSession(db, token);

    expectRefused(productId, actor, ActorSessionEndedError);
  });

  it("refuses a session from the moment it expires", async () => {
    const { actor, productId } = await seed();
    clock.advance(SESSION_TTL_MS);

    expectRefused(productId, actor, ActorSessionEndedError);
  });

  it("refuses a session of another active admin", async () => {
    const { admin, otherAdminActor, productId } = await seed();

    expectRefused(
      productId,
      { employeeId: admin.id, sessionId: otherAdminActor.sessionId },
      ActorSessionEndedError,
    );
  });

  it("refuses an admin demoted to keeper", async () => {
    const { admin, actor, productId } = await seed();
    db.update(employees)
      .set({ role: "keeper" })
      .where(eq(employees.id, admin.id))
      .run();

    expectRefused(productId, actor, ActorNotAllowedError);
  });

  it("refuses a keeper", async () => {
    const { keeperActor, productId } = await seed();

    expectRefused(productId, keeperActor, ActorNotAllowedError);
  });
});
