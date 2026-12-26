import {
  DIRECTIONS,
  ROLES,
  UNITS,
  type Direction,
  type Role,
  type Unit,
} from "./db/schema.js";

export interface FieldError {
  field: string;
  message: string;
}

export class ValidationError extends Error {
  constructor(readonly details: FieldError[]) {
    super("Validation failed.");
    this.name = "ValidationError";
  }
}

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 32;
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

const USERNAME_PATTERN = /^[a-z0-9._-]+$/;

/** Length in Unicode code points, so an emoji counts as one character. */
export function charLength(value: string): number {
  return [...value].length;
}

/** Checks a username that is already lowercased. Usernames are not trimmed. */
export function checkUsername(username: string): FieldError | undefined {
  const length = charLength(username);
  if (
    length < USERNAME_MIN ||
    length > USERNAME_MAX ||
    !USERNAME_PATTERN.test(username)
  ) {
    return {
      field: "username",
      message: `must be ${USERNAME_MIN}-${USERNAME_MAX} characters of a-z, 0-9, ".", "_" or "-"`,
    };
  }
  return undefined;
}

/** Checks a new password. Passwords are not trimmed. */
export function checkPassword(password: string): FieldError | undefined {
  const length = charLength(password);
  if (length < PASSWORD_MIN || length > PASSWORD_MAX) {
    return {
      field: "password",
      message: `must be ${PASSWORD_MIN}-${PASSWORD_MAX} characters`,
    };
  }
  return undefined;
}

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Returns one error per field that is not in `allowed`. */
export function checkUnknownFields(
  body: Record<string, unknown>,
  allowed: readonly string[],
): FieldError[] {
  return Object.keys(body)
    .filter((key) => !allowed.includes(key))
    .map((field) => ({ field, message: "unknown field" }));
}

export interface LoginInput {
  username: string;
  password: string;
}

/**
 * Validates a login body. Only checks shape and the maximum password length:
 * a username in a bad format must get 401 from the login itself, not 400.
 */
export function parseLoginBody(body: unknown): LoginInput {
  if (!isPlainObject(body)) {
    throw new ValidationError([
      { field: "body", message: "must be a JSON object" },
    ]);
  }
  const errors = checkUnknownFields(body, ["username", "password"]);
  const { username, password } = body;
  const usernameOk = typeof username === "string" && username !== "";
  const passwordOk = typeof password === "string" && password !== "";
  if (!usernameOk) {
    errors.push({ field: "username", message: "must be a non-empty string" });
  }
  if (!passwordOk) {
    errors.push({ field: "password", message: "must be a non-empty string" });
  } else if (charLength(password) > PASSWORD_MAX) {
    errors.push({
      field: "password",
      message: `must be at most ${PASSWORD_MAX} characters`,
    });
  }
  if (errors.length > 0 || !usernameOk || !passwordOk) {
    throw new ValidationError(errors);
  }
  return { username, password };
}

export interface NewEmployeeInput {
  username: string;
  password: string;
  role: Role;
}

const CREATE_EMPLOYEE_FIELDS = ["username", "password", "role"] as const;

function isRole(value: unknown): value is Role {
  return (ROLES as readonly unknown[]).includes(value);
}

/**
 * Validates a create-employee body and reports every invalid field at once.
 * The username is checked after lowercasing, but returned as sent:
 * `createEmployee` lowercases it.
 */
export function parseCreateEmployeeBody(body: unknown): NewEmployeeInput {
  if (!isPlainObject(body)) {
    throw new ValidationError([
      { field: "body", message: "must be a JSON object" },
    ]);
  }
  const errors = checkUnknownFields(body, CREATE_EMPLOYEE_FIELDS);
  const { username, password, role } = body;
  if (typeof username !== "string") {
    errors.push({ field: "username", message: "must be a string" });
  } else {
    const error = checkUsername(username.toLowerCase());
    if (error) errors.push(error);
  }
  if (typeof password !== "string") {
    errors.push({ field: "password", message: "must be a string" });
  } else {
    const error = checkPassword(password);
    if (error) errors.push(error);
  }
  if (!isRole(role)) {
    errors.push({
      field: "role",
      message: `must be one of: ${ROLES.join(", ")}`,
    });
  }
  if (
    errors.length > 0 ||
    typeof username !== "string" ||
    typeof password !== "string" ||
    !isRole(role)
  ) {
    throw new ValidationError(errors);
  }
  return { username, password, role };
}

export const PRODUCT_NAME_MAX = 200;
export const SKU_MAX = 64;
export const REORDER_POINT_MAX = 1_000_000;

const SKU_PATTERN = /^[A-Za-z0-9._-]+$/;

/** Checks a product name that is already trimmed. */
export function checkProductName(name: string): FieldError | undefined {
  const length = charLength(name);
  if (length < 1 || length > PRODUCT_NAME_MAX) {
    return {
      field: "name",
      message: `must be 1-${PRODUCT_NAME_MAX} characters after trimming`,
    };
  }
  return undefined;
}

