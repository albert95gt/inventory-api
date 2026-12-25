import { Router } from "express";
import { eq } from "drizzle-orm";
import {
  clearSessionCookie,
  readSessionCookie,
  setSessionCookie,
} from "../auth/cookie.js";
import {
  verifyDummyPassword,
  verifyPassword,
  type ScryptParams,
} from "../auth/password.js";
import {
  createSession,
  deleteExpiredSessions,
  deleteSession,
} from "../auth/sessions.js";
import type { Db } from "../db/client.js";
import { employees } from "../db/schema.js";
import { currentEmployee } from "../http/require-auth.js";
import { parseLoginBody } from "../validation.js";

export interface AuthDeps {
  db: Db;
  now: () => Date;
  scrypt: ScryptParams;
  cookieSecure: boolean;
}

/** Public auth routes: mounted before `requireAuth`. */
export function loginRouter({
  db,
  now,
  scrypt,
  cookieSecure,
}: AuthDeps): Router {
  const router = Router();

  router.post("/auth/login", async (req, res) => {
    const { username, password } = parseLoginBody(req.body);

    const employee = db
      .select()
      .from(employees)
      .where(eq(employees.username, username.toLowerCase()))
      .get();

    const valid = employee
      ? await verifyPassword(password, employee.passwordHash)
      : await verifyDummyPassword(password, scrypt);

    if (!employee || !valid || employee.deactivatedAt !== null) {
      res.status(401).json({ error: "invalid_credentials" });
      return;
    }

    const loginTime = now();
    deleteExpiredSessions(db, loginTime);
    const token = createSession(db, employee.id, loginTime);
    setSessionCookie(res, token, cookieSecure);
    res.status(200).json({
      id: employee.id,
      username: employee.username,
      role: employee.role,
    });
  });

  return router;
}

/** Auth routes that need a session: mounted after `requireAuth`. */
export function sessionRouter({
  db,
  cookieSecure,
}: Pick<AuthDeps, "db" | "cookieSecure">): Router {
  const router = Router();

  router.post("/auth/logout", (req, res) => {
    // requireAuth has already checked that the cookie holds a valid session.
    const token = readSessionCookie(req);
    if (token) deleteSession(db, token);
    clearSessionCookie(res, cookieSecure);
    res.status(204).end();
  });

  router.get("/auth/me", (_req, res) => {
    const { id, username, role } = currentEmployee(res);
    res.status(200).json({ id, username, role });
  });

  return router;
}
