import express, { type Express } from "express";
import { createLoginLimiter } from "./auth/login-limiter.js";
import { DEFAULT_SCRYPT, type ScryptParams } from "./auth/password.js";
import type { Db } from "./db/client.js";
import { errorHandler } from "./http/errors.js";
import { requireAuth } from "./http/require-auth.js";
import { requireJsonContentType } from "./http/require-json.js";
import { loginRouter, sessionRouter } from "./routes/auth.js";
import { employeesRouter } from "./routes/employees.js";
import { healthRouter } from "./routes/health.js";
import { productsRouter } from "./routes/products.js";

export interface AppOptions {
  /** Clock. Defaults to the system time. */
  now?: () => Date;
  /** scrypt cost for new and dummy hashes. Tests pass a cheap cost. */
  scrypt?: ScryptParams;
  /** `Secure` attribute of the session cookie. Defaults to true. */
  cookieSecure?: boolean;
  /**
   * Express `trust proxy`: when true, the client IP comes from
   * `X-Forwarded-For`. Defaults to false (the socket address).
   */
  trustProxy?: boolean;
}

export function createApp(db: Db, options: AppOptions = {}): Express {
  const deps = {
    db,
    now: options.now ?? (() => new Date()),
    scrypt: options.scrypt ?? DEFAULT_SCRYPT,
    cookieSecure: options.cookieSecure ?? true,
  };

  const app = express();
  app.set("trust proxy", options.trustProxy ?? false);
  app.use(requireJsonContentType);
  app.use(express.json());
  app.use(healthRouter(db));
  app.use(loginRouter({ ...deps, limiter: createLoginLimiter(deps.now) }));
  // Everything below needs a session, including routers added later.
  app.use(requireAuth(db, deps.now));
  app.use(sessionRouter(deps));
  app.use(employeesRouter(deps));
  app.use(productsRouter(deps));
  // Mount new routers above this line: the error handler must stay last,
  // or errors from those routers bypass it.
  app.use(errorHandler);
  return app;
}