/**
 * Checks an SKU as sent, before upper-casing: some non-ASCII letters become
 * ASCII in upper case. SKUs are not trimmed.
 */
export function checkSku(sku: string): FieldError | undefined {
  if (sku.length > SKU_MAX || !SKU_PATTERN.test(sku)) {
    return {
      field: "sku",
      message: `must be 1-${SKU_MAX} characters of A-Z, a-z, 0-9, ".", "_" or "-"`,
    };
  }
  return undefined;
}

export function checkReorderPoint(
  reorderPoint: number,
): FieldError | undefined {
  if (
    !Number.isInteger(reorderPoint) ||
    reorderPoint < 0 ||
    reorderPoint > REORDER_POINT_MAX
  ) {
    return {
      field: "reorderPoint",
      message: `must be an integer from 0 to ${REORDER_POINT_MAX}`,
    };
  }
  return undefined;
}

export interface NewProductInput {
  name: string;
  sku: string;
  reorderPoint: number;
  /** Defaults to `pcs`. */
  unit?: Unit | undefined;
}

const PRODUCT_FIELDS = ["name", "sku", "reorderPoint", "unit"] as const;

function isUnit(value: unknown): value is Unit {
  return (UNITS as readonly unknown[]).includes(value);
}

/**
 * Validates a create-product body and reports every invalid field at once.
 * The values are returned as sent: `createProduct` trims the name and
 * upper-cases the SKU.
 */
export function parseCreateProductBody(body: unknown): NewProductInput {
  if (!isPlainObject(body)) {
    throw new ValidationError([
      { field: "body", message: "must be a JSON object" },
    ]);
  }
  const errors = checkUnknownFields(body, PRODUCT_FIELDS);
  const { name, sku, reorderPoint, unit } = body;
  if (typeof name !== "string") {
    errors.push({ field: "name", message: "must be a string" });
  } else {
    const error = checkProductName(name.trim());
    if (error) errors.push(error);
  }
  if (typeof sku !== "string") {
    errors.push({ field: "sku", message: "must be a string" });
  } else {
    const error = checkSku(sku);
    if (error) errors.push(error);
  }
  if (typeof reorderPoint !== "number") {
    errors.push({ field: "reorderPoint", message: "must be a number" });
  } else {
    const error = checkReorderPoint(reorderPoint);
    if (error) errors.push(error);
  }
  const unitOk = unit === undefined || isUnit(unit);
  if (!unitOk) {
    errors.push({
      field: "unit",
      message: `must be one of: ${UNITS.join(", ")}`,
    });
  }
  if (
    errors.length > 0 ||
    typeof name !== "string" ||
    typeof sku !== "string" ||
    typeof reorderPoint !== "number" ||
    !unitOk
  ) {
    throw new ValidationError(errors);
  }
  return { name, sku, reorderPoint, unit };
}

/** What may change in a product. An absent field stays as it is. */
export type ProductPatch = {
  [Field in keyof NewProductInput]?: NewProductInput[Field] | undefined;
};

/**
 * Validates a patch-product body by the same rules as a create-product body,
 * and reports every invalid field at once. At least one field must be present.
 * The values are returned as sent: `updateProduct` trims the name and upper-cases the SKU.
 */
export function parseProductPatchBody(body: unknown): ProductPatch {
  if (!isPlainObject(body)) {
    throw new ValidationError([
      { field: "body", message: "must be a JSON object" },
    ]);
  }
  if (Object.keys(body).length === 0) {
    throw new ValidationError([
      { field: "body", message: "must have at least one field" },
    ]);
  }
  const errors = checkUnknownFields(body, PRODUCT_FIELDS);
  const { name, sku, reorderPoint, unit } = body;
  const nameOk = name === undefined || typeof name === "string";
  if (!nameOk) {
    errors.push({ field: "name", message: "must be a string" });
  } else if (name !== undefined) {
    const error = checkProductName(name.trim());
    if (error) errors.push(error);
  }
  const skuOk = sku === undefined || typeof sku === "string";
  if (!skuOk) {
    errors.push({ field: "sku", message: "must be a string" });
  } else if (sku !== undefined) {
    const error = checkSku(sku);
    if (error) errors.push(error);
  }
  const reorderPointOk =
    reorderPoint === undefined || typeof reorderPoint === "number";
  if (!reorderPointOk) {
    errors.push({ field: "reorderPoint", message: "must be a number" });
  } else if (reorderPoint !== undefined) {
    const error = checkReorderPoint(reorderPoint);
    if (error) errors.push(error);
  }
  const unitOk = unit === undefined || isUnit(unit);
  if (!unitOk) {
    errors.push({
      field: "unit",
      message: `must be one of: ${UNITS.join(", ")}`,
    });
  }
  if (errors.length > 0 || !nameOk || !skuOk || !reorderPointOk || !unitOk) {
    throw new ValidationError(errors);
  }
  return { name, sku, reorderPoint, unit };
}

export const QUANTITY_MAX = 1_000_000;
export const NOTE_MAX = 500;

