import type { RequestHandler } from "express";

const CHECKED_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * State-changing requests must be JSON, including body-less ones: a
 * cross-site HTML form cannot send this content type (CSRF layer on top of
 * the SameSite cookie). Mounted first, so it answers before `requireAuth`.
 */
export const requireJsonContentType: RequestHandler = (req, res, next) => {
  if (!CHECKED_METHODS.has(req.method)) {
    next();
    return;
  }
  // `req.is()` returns null for body-less requests, so read the header.
  const mediaType = (req.headers["content-type"] ?? "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
  if (mediaType !== "application/json") {
    res.status(415).json({ error: "unsupported_media_type" });
    return;
  }
  next();
};
