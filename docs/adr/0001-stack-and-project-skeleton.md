# ADR-0001: Stack and project skeleton

- Status: accepted
- Date: 2026-12-25

## Context

We are building an inventory API for a small shop from scratch. The first step is a skeleton with no business logic: project structure, database, automated tests and a `GET /health` endpoint. Tables and endpoints for products and employees are out of scope for the skeleton.

The skeleton is done when the tests pass and `GET /health` responds with status 200.

## Decision

### Stack

- Runtime: Node.js 24 or later, pinned with `"engines": { "node": ">=24" }` and `.nvmrc`.
- Package manager: npm.
- Language: TypeScript in `strict` mode, ES modules (`"type": "module"`).
- Development: `tsx watch`. Build: `tsc` to `dist/`.
- HTTP framework: Express 5.
- Database: SQLite through Drizzle ORM with the `better-sqlite3` driver.
- Tests: Vitest and supertest. Tests call the app directly and do not open a port.
- Code quality: `tsc --noEmit`, ESLint with typescript-eslint, and Prettier.

### Project structure

```
src/
  app.ts          # createApp(db): builds the Express app, does not listen
  server.ts       # reads config, opens the DB, runs migrations, calls listen()
  config.ts       # reads and validates environment variables
  db/
    client.ts     # createDb(path): Drizzle + better-sqlite3
    schema.ts     # empty in the skeleton
  routes/
    health.ts
tests/
drizzle/          # generated migration files
drizzle.config.ts
```

`createApp` receives its database as a parameter. This lets tests pass their own database (in-memory SQLite) without touching the real file.

### Migrations

- Schema changes use `drizzle-kit generate`. The generated SQL files are committed to git. We do not use `drizzle-kit push`.
- The app runs pending migrations on startup. Tests run migrations on their own database.
- If no migrations exist yet (no `drizzle/meta/_journal.json`), the app skips the migration step and starts normally.
- If migrations exist, they run on startup. A failing migration is not hidden: the error is reported and the app does not start.

### Health endpoint

`GET /health` runs `SELECT 1` against the database.

- Success: `200` with `{"status":"ok"}`.
- Database failure: `503` with `{"status":"error"}`.

So the endpoint shows that both the process and the database work.

### Configuration

- `PORT`: default `3000`.
- `DATABASE_PATH`: default `./data/inventory.db`.
- A `.env` file is loaded with Node's built-in `--env-file-if-exists` flag, so `dotenv` is not needed.
- `.env.example` lists the variables with non-secret values. `.env` and `data/` are in `.gitignore`.
- Tests use `:memory:` as the database path.

### Required tests

- `GET /health` returns `200` with `{"status":"ok"}`.
- The app starts and `GET /health` returns `200` when there are no migrations and no tables.

## Consequences

- `better-sqlite3` is a native module. It must compile or download a prebuilt binary for the installed Node version.
- Skipping migrations when the journal is missing keeps the skeleton runnable before the first table exists. After the first `drizzle-kit generate`, the journal exists and migrations always run on startup.
- Product and employee tables, their endpoints and domain terms (`GLOSSARY.md`) come in later steps.
