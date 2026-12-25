import type { ErrorRequestHandler } from "express";
import { UsernameTakenError } from "../employees/employees.js";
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
