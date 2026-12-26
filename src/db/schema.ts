import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";

export const ROLES = ["admin", "keeper"] as const;
export type Role = (typeof ROLES)[number];

export const UNITS = ["pcs"] as const;
export type Unit = (typeof UNITS)[number];

export const MOVEMENT_KINDS = ["receipt", "write_off", "correction"] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];

export const DIRECTIONS = ["increase", "decrease"] as const;
export type Direction = (typeof DIRECTIONS)[number];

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
    /** AUTOINCREMENT: ids of deleted products are not reused (limits: ADR-0003). */
    id: integer("id").primaryKey({ autoIncrement: true }),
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

/** Rows are never changed or deleted (ADR-0003). */
export const stockMovements = sqliteTable(
  "stock_movements",
  {
    /** Grows with every insert: the order in which movements were recorded. */
    id: integer("id").primaryKey(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    kind: text("kind", { enum: MOVEMENT_KINDS }).notNull(),
    /** Set only for corrections. */
    direction: text("direction", { enum: DIRECTIONS }),
    /** Always positive: the kind and the direction decide the sign. */
    quantity: integer("quantity").notNull(),
    /** Optional note of a receipt or write-off; required reason of a correction. */
    note: text("note"),
    correctsMovementId: integer("corrects_movement_id").references(
      (): AnySQLiteColumn => stockMovements.id,
    ),
    recordedBy: integer("recorded_by")
      .notNull()
      .references(() => employees.id),
    recordedAt: integer("recorded_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("stock_movements_product_id_idx").on(table.productId),
    check("stock_movements_quantity_check", sql`${table.quantity} > 0`),
    check(
      "stock_movements_direction_check",
      sql`(${table.direction} is not null) = (${table.kind} = 'correction')`,
    ),
    check(
      "stock_movements_note_check",
      sql`${table.note} is not null or ${table.kind} <> 'correction'`,
    ),
  ],
);
