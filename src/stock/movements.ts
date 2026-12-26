import { asc, eq, getTableColumns, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import {
  ROLES,
  employees,
  stockMovements,
  type Direction,
  type MovementKind,
} from "../db/schema.js";
import {
  ValidationError,
  checkNote,
  checkQuantity,
  type FieldError,
  type ReceiptInput,
} from "../validation.js";
import { writeAsActor, type ActorContext } from "./actor.js";
import { getProduct, signedQuantity } from "./products.js";

export interface Movement {
  id: number;
  productId: number;
  kind: MovementKind;
  /** Null except for corrections. */
  direction: Direction | null;
  quantity: number;
  /** Null for corrections: they have a reason instead. */
  note: string | null;
  /** Null except for corrections. */
  reason: string | null;
  correctsMovementId: number | null;
  recordedAt: Date;
  recordedBy: { id: number; username: string };
  /** The product's stock level right after this movement. */
  stockLevelAfter: number;
}

/**
 * Records a receipt. Trims the note and throws ProductNotFoundError for an
 * unknown product. Any role may record it.
 */
export function recordReceipt(
  db: Db,
  productId: number,
  { quantity, note }: ReceiptInput,
  actor: ActorContext,
  now: Date,
): Movement {
  const trimmedNote = note?.trim();
  const errors = [
    checkQuantity(quantity),
    trimmedNote === undefined ? undefined : checkNote(trimmedNote),
  ].filter((error): error is FieldError => error !== undefined);
  if (errors.length > 0) throw new ValidationError(errors);
  return writeAsActor(db, actor, ROLES, now, (tx, employee) => {
    const { stockLevel } = getProduct(tx, productId);
    const row = tx
      .insert(stockMovements)
      .values({
        productId,
        kind: "receipt",
        quantity,
        note: trimmedNote ?? null,
        recordedBy: employee.id,
        recordedAt: now,
      })
      .returning()
      .get();
    return {
      ...row,
      reason: null,
      recordedBy: employee,
      stockLevelAfter: stockLevel + quantity,
    };
  });
}

/**
 * Lists all movements of one product in the order they were recorded: by id
 * only, because `recordedAt` can go back with the server clock (ADR-0003).
 * Throws ProductNotFoundError for an unknown product.
 */
export function listMovements(db: Db, productId: number): Movement[] {
  getProduct(db, productId);
  return db
    .select({
      ...getTableColumns(stockMovements),
      recordedBy: { id: employees.id, username: employees.username },
      stockLevelAfter: sql<number>`sum(${signedQuantity}) over (order by ${stockMovements.id})`,
    })
    .from(stockMovements)
    .innerJoin(employees, eq(employees.id, stockMovements.recordedBy))
    .where(eq(stockMovements.productId, productId))
    .orderBy(asc(stockMovements.id))
    .all()
    .map((row) => ({ ...row, reason: null }));
}
