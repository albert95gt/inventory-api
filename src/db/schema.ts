import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

export const ROLES = ["admin", "keeper"] as const;
export type Role = (typeof ROLES)[number];

export const UNITS = ["pcs"] as const;
export type Unit = (typeof UNITS)[number];

export const employees = sqliteTable("employees", {
  id: integer("id").primaryKey(),
  /** Stored lowercase, so the unique constraint ignores letter case. */
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: text("role", { enum: ROLES }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  /** NULL means the employee is active. */
  deactivatedAt: integer("deactivated_at", { mode: "timestamp_ms" }),
});

export const sessions = sqliteTable(
  "sessions",
  {
    /** SHA-256 (hex) of the session token. The token itself is never stored. */
    id: text("id").primaryKey(),
    employeeId: integer("employee_id")
      .notNull()
      .references(() => employees.id),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("sessions_employee_id_idx").on(table.employeeId)],
);

/** There is no stock column: the stock level is derived (ADR-0003). */
export const products = sqliteTable(
  "products",
  {
    id: integer("id").primaryKey(),
    name: text("name").notNull(),
    /** Stored upper case, so the unique constraint ignores letter case. */
    sku: text("sku").notNull().unique(),
    unit: text("unit", { enum: UNITS }).notNull(),
    reorderPoint: integer("reorder_point").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    check("products_reorder_point_check", sql`${table.reorderPoint} >= 0`),
  ],
);
