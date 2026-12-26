import { and, eq, gt, isNull } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { employees, sessions, type Role } from "../db/schema.js";
import { ActorNotAllowedError } from "../employees/employees.js";

/**
 * Who acts: the employee and the session that `requireAuth` accepted.
 * `sessionId` is the id stored in `sessions`, not the raw token.
 */
export interface ActorContext {
  employeeId: number;
  sessionId: string;
}

/**
 * The actor's session no longer exists, has expired or belongs to another
 * employee, or the actor is deactivated.
 */
export class ActorSessionEndedError extends Error {
  constructor(employeeId: number) {
    super(`Employee ${employeeId} no longer has a valid session.`);
    this.name = "ActorSessionEndedError";
  }
}

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Runs `write` in an IMMEDIATE transaction, after checking inside it that the
 * actor still has access. Every stock write goes through here (ADR-0003):
 * the write lock is taken before the check, so another process cannot
 * deactivate the actor between the check and the write.
 *
 * `write` gets the acting employee as read inside the transaction.
 *
 * Throws ActorSessionEndedError when the session or the employee is no longer
 * valid, and ActorNotAllowedError when the employee has none of `roles`.
 */
export function writeAsActor<T>(
  db: Db,
  actor: ActorContext,
  roles: readonly Role[],
  now: Date,
  write: (tx: Tx, employee: { id: number; username: string }) => T,
): T {
  return db.transaction(
    (tx) => {
      const employee = tx
        .select({
          id: employees.id,
          username: employees.username,
          role: employees.role,
        })
        .from(sessions)
        .innerJoin(employees, eq(employees.id, sessions.employeeId))
        .where(
          and(
            eq(sessions.id, actor.sessionId),
            eq(sessions.employeeId, actor.employeeId),
            gt(sessions.expiresAt, now),
            isNull(employees.deactivatedAt),
          ),
        )
        .get();
      if (!employee) throw new ActorSessionEndedError(actor.employeeId);
      if (!roles.includes(employee.role)) {
        throw new ActorNotAllowedError(actor.employeeId);
      }
      return write(tx, { id: employee.id, username: employee.username });
    },
    { behavior: "immediate" },
  );
}
