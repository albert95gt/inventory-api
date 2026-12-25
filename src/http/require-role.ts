import type { RequestHandler } from "express";
import type { Role } from "../db/schema.js";
import { currentEmployee } from "./require-auth.js";

/**
 * Rejects employees without the given role with 403. Put it on each route
 * that needs it, so admin-only endpoints are obvious. Only valid after
 * `requireAuth`.
 */
export function requireRole(role: Role): RequestHandler {
  return (_req, res, next) => {
    if (currentEmployee(res).role !== role) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    next();
  };
}
