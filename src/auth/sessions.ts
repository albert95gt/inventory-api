import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, lte } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { employees, sessions } from "../db/schema.js";
import type { EmployeeSummary } from "../employees/employees.js";

/** Session lifetime: 7 days. A session is never extended. */
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const TOKEN_BYTES = 32;

/** SHA-256 (hex) of a raw session token: the session's id in `sessions`. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Creates a session for an employee and returns the raw token.
 * Only the SHA-256 of the token is stored.
 */
export function createSession(db: Db, employeeId: number, now: Date): string {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  db.insert(sessions)
    .values({
      id: hashToken(token),
      employeeId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    })
    .run();
  return token;
}

/**
 * Finds the employee of a session by raw token.
 * Returns undefined for an unknown or expired session, and for a session
 * whose employee is deactivated.
 */
export function findSessionEmployee(
  db: Db,
  token: string,
  now: Date,
): EmployeeSummary | undefined {
  return db
    .select({
      id: employees.id,
      username: employees.username,
      role: employees.role,
    })
    .from(sessions)
    .innerJoin(employees, eq(employees.id, sessions.employeeId))
    .where(
      and(
        eq(sessions.id, hashToken(token)),
        gt(sessions.expiresAt, now),
        isNull(employees.deactivatedAt),
      ),
    )
    .get();
}

/** Deletes one session by raw token. */
export function deleteSession(db: Db, token: string): void {
  db.delete(sessions)
    .where(eq(sessions.id, hashToken(token)))
    .run();
}

/** Deletes every expired session of every employee. */
export function deleteExpiredSessions(db: Db, now: Date): void {
  db.delete(sessions).where(lte(sessions.expiresAt, now)).run();
}
