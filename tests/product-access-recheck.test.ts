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
import { ActorSessionEndedError } from "../src/stock/actor.js";
import { createProduct, listProducts } from "../src/stock/products.js";
import { TEST_SCRYPT, createClock, createTestDb } from "./helpers.js";

const PASSWORD = "correct horse battery";

// Seam 2: through HTTP in one process nothing can change between the session
// check and the transaction, because the handler is synchronous.
describe("createProduct re-checks the actor", () => {
  let db: Db;
  let clock: ReturnType<typeof createClock>;

  beforeEach(() => {
    db = createTestDb();
    clock = createClock();
  });

  afterEach(() => {
    if (db.$client.open) db.$client.close();
  });

  const input = { name: "Blue mug", sku: "MUG-1", reorderPoint: 5 };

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
    return { admin, other, keeper, ...signIn(admin.id) };
  };

  const create = (actor: { employeeId: number; sessionId: string }) =>
    createProduct(db, input, actor, clock.now());

  it("creates the product for an active admin with a valid session", async () => {
    const { actor } = await seed();

    const product = create(actor);

    expect(listProducts(db)).toEqual([product]);
  });

  it("refuses a deactivated admin", async () => {
    const { admin, other, actor } = await seed();
    deactivateEmployee(db, other.id, admin.id, clock.now());

    expect(() => create(actor)).toThrow(ActorSessionEndedError);
    expect(listProducts(db)).toEqual([]);
  });

  it("refuses a deactivated admin whose session row still exists", async () => {
    const { admin, actor } = await seed();
    db.update(employees)
      .set({ deactivatedAt: clock.now() })
      .where(eq(employees.id, admin.id))
      .run();

    expect(() => create(actor)).toThrow(ActorSessionEndedError);
    expect(listProducts(db)).toEqual([]);
  });

  it("refuses a deleted session", async () => {
    const { token, actor } = await seed();
    deleteSession(db, token);

    expect(() => create(actor)).toThrow(ActorSessionEndedError);
    expect(listProducts(db)).toEqual([]);
  });

  it("refuses a session from the moment it expires", async () => {
    const { actor } = await seed();
    clock.advance(SESSION_TTL_MS);

    expect(() => create(actor)).toThrow(ActorSessionEndedError);
    expect(listProducts(db)).toEqual([]);
  });

  it("refuses a session of another active admin", async () => {
    const { admin, other } = await seed();
    const { sessionId } = signIn(other.id).actor;

    expect(() => create({ employeeId: admin.id, sessionId })).toThrow(
      ActorSessionEndedError,
    );
    expect(listProducts(db)).toEqual([]);
  });

  it("refuses an admin demoted to keeper", async () => {
    const { admin, actor } = await seed();
    db.update(employees)
      .set({ role: "keeper" })
      .where(eq(employees.id, admin.id))
      .run();

    expect(() => create(actor)).toThrow(ActorNotAllowedError);
    expect(listProducts(db)).toEqual([]);
  });

  it("refuses a keeper with a valid session", async () => {
    const { keeper } = await seed();

    expect(() => create(signIn(keeper.id).actor)).toThrow(ActorNotAllowedError);
    expect(listProducts(db)).toEqual([]);
  });

  it("refuses a deactivated admin before it checks the SKU", async () => {
    const { admin, other, actor } = await seed();
    const existing = create(actor);
    deactivateEmployee(db, other.id, admin.id, clock.now());

    expect(() => create(actor)).toThrow(ActorSessionEndedError);
    expect(listProducts(db)).toEqual([existing]);
  });
});
