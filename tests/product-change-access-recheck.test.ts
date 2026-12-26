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
import { listMovements, recordReceipt } from "../src/stock/movements.js";
import {
  ProductHasMovementsError,
  ProductNotFoundError,
  createProduct,
  deleteProduct,
  listProducts,
  updateProduct,
  type Product,
} from "../src/stock/products.js";
import { TEST_SCRYPT, createClock, createTestDb } from "./helpers.js";

const PASSWORD = "correct horse battery";

const UNKNOWN_ID = 999999;

const CHANGES = [
  {
    name: "updateProduct",
    change: (db: Db, id: number, actor: ActorContext, now: Date) => {
      updateProduct(db, id, { name: "Red mug", sku: "MUG-2" }, actor, now);
    },
  },
  { name: "deleteProduct", change: deleteProduct },
];

// Seam 2: through HTTP in one process nothing can change between the session
// check and the transaction, because the handler is synchronous.
describe.each(CHANGES)("$name re-checks the actor", ({ change }) => {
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

  const seed = async () => {
    const options = { scrypt: TEST_SCRYPT, now: clock.now };
    const admin = await createAdmin(db, "admin", PASSWORD, options);
    const other = await createAdmin(db, "maria", PASSWORD, options);
    const keeper = await createEmployee(
      db,
      { username: "olena", password: PASSWORD, role: "keeper" },
      options,
    );
    const session = signIn(admin.id);
    const product = createProduct(
      db,
      { name: "Blue mug", sku: "MUG-1", reorderPoint: 5 },
      session.actor,
      clock.now(),
    );
    return { admin, other, keeper, product, ...session };
  };

  const expectRefused = (
    product: Product,
    actor: ActorContext,
    error: typeof ActorSessionEndedError | typeof ActorNotAllowedError,
  ) => {
    expect(() => change(db, product.id, actor, clock.now())).toThrow(error);
    expect(listProducts(db)).toEqual([product]);
  };

  it("changes the product for an active admin with a valid session", async () => {
    const { product, actor } = await seed();

    change(db, product.id, actor, clock.now());

    expect(listProducts(db)).not.toEqual([product]);
  });

  it("refuses a deactivated admin", async () => {
    const { admin, other, product, actor } = await seed();
    deactivateEmployee(db, other.id, admin.id, clock.now());

    expectRefused(product, actor, ActorSessionEndedError);
  });

  it("refuses a deactivated admin whose session row still exists", async () => {
    const { admin, product, actor } = await seed();
    db.update(employees)
      .set({ deactivatedAt: clock.now() })
      .where(eq(employees.id, admin.id))
      .run();

    expectRefused(product, actor, ActorSessionEndedError);
  });

  it("refuses a deleted session", async () => {
    const { token, product, actor } = await seed();
    deleteSession(db, token);

    expectRefused(product, actor, ActorSessionEndedError);
  });

  it("refuses a session from the moment it expires", async () => {
    const { product, actor } = await seed();
    clock.advance(SESSION_TTL_MS);

    expectRefused(product, actor, ActorSessionEndedError);
  });

  it("refuses a session of another active admin", async () => {
    const { admin, other, product } = await seed();
    const { sessionId } = signIn(other.id).actor;
    const actor = { employeeId: admin.id, sessionId };

    expectRefused(product, actor, ActorSessionEndedError);
  });

  it("refuses an admin demoted to keeper", async () => {
    const { admin, product, actor } = await seed();
    db.update(employees)
      .set({ role: "keeper" })
      .where(eq(employees.id, admin.id))
      .run();

    expectRefused(product, actor, ActorNotAllowedError);
  });

  it("refuses a keeper with a valid session", async () => {
    const { keeper, product } = await seed();
    const { actor } = signIn(keeper.id);

    expectRefused(product, actor, ActorNotAllowedError);
  });

  it("refuses a deactivated admin before it looks for the product", async () => {
    const { admin, other, actor } = await seed();
    expect(() => change(db, UNKNOWN_ID, actor, clock.now())).toThrow(
      ProductNotFoundError,
    );
    deactivateEmployee(db, other.id, admin.id, clock.now());

    expect(() => change(db, UNKNOWN_ID, actor, clock.now())).toThrow(
      ActorSessionEndedError,
    );
  });
});

describe("deleteProduct on a product with movements", () => {
  it("refuses a deactivated admin before it checks for movements", async () => {
    const db = createTestDb();
    const { now } = createClock();
    const options = { scrypt: TEST_SCRYPT, now };
    const admin = await createAdmin(db, "admin", PASSWORD, options);
    const other = await createAdmin(db, "maria", PASSWORD, options);
    const sessionId = hashToken(createSession(db, admin.id, now()));
    const actor = { employeeId: admin.id, sessionId };
    const input = { name: "Blue mug", sku: "MUG-1", reorderPoint: 5 };
    const { id } = createProduct(db, input, actor, now());
    recordReceipt(db, id, { quantity: 3 }, actor, now());
    expect(() => deleteProduct(db, id, actor, now())).toThrow(
      ProductHasMovementsError,
    );
    deactivateEmployee(db, other.id, admin.id, now());

    expect(() => deleteProduct(db, id, actor, now())).toThrow(
      ActorSessionEndedError,
    );
    expect(listProducts(db)).toHaveLength(1);
    expect(listMovements(db, id)).toHaveLength(1);
    db.$client.close();
  });
});
