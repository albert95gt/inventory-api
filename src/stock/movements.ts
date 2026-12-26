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
  type ReceiptOrWriteOffInput,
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

export class InsufficientStockError extends Error {
  constructor(productId: number) {
    super(`Product ${productId} does not have enough stock.`);
    this.name = "InsufficientStockError";
  }
}

/**
 * Records a receipt. Trims the note and throws ProductNotFoundError for an
 * unknown product. Any role may record it.
 */
export function recordReceipt(
  db: Db,
  productId: number,
  input: ReceiptOrWriteOffInput,
  actor: ActorContext,
  now: Date,
): Movement {
  return recordReceiptOrWriteOff(db, "receipt", productId, input, actor, now);
}

/**
 * Records a write-off. Trims the note and throws ProductNotFoundError for an
 * unknown product, and InsufficientStockError when it would take more than the
 * stock level. Any role may record it.
 */
export function recordWriteOff(
  db: Db,
  productId: number,
  input: ReceiptOrWriteOffInput,
  actor: ActorContext,
  now: Date,
): Movement {
  return recordReceiptOrWriteOff(db, "write_off", productId, input, actor, now);
}

function recordReceiptOrWriteOff(
  db: Db,
  kind: "receipt" | "write_off",
  productId: number,
  { quantity, note }: ReceiptOrWriteOffInput,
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
    const stockLevelAfter =
      kind === "receipt" ? stockLevel + quantity : stockLevel - quantity;
    if (stockLevelAfter < 0) throw new InsufficientStockError(productId);
    const row = tx
      .insert(stockMovements)
      .values({
        productId,
        kind,
        quantity,
        note: trimmedNote ?? null,
        recordedBy: employee.id,
        recordedAt: now,
      })
      .returning()
      .get();
    return { ...row, reason: null, recordedBy: employee, stockLevelAfter };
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