export function checkQuantity(quantity: number): FieldError | undefined {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > QUANTITY_MAX) {
    return {
      field: "quantity",
      message: `must be an integer from 1 to ${QUANTITY_MAX}`,
    };
  }
  return undefined;
}

/** Checks a note that is already trimmed. */
export function checkNote(note: string): FieldError | undefined {
  const length = charLength(note);
  if (length < 1 || length > NOTE_MAX) {
    return {
      field: "note",
      message: `must be 1-${NOTE_MAX} characters after trimming`,
    };
  }
  return undefined;
}

/** A receipt and a write-off take the same input. */
export interface ReceiptOrWriteOffInput {
  quantity: number;
  note?: string | undefined;
}

const RECEIPT_OR_WRITE_OFF_FIELDS = ["quantity", "note"] as const;

/**
 * Validates a receipt or write-off body and reports every invalid field at
 * once. The note is returned as sent: `recordReceipt` and `recordWriteOff`
 * trim it.
 */
export function parseReceiptOrWriteOffBody(
  body: unknown,
): ReceiptOrWriteOffInput {
  if (!isPlainObject(body)) {
    throw new ValidationError([
      { field: "body", message: "must be a JSON object" },
    ]);
  }
  const errors = checkUnknownFields(body, RECEIPT_OR_WRITE_OFF_FIELDS);
  const { quantity, note } = body;
  if (typeof quantity !== "number") {
    errors.push({ field: "quantity", message: "must be a number" });
  } else {
    const error = checkQuantity(quantity);
    if (error) errors.push(error);
  }
  const noteOk = note === undefined || typeof note === "string";
  if (!noteOk) {
    errors.push({ field: "note", message: "must be a string" });
  } else if (note !== undefined) {
    const error = checkNote(note.trim());
    if (error) errors.push(error);
  }
  if (errors.length > 0 || typeof quantity !== "number" || !noteOk) {
    throw new ValidationError(errors);
  }
  return { quantity, note };
}

export const REASON_MAX = 500;

/** Checks a reason that is already trimmed. */
export function checkReason(reason: string): FieldError | undefined {
  const length = charLength(reason);
  if (length < 1 || length > REASON_MAX) {
    return {
      field: "reason",
      message: `must be 1-${REASON_MAX} characters after trimming`,
    };
  }
  return undefined;
}

/** Checks the format only: whether the movement exists needs the database. */
export function checkCorrectsMovementId(id: number): FieldError | undefined {
  if (!Number.isSafeInteger(id) || id <= 0) {
    return {
      field: "correctsMovementId",
      message: "must be a positive integer",
    };
  }
  return undefined;
}

export interface CorrectionInput {
  direction: Direction;
  quantity: number;
  reason: string;
  /** The movement this correction fixes, if there is a single one. */
  correctsMovementId?: number | undefined;
}

const CORRECTION_FIELDS = [
  "direction",
  "quantity",
  "reason",
  "correctsMovementId",
] as const;

function isDirection(value: unknown): value is Direction {
  return (DIRECTIONS as readonly unknown[]).includes(value);
}

/**
 * Validates a correction body and reports every invalid field at once. The
 * reason is returned as sent: `recordCorrection` trims it, and also checks
 * that the corrected movement exists.
 */
export function parseCorrectionBody(body: unknown): CorrectionInput {
  if (!isPlainObject(body)) {
    throw new ValidationError([
      { field: "body", message: "must be a JSON object" },
    ]);
  }
  const errors = checkUnknownFields(body, CORRECTION_FIELDS);
  const { direction, quantity, reason, correctsMovementId } = body;
  if (!isDirection(direction)) {
    errors.push({
      field: "direction",
      message: `must be one of: ${DIRECTIONS.join(", ")}`,
    });
  }
  if (typeof quantity !== "number") {
    errors.push({ field: "quantity", message: "must be a number" });
  } else {
    const error = checkQuantity(quantity);
    if (error) errors.push(error);
  }
  if (typeof reason !== "string") {
    errors.push({ field: "reason", message: "must be a string" });
  } else {
    const error = checkReason(reason.trim());
    if (error) errors.push(error);
  }
  const correctsMovementIdOk =
    correctsMovementId === undefined || typeof correctsMovementId === "number";
  if (!correctsMovementIdOk) {
    errors.push({ field: "correctsMovementId", message: "must be a number" });
  } else if (correctsMovementId !== undefined) {
    const error = checkCorrectsMovementId(correctsMovementId);
    if (error) errors.push(error);
  }
  if (
    errors.length > 0 ||
    !isDirection(direction) ||
    typeof quantity !== "number" ||
    typeof reason !== "string" ||
    !correctsMovementIdOk
  ) {
    throw new ValidationError(errors);
  }
  return { direction, quantity, reason, correctsMovementId };
}

/**
 * Parses an `:id` path parameter. Only plain decimal digits are accepted, and
 * the value must be a positive safe integer.
 */
export function parseIdParam(value: unknown): number {
  const id =
    typeof value === "string" && /^[0-9]+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new ValidationError([
      { field: "id", message: "must be a positive integer" },
    ]);
  }
  return id;
}
