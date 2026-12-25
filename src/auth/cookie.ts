import type { Request, Response } from "express";
import { SESSION_TTL_MS } from "./sessions.js";

export const SESSION_COOKIE = "session";

function cookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: "strict",
    path: "/",
    secure,
  } as const;
}

export function setSessionCookie(
  res: Response,
  token: string,
  secure: boolean,
): void {
  res.cookie(SESSION_COOKIE, token, {
    ...cookieOptions(secure),
    maxAge: SESSION_TTL_MS,
  });
}

/** Clears the session cookie: same attributes, empty value, expiry in 1970. */
export function clearSessionCookie(res: Response, secure: boolean): void {
  res.clearCookie(SESSION_COOKIE, cookieOptions(secure));
}

/** Reads the session token from the `Cookie` header, if present. */
export function readSessionCookie(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const pair of header.split(";")) {
    const separator = pair.indexOf("=");
    if (separator === -1) continue;
    if (pair.slice(0, separator).trim() !== SESSION_COOKIE) continue;
    const value = pair.slice(separator + 1).trim();
    return value === "" ? undefined : value;
  }
  return undefined;
}
