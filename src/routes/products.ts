import { Router } from "express";
import { currentActor } from "../http/require-auth.js";
import { requireRole } from "../http/require-role.js";
import {
  listMovements,
  recordCorrection,
  recordReceipt,
  recordWriteOff,
  type Movement,
} from "../stock/movements.js";
import {
  createProduct,
  deleteProduct,
  getProduct,
  listProducts,
  updateProduct,
  type Product,
} from "../stock/products.js";
import {
  parseCorrectionBody,
  parseCreateProductBody,
  parseIdParam,
  parseProductPatchBody,
  parseReceiptOrWriteOffBody,
} from "../validation.js";
import type { AuthDeps } from "./auth.js";

export type ProductsDeps = Pick<AuthDeps, "db" | "now">;

function toProductJson(product: Product) {
  return {
    id: product.id,
    name: product.name,
    sku: product.sku,
    unit: product.unit,
    reorderPoint: product.reorderPoint,
    stockLevel: product.stockLevel,
    needsReorder: product.needsReorder,
    createdAt: product.createdAt.toISOString(),
  };
}

function toMovementJson(movement: Movement) {
  return {
    id: movement.id,
    productId: movement.productId,
    kind: movement.kind,
    direction: movement.direction,
    quantity: movement.quantity,
    note: movement.note,
    reason: movement.reason,
    correctsMovementId: movement.correctsMovementId,
    recordedAt: movement.recordedAt.toISOString(),
    recordedBy: movement.recordedBy,
    stockLevelAfter: movement.stockLevelAfter,
  };
}

/** Products and their stock movements: mounted after `requireAuth`. */
export function productsRouter({ db, now }: ProductsDeps): Router {
  const router = Router();

  router.post("/products", requireRole("admin"), (req, res) => {
    const input = parseCreateProductBody(req.body);
    const product = createProduct(db, input, currentActor(res), now());
    res.status(201).json(toProductJson(product));
  });

  router.get("/products", (_req, res) => {
    res.status(200).json(listProducts(db).map(toProductJson));
  });

  router.get("/products/:id", (req, res) => {
    const product = getProduct(db, parseIdParam(req.params.id));
    res.status(200).json(toProductJson(product));
  });

  router.patch("/products/:id", requireRole("admin"), (req, res) => {
    const id = parseIdParam(req.params.id);
    const patch = parseProductPatchBody(req.body);
    const product = updateProduct(db, id, patch, currentActor(res), now());
    res.status(200).json(toProductJson(product));
  });

  router.delete("/products/:id", requireRole("admin"), (req, res) => {
    deleteProduct(db, parseIdParam(req.params.id), currentActor(res), now());
    res.status(204).end();
  });

  router.post("/products/:id/receipts", (req, res) => {
    const productId = parseIdParam(req.params.id);
    const input = parseReceiptOrWriteOffBody(req.body);
    const movement = recordReceipt(
      db,
      productId,
      input,
      currentActor(res),
      now(),
    );
    res.status(201).json(toMovementJson(movement));
  });

  router.post("/products/:id/write-offs", (req, res) => {
    const productId = parseIdParam(req.params.id);
    const input = parseReceiptOrWriteOffBody(req.body);
    const movement = recordWriteOff(
      db,
      productId,
      input,
      currentActor(res),
      now(),
    );
    res.status(201).json(toMovementJson(movement));
  });

  router.post("/products/:id/corrections", requireRole("admin"), (req, res) => {
    const productId = parseIdParam(req.params.id);
    const input = parseCorrectionBody(req.body);
    const movement = recordCorrection(
      db,
      productId,
      input,
      currentActor(res),
      now(),
    );
    res.status(201).json(toMovementJson(movement));
  });

  router.get("/products/:id/movements", (req, res) => {
    const movements = listMovements(db, parseIdParam(req.params.id));
    res.status(200).json(movements.map(toMovementJson));
  });

  return router;
}
