import type { ErrorRequestHandler } from "express";
import {
  ActorNotAllowedError,
  CannotDeactivateSelfError,
  EmployeeNotFoundError,
  UsernameTakenError,
} from "../employees/employees.js";
import { ActorSessionEndedError } from "../stock/actor.js";
import { InsufficientStockError } from "../stock/movements.js";
import {
  ProductHasMovementsError,
  ProductNotFoundError,
  SkuTakenError,
} from "../stock/products.js";
import { ValidationError } from "../validation.js";

/** Client errors raised by the JSON body parser (`body-parser`), by type. */
const BODY_PARSER_ERRORS: Record<string, { status: number; error: string }> = {
  "entity.parse.failed": { status: 400, error: "invalid_json" },
  "entity.too.large": { status: 413, error: "payload_too_large" },
  "charset.unsupported": { status: 415, error: "unsupported_media_type" },
  "encoding.unsupported": { status: 415, error: "unsupported_media_type" },
};

/** Final error handler: mounted last in `createApp`. Never sends a stack trace. */
export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err instanceof ValidationError) {
    res.status(400).json({ error: "validation_failed", details: err.details });
    return;
  }
  if (err instanceof UsernameTakenError) {
    res.status(409).json({ error: "username_taken" });
    return;
  }
  if (err instanceof SkuTakenError) {
    res.status(409).json({ error: "sku_taken" });
    return;
  }
  if (err instanceof ProductHasMovementsError) {
    res.status(409).json({ error: "product_has_movements" });
    return;
  }
  if (err instanceof InsufficientStockError) {
    res.status(409).json({ error: "insufficient_stock" });
    return;
  }
  if (err instanceof ActorSessionEndedError) {
    res.status(401).json({ error: "unauthenticated" });
    return;
  }
  if (err instanceof ActorNotAllowedError) {
    res.status(403).json({ error: "forbidden" });
    return;
  }
  if (
    err instanceof EmployeeNotFoundError ||
    err instanceof ProductNotFoundError
  ) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  if (err instanceof CannotDeactivateSelfError) {
    res.status(409).json({ error: "cannot_deactivate_self" });
    return;
  }
  const type = (err as { type?: unknown } | null)?.type;
  const bodyError =
    typeof type === "string" && Object.hasOwn(BODY_PARSER_ERRORS, type)
      ? BODY_PARSER_ERRORS[type]
      : undefined;
  if (bodyError) {
    res.status(bodyError.status).json({ error: bodyError.error });
    return;
  }
  console.error(err);
  res.status(500).json({ error: "internal_error" });
};
