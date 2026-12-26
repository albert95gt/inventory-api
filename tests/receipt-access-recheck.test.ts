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
  createAdmin,
  createEmployee,
  deactivateEmployee,
} from "../src/employees/employees.js";
import {
  ActorSessionEndedError,
  type ActorContext,
} from "../src/stock/actor.js";
import { recordReceipt } from "../src/stock/movements.js";
import { createProduct, getProduct } from "../src/stock/products.js";
import { TEST_SCRYPT, createClock, createTestDb } from "./helpers.js";

const PASSWORD = "correct horse battery";

// Seam 2: through HTTP in one process nothing can change between the session
// check and the transaction, because the handler is synchronous.
describe("recordReceipt re-checks the actor", () => {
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

  /** A product with a stock level of 3 and a signed-in admin and keeper. */
  const seed = async () => {
    const options = { scrypt: TEST_SCRYPT, now: clock.now };
    const admin = await createAdmin(db, "admin", PASSWORD, options);
    const keeper = await createEmployee(
      db,
      { username: "olena", password: PASSWORD, role: "keeper" },
      options,
    );
    const adminActor = signIn(admin.id).actor;
    const { id: productId } = createProduct(
      db,
      { name: "Blue mug", sku: "MUG-1", reorderPoint: 5 },
      adminActor,
      clock.now(),
    );
    record(productId, adminActor, 3);
    return { admin, keeper, adminActor, productId, ...signIn(keeper.id) };
  };

  const record = (productId: number, actor: ActorContext, quantity = 4) =>
    recordReceipt(db, productId, { quantity }, actor, clock.now());

  const expectRefused = (productId: number, actor: ActorContext) => {
    expect(() => record(productId, actor)).toThrow(ActorSessionEndedError);
    expect(getProduct(db, productId).stockLevel).toBe(3);
  };

  it("records the receipt for an active keeper with a valid session", async () => {
    const { keeper, actor, productId } = await seed();

    const receipt = record(productId, actor);

    expect(receipt.recordedBy).toEqual({ id: keeper.id, username: "olena" });
    expect(receipt.stockLevelAfter).toBe(7);
    expect(getProduct(db, productId).stockLevel).toBe(7);
  });

  it("refuses a deactivated employee", async () => {
    const { admin, keeper, actor, productId } = await seed();
    deactivateEmployee(db, admin.id, keeper.id, clock.now());

    expectRefused(productId, actor);
  });

  it("refuses a deactivated employee whose session row still exists", async () => {
    const { keeper, actor, productId } = await seed();
    db.update(employees)
      .set({ deactivatedAt: clock.now() })
      .where(eq(employees.id, keeper.id))
      .run();

    expectRefused(productId, actor);
  });

  it("refuses a deleted session", async () => {
    const { token, actor, productId } = await seed();
    deleteSession(db, token);

    expectRefused(productId, actor);
  });

  it("refuses a session from the moment it expires", async () => {
    const { actor, productId } = await seed();
    clock.advance(SESSION_TTL_MS);

    expectRefused(productId, actor);
  });

  it("refuses a session of another active employee", async () => {
    const { keeper, adminActor, productId } = await seed();

    expectRefused(productId, {
      employeeId: keeper.id,
      sessionId: adminActor.sessionId,
    });
  });

  it("still lets an admin demoted to keeper record a receipt", async () => {
    const { admin, adminActor, productId } = await seed();
    db.update(employees)
      .set({ role: "keeper" })
      .where(eq(employees.id, admin.id))
      .run();

    expect(record(productId, adminActor).stockLevelAfter).toBe(7);
  });

  it("refuses a deactivated employee before it looks for the product", async () => {
    const { admin, keeper, actor } = await seed();
    deactivateEmployee(db, admin.id, keeper.id, clock.now());

    expect(() => record(999999, actor)).toThrow(ActorSessionEndedError);
  });
});
