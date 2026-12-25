import { ROLES, type Role } from "./db/schema.js";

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
