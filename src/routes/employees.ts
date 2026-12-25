import { Router } from "express";
import {
  createEmployee,
  listEmployees,
  type EmployeeRecord,
} from "../employees/employees.js";
import { requireRole } from "../http/require-role.js";
import type { AuthDeps } from "./auth.js";
import { parseCreateEmployeeBody } from "../validation.js";

export type EmployeesDeps = Pick<AuthDeps, "db" | "now" | "scrypt">;

function toEmployeeJson(employee: EmployeeRecord) {
  return {
    id: employee.id,
    username: employee.username,
    role: employee.role,
    createdAt: employee.createdAt.toISOString(),
    deactivatedAt: employee.deactivatedAt?.toISOString() ?? null,
  };
}

/** Employee management: mounted after `requireAuth`. */
export function employeesRouter({ db, now, scrypt }: EmployeesDeps): Router {
  const router = Router();

  router.post("/employees", requireRole("admin"), async (req, res) => {
    const input = parseCreateEmployeeBody(req.body);
    const employee = await createEmployee(db, input, { scrypt, now });
    res.status(201).json(toEmployeeJson(employee));
  });

  router.get("/employees", requireRole("admin"), (_req, res) => {
    res.status(200).json(listEmployees(db).map(toEmployeeJson));
  });

  return router;
}
