import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.js";
import { employees } from "../src/db/schema.js";
import { UsernameTakenError, createAdmin } from "../src/employees/employees.js";
import { ValidationError } from "../src/validation.js";
import { TEST_SCRYPT, createTestDb } from "./helpers.js";

const PASSWORD = "correct horse battery";

describe("createAdmin", () => {
  let db: Db;

  beforeEach(() => {
    db = createTestDb();
  });

  afterEach(() => {
    db.$client.close();
  });

  const create = (username: string, password = PASSWORD) =>
    createAdmin(db, username, password, { scrypt: TEST_SCRYPT });

  it("creates an active admin with a lowercase username", async () => {
    const admin = await create("Admin");

    expect(admin).toEqual({
      id: expect.any(Number),
      username: "admin",
      role: "admin",
    });
    const rows = db.select().from(employees).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: admin.id,
      username: "admin",
      role: "admin",
      deactivatedAt: null,
    });
    expect(rows[0]?.createdAt).toBeInstanceOf(Date);
  });

  it("works when an admin already exists", async () => {
    await create("first");

    await create("second");

    expect(db.select().from(employees).all()).toHaveLength(2);
  });

  it("fails on a taken username in any letter case", async () => {
    await create("admin");

    await expect(create("ADMIN")).rejects.toBeInstanceOf(UsernameTakenError);
    expect(db.select().from(employees).all()).toHaveLength(1);
  });

  it.each([
    ["11 characters", "a".repeat(11)],
    ["129 characters", "a".repeat(129)],
  ])("rejects a password of %s", async (_label, password) => {
    const error = await create("admin", password).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).details).toEqual([
      { field: "password", message: expect.any(String) },
    ]);
    expect(db.select().from(employees).all()).toHaveLength(0);
  });

  it.each([
    ["12 characters", "a".repeat(12)],
    ["128 characters", "a".repeat(128)],
  ])("accepts a password of %s", async (_label, password) => {
    await expect(create("admin", password)).resolves.toMatchObject({
      username: "admin",
    });
  });

  it.each([
    ["2 characters", "ab"],
    ["33 characters", "a".repeat(33)],
    ["a space", "ad min"],
    ["a character outside a-z, 0-9, ., _, -", "admin!"],
    ["leading whitespace (not trimmed)", " admin"],
  ])("rejects a username with %s", async (_label, username) => {
    const error = await create(username).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).details).toEqual([
      { field: "username", message: expect.any(String) },
    ]);
  });

  it.each([
    ["3 characters", "abc"],
    ["32 characters", "a".repeat(32)],
    ["digits, dots, underscores and hyphens", "a.b_c-1"],
  ])("accepts a username with %s", async (_label, username) => {
    await expect(create(username)).resolves.toMatchObject({
      username: username.toLowerCase(),
    });
  });
});
