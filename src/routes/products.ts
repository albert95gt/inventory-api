import { Router } from "express";
import { currentActor } from "../http/require-auth.js";
import { requireRole } from "../http/require-role.js";
import {
  createProduct,
  getProduct,
  listProducts,
  type Product,
} from "../stock/products.js";
import { parseCreateProductBody, parseIdParam } from "../validation.js";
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

/** Products: mounted after `requireAuth`. */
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

  return router;
}
