import type { RequestHandler, Response } from "express";
import { readSessionCookie } from "../auth/cookie.js";
import { findSessionEmployee, hashToken } from "../auth/sessions.js";
import type { Db } from "../db/client.js";
import type { EmployeeSummary } from "../employees/employees.js";
import type { ActorContext } from "../stock/actor.js";

/**
 * Rejects requests without a valid session with 401. Mounted once in
 * `createApp`, so every router mounted after it is protected.
 */
export function requireAuth(db: Db, now: () => Date): RequestHandler {
  return (req, res, next) => {
    const token = readSessionCookie(req);
    const employee = token ? findSessionEmployee(db, token, now()) : undefined;
    if (!token || !employee) {
      res.status(401).json({ error: "unauthenticated" });
      return;
    }
    res.locals.employee = employee;
    res.locals.sessionId = hashToken(token);
    next();
  };
}

/** The employee of the current session. Only valid after `requireAuth`. */
export function currentEmployee(res: Response): EmployeeSummary {
  const employee = res.locals.employee as EmployeeSummary | undefined;
  if (!employee) {
    throw new Error("currentEmployee() used on a route without requireAuth");
  }
  return employee;
}

/**
 * The current employee and the id of the session that `requireAuth` accepted,
 * for writes that check both again. Only valid after `requireAuth`.
 */
export function currentActor(res: Response): ActorContext {
  const { id: employeeId } = currentEmployee(res);
  return { employeeId, sessionId: res.locals.sessionId as string };
}
