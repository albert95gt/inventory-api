import { hashPassword, type ScryptParams } from "../auth/password.js";
import type { Db } from "../db/client.js";
import { eq } from "drizzle-orm";
import { employees, type Role } from "../db/schema.js";
import {
  ValidationError,
  checkPassword,
  checkUsername,
  type FieldError,
} from "../validation.js";

export interface EmployeeSummary {
  id: number;
  username: string;
  role: Role;
}

export class UsernameTakenError extends Error {
  constructor(username: string) {
    super(`Username "${username}" is already taken.`);
    this.name = "UsernameTakenError";
  }
}

export interface CreateAdminOptions {
  /** scrypt cost. Tests pass a cheap cost. */
  scrypt?: ScryptParams;
}

/** Creates an active admin. Used by the `create-admin` CLI command. */
export async function createAdmin(
  db: Db,
  username: string,
  password: string,
  options: CreateAdminOptions = {},
): Promise<EmployeeSummary> {
  const normalized = username.toLowerCase();
  const errors = [checkUsername(normalized), checkPassword(password)].filter(
    (error): error is FieldError => error !== undefined,
  );
  if (errors.length > 0) throw new ValidationError(errors);
  const passwordHash = await hashPassword(password, options.scrypt);
  // Checked after the async hash, so the check and the insert run
  // synchronously together. The unique index is the final guard.
  const existing = db
    .select({ id: employees.id })
    .from(employees)
    .where(eq(employees.username, normalized))
    .get();
  if (existing) throw new UsernameTakenError(normalized);
  return db
    .insert(employees)
    .values({
      username: normalized,
      passwordHash,
      role: "admin",
      createdAt: new Date(),
    })
    .returning({
      id: employees.id,
      username: employees.username,
      role: employees.role,
    })
    .get();
}
