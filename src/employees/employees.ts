import Database from "better-sqlite3";
import { hashPassword, type ScryptParams } from "../auth/password.js";
import type { Db } from "../db/client.js";
import { asc, eq } from "drizzle-orm";
import { employees, type Role } from "../db/schema.js";
import {
  ValidationError,
  checkPassword,
  checkUsername,
  type FieldError,
  type NewEmployeeInput,
} from "../validation.js";

export interface EmployeeSummary {
  id: number;
  username: string;
  role: Role;
}

/** An employee as shown in employee management. */
export interface EmployeeRecord extends EmployeeSummary {
  createdAt: Date;
  /** null means the employee is active. */
  deactivatedAt: Date | null;
}

export class UsernameTakenError extends Error {
  constructor(username: string) {
    super(`Username "${username}" is already taken.`);
    this.name = "UsernameTakenError";
  }
}

export interface CreateEmployeeOptions {
  /** scrypt cost. Tests pass a cheap cost. */
  scrypt?: ScryptParams;
  /** Clock. Defaults to the system time. */
  now?: () => Date;
}

const RECORD_COLUMNS = {
  id: employees.id,
  username: employees.username,
  role: employees.role,
  createdAt: employees.createdAt,
  deactivatedAt: employees.deactivatedAt,
};

/**
 * Creates an active employee. Lowercases the username, validates username and
 * password, and throws UsernameTakenError when the username is taken.
 */
export async function createEmployee(
  db: Db,
  { username, password, role }: NewEmployeeInput,
  options: CreateEmployeeOptions = {},
): Promise<EmployeeRecord> {
  const normalized = username.toLowerCase();
  const errors = [checkUsername(normalized), checkPassword(password)].filter(
    (error): error is FieldError => error !== undefined,
  );
  if (errors.length > 0) throw new ValidationError(errors);
  const passwordHash = await hashPassword(password, options.scrypt);
  // Checked after the async hash, so the check and the insert run
  // synchronously together. The unique index is the final guard: another
  // writer to the same database file can still take the username first.
  const existing = db
    .select({ id: employees.id })
    .from(employees)
    .where(eq(employees.username, normalized))
    .get();
  if (existing) throw new UsernameTakenError(normalized);
  try {
    return db
      .insert(employees)
      .values({
        username: normalized,
        passwordHash,
        role,
        createdAt: options.now?.() ?? new Date(),
      })
      .returning(RECORD_COLUMNS)
      .get();
  } catch (error) {
    if (isUsernameUniqueViolation(error)) {
      throw new UsernameTakenError(normalized);
    }
    throw error;
  }
}

/**
 * True for SQLite's UNIQUE violation on `employees.username`. Also looks at
 * `cause`, in case drizzle wraps the driver error.
 */
function isUsernameUniqueViolation(error: unknown): boolean {
  const candidates = [error, (error as { cause?: unknown } | null)?.cause];
  return candidates.some(
    (candidate) =>
      candidate instanceof Database.SqliteError &&
      candidate.code === "SQLITE_CONSTRAINT_UNIQUE" &&
      candidate.message.includes("employees.username"),
  );
}

/** Lists all employees, deactivated ones included, oldest id first. */
export function listEmployees(db: Db): EmployeeRecord[] {
  return db
    .select(RECORD_COLUMNS)
    .from(employees)
    .orderBy(asc(employees.id))
    .all();
}

/** Options of `createAdmin`: the same as `createEmployee`. */
export type CreateAdminOptions = CreateEmployeeOptions;

/** Creates an active admin. Used by the `create-admin` CLI command. */
export async function createAdmin(
  db: Db,
  username: string,
  password: string,
  options: CreateAdminOptions = {},
): Promise<EmployeeSummary> {
  const {
    id,
    role,
    username: stored,
  } = await createEmployee(db, { username, password, role: "admin" }, options);
  return { id, username: stored, role };
}
