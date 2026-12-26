import Database from "better-sqlite3";
import { and, asc, eq, getTableColumns, ne, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { products, stockMovements, type Unit } from "../db/schema.js";
import {
  ValidationError,
  checkProductName,
  checkReorderPoint,
  checkSku,
  type FieldError,
  type NewProductInput,
  type ProductPatch,
} from "../validation.js";
import { writeAsActor, type ActorContext, type Tx } from "./actor.js";

export interface Product {
  id: number;
  name: string;
  sku: string;
  unit: Unit;
  reorderPoint: number;
  /** Derived from the stock movements, never stored (ADR-0003). */
  stockLevel: number;
  needsReorder: boolean;
  createdAt: Date;
}

export class SkuTakenError extends Error {
  constructor(sku: string) {
    super(`SKU "${sku}" is already taken.`);
    this.name = "SkuTakenError";
  }
}

export class ProductNotFoundError extends Error {
  constructor(id: number) {
    super(`Product ${id} does not exist.`);
    this.name = "ProductNotFoundError";
  }
}

export class ProductHasMovementsError extends Error {
  constructor(id: number) {
    super(`Product ${id} has stock movements.`);
    this.name = "ProductHasMovementsError";
  }
}

/** Adds the derived fields to a stored product. */
function toProduct({
  stockLevel,
  ...row
}: typeof products.$inferSelect & { stockLevel: number }): Product {
  return { ...row, stockLevel, needsReorder: stockLevel < row.reorderPoint };
}

/**
 * What a movement does to the stock level: receipts and increasing
 * corrections add, write-offs and decreasing corrections subtract.
 */
export const signedQuantity = sql<number>`case
  when ${stockMovements.kind} = 'receipt'
    or ${stockMovements.direction} = 'increase'
  then ${stockMovements.quantity}
  else -${stockMovements.quantity}
end`;

/** Selects products with their stock level. */
function selectProducts(db: Db | Tx) {
  return db
    .select({
      ...getTableColumns(products),
      stockLevel: sql<number>`coalesce(sum(${signedQuantity}), 0)`,
    })
    .from(products)
    .leftJoin(stockMovements, eq(stockMovements.productId, products.id))
    .groupBy(products.id);
}

/**
 * Creates a product. Trims the name, stores the SKU in upper case, and throws
 * SkuTakenError when the SKU is taken in any letter case. Needs an admin.
 */
export function createProduct(
  db: Db,
  { name, sku, reorderPoint, unit = "pcs" }: NewProductInput,
  actor: ActorContext,
  now: Date,
): Product {
  const trimmedName = name.trim();
  const errors = [
    checkProductName(trimmedName),
    checkSku(sku),
    checkReorderPoint(reorderPoint),
  ].filter((error): error is FieldError => error !== undefined);
  if (errors.length > 0) throw new ValidationError(errors);
  const storedSku = sku.toUpperCase();
  return writeAsActor(db, actor, ["admin"], now, (tx) => {
    const existing = tx
      .select({ id: products.id })
      .from(products)
      .where(eq(products.sku, storedSku))
      .get();
    if (existing) throw new SkuTakenError(storedSku);
    try {
      const row = tx
        .insert(products)
        .values({
          name: trimmedName,
          sku: storedSku,
          unit,
          reorderPoint,
          createdAt: now,
        })
        .returning()
        .get();
      // A new product has no movements yet.
      return toProduct({ ...row, stockLevel: 0 });
    } catch (error) {
      if (isSkuUniqueViolation(error)) throw new SkuTakenError(storedSku);
      throw error;
    }
  });
}

/**
 * Changes the given fields of a product (at least one); the others stay as
 * they are. Trims the name and stores the SKU in upper case. Throws ProductNotFoundError for
 * an unknown id, and SkuTakenError when another product has the SKU in any
 * letter case. Needs an admin.
 */
export function updateProduct(
  db: Db,
  id: number,
  { name, sku, reorderPoint, unit }: ProductPatch,
  actor: ActorContext,
  now: Date,
): Product {
  const trimmedName = name?.trim();
  const errors = [
    trimmedName === undefined ? undefined : checkProductName(trimmedName),
    sku === undefined ? undefined : checkSku(sku),
    reorderPoint === undefined ? undefined : checkReorderPoint(reorderPoint),
  ].filter((error): error is FieldError => error !== undefined);
  if (errors.length > 0) throw new ValidationError(errors);
  const storedSku = sku?.toUpperCase();
  return writeAsActor(db, actor, ["admin"], now, (tx) => {
    getProduct(tx, id);
    if (storedSku !== undefined) {
      const existing = tx
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.sku, storedSku), ne(products.id, id)))
        .get();
      if (existing) throw new SkuTakenError(storedSku);
    }
    try {
      // Drizzle leaves out undefined fields.
      tx.update(products)
        .set({ name: trimmedName, sku: storedSku, reorderPoint, unit })
        .where(eq(products.id, id))
        .run();
    } catch (error) {
      if (storedSku !== undefined && isSkuUniqueViolation(error)) {
        throw new SkuTakenError(storedSku);
      }
      throw error;
    }
    return getProduct(tx, id);
  });
}

/**
 * Deletes a product, which frees its SKU. Throws ProductNotFoundError for an
 * unknown id, and ProductHasMovementsError when the product has a movement.
 * Needs an admin.
 */
export function deleteProduct(
  db: Db,
  id: number,
  actor: ActorContext,
  now: Date,
): void {
  writeAsActor(db, actor, ["admin"], now, (tx) => {
    getProduct(tx, id);
    const movement = tx
      .select({ id: stockMovements.id })
      .from(stockMovements)
      .where(eq(stockMovements.productId, id))
      .limit(1)
      .get();
    if (movement) throw new ProductHasMovementsError(id);
    tx.delete(products).where(eq(products.id, id)).run();
  });
}

/**
 * True for SQLite's UNIQUE violation on `products.sku`. Also looks at
 * `cause`, in case drizzle wraps the driver error.
 */
function isSkuUniqueViolation(error: unknown): boolean {
  const candidates = [error, (error as { cause?: unknown } | null)?.cause];
  return candidates.some(
    (candidate) =>
      candidate instanceof Database.SqliteError &&
      candidate.code === "SQLITE_CONSTRAINT_UNIQUE" &&
      candidate.message.includes("products.sku"),
  );
}

/** Lists all products by SKU, ascending. */
export function listProducts(db: Db): Product[] {
  return selectProducts(db).orderBy(asc(products.sku)).all().map(toProduct);
}

/** Returns one product. Throws ProductNotFoundError for an unknown id. */
export function getProduct(db: Db | Tx, id: number): Product {
  const row = selectProducts(db).where(eq(products.id, id)).get();
  if (!row) throw new ProductNotFoundError(id);
  return toProduct(row);
}
