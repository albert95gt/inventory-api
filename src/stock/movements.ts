import { and, asc, eq, getTableColumns, sql } from "drizzle-orm";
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
  checkCorrectsMovementId,
  checkNote,
  checkQuantity,
  checkReason,
  type CorrectionInput,
  type FieldError,
  type ReceiptOrWriteOffInput,
} from "../validation.js";
import { writeAsActor, type ActorContext, type Tx } from "./actor.js";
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
    return insertMovement(tx, stockLevel, employee, {
      productId,
      kind,
      quantity,
      note: trimmedNote ?? null,
      recordedAt: now,
    });
  });
}

/**
 * Records a correction, which fixes a mistake without changing history. Trims
 * the reason. Throws ProductNotFoundError for an unknown product,
 * ValidationError when `correctsMovementId` is not a movement of the same
 * product, and InsufficientStockError when a decrease would take more than the
 * stock level. Needs an admin.
 */
export function recordCorrection(
  db: Db,
  productId: number,
  { direction, quantity, reason, correctsMovementId }: CorrectionInput,
  actor: ActorContext,
  now: Date,
): Movement {
  const trimmedReason = reason.trim();
  const errors = [
    checkQuantity(quantity),
    checkReason(trimmedReason),
    correctsMovementId === undefined
      ? undefined
      : checkCorrectsMovementId(correctsMovementId),
  ].filter((error): error is FieldError => error !== undefined);
  if (errors.length > 0) throw new ValidationError(errors);
  return writeAsActor(db, actor, ["admin"], now, (tx, employee) => {
    const { stockLevel } = getProduct(tx, productId);
    if (correctsMovementId !== undefined) {
      const corrected = tx
        .select({ id: stockMovements.id })
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.id, correctsMovementId),
            eq(stockMovements.productId, productId),
          ),
        )
        .get();
      if (!corrected) {
        throw new ValidationError([
          {
            field: "correctsMovementId",
            message: "must be a movement of the same product",
          },
        ]);
      }
    }
    return insertMovement(tx, stockLevel, employee, {
      productId,
      kind: "correction",
      direction,
      quantity,
      note: trimmedReason,
      correctsMovementId: correctsMovementId ?? null,
      recordedAt: now,
    });
  });
}

/**
 * Inserts a movement of any kind. Throws InsufficientStockError when it would
 * make the stock level negative. `stockLevel` is the product's level before
 * the movement, read in the same transaction.
 */
function insertMovement(
  tx: Tx,
  stockLevel: number,
  employee: { id: number; username: string },
  values: Omit<typeof stockMovements.$inferInsert, "id" | "recordedBy">,
): Movement {
  const { productId, kind, direction, quantity } = values;
  // The same rule as `signedQuantity`, which applies it to stored movements.
  const increases = kind === "receipt" || direction === "increase";
  const stockLevelAfter = increases
    ? stockLevel + quantity
    : stockLevel - quantity;
  if (stockLevelAfter < 0) throw new InsufficientStockError(productId);
  const row = tx
    .insert(stockMovements)
    .values({ ...values, recordedBy: employee.id })
    .returning()
    .get();
  return {
    ...row,
    ...toNoteAndReason(row),
    recordedBy: employee,
    stockLevelAfter,
  };
}

/** The `note` column holds the reason of a correction. */
function toNoteAndReason({
  kind,
  note,
}: Pick<Movement, "kind" | "note">): Pick<Movement, "note" | "reason"> {
  return kind === "correction"
    ? { note: null, reason: note }
    : { note, reason: null };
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
    .map((row) => ({ ...row, ...toNoteAndReason(row) }));
}
