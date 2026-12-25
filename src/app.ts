import express, { type Express } from "express";
import type { Db } from "./db/client.js";
import { healthRouter } from "./routes/health.js";

export function createApp(db: Db): Express {
  const app = express();
  app.use(express.json());
  app.use(healthRouter(db));
  return app;
}
