# 01: Create and list products

Status: ready-for-agent

Blocked by: None (can start immediately)

Spec: [spec.md](../spec.md). Decisions: [ADR-0003](../../../docs/adr/0003-stock-ledger.md), [ADR-0002](../../../docs/adr/0002-employee-authentication.md). Vocabulary: [GLOSSARY.md](../../../GLOSSARY.md).

## What to build

An admin creates a product with a name, an SKU, a unit and a reorder point. Every employee can list all products and view one product, each with its stock level and whether it needs reorder. A product without movements has a stock level of 0. This ticket also lays the shared groundwork that every later write uses: the access re-check of the session, the employee's status and the role inside an `IMMEDIATE` transaction.

## Acceptance criteria

- [ ] `POST /products` with `{name, sku, reorderPoint, unit?}`: an admin gets `201` with `{id, name, sku, unit, reorderPoint, stockLevel, needsReorder, createdAt}`; a keeper gets `403`; no session gets `401`; without `application/json` the response is `415`.
- [ ] A new product has `stockLevel` 0. There is no stored stock level column: the products table has no stock column, and `stockLevel` is 0 because the product has no movements (ADR-0003).
- [ ] `needsReorder` is `stockLevel < reorderPoint`: a new product with reorder point 0 has `false`, with reorder point 1 has `true`.
- [ ] `unit` defaults to `pcs`; any other value returns `400`.
- [ ] The SKU is stored and returned in upper case. A taken SKU in any letter case returns `409 {"error":"sku_taken"}`; the unique constraint is the final guard and also maps to `409 sku_taken`.
- [ ] Validation boundaries (`400 validation_failed`): name of 0 and 201 characters after trimming fails, 1 and 200 pass, surrounding spaces are trimmed; SKU of 0 and 65 characters or with a character outside `A-Z`, `a-z`, `0-9`, `-`, `_`, `.` fails, 1 and 64 pass; reorder point of −1, 1,000,001, a fraction or a string fails, 0 and 1,000,000 pass; a missing reorder point fails; an unknown field fails.
- [ ] Two products may share a name.
- [ ] `GET /products` returns all products sorted by SKU ascending, for admins and keepers; no session gets `401`.
- [ ] `GET /products/:id` returns one product; an unknown id returns `404 {"error":"not_found"}`; a non-numeric or unsafe id returns `400`.
- [ ] Shared groundwork: `requireAuth` also exposes the id of the accepted session; its behaviour for requests is unchanged.
- [ ] Shared groundwork: the stock domain module takes an actor context `{employeeId, sessionId}`. Inside an `IMMEDIATE` transaction, before any other database-state check, it verifies that the session exists, has not expired and belongs to `employeeId`; that the employee is active; and that the employee has the role the function needs. A failure raises `ActorSessionEndedError` (session or status) or `ActorNotAllowedError` (role), and nothing is written.
- [ ] The error handler maps `ActorSessionEndedError` to `401 {"error":"unauthenticated"}` and `ActorNotAllowedError` to `403 {"error":"forbidden"}`, checked through a test route that raises each error.
- [ ] Checked against the installed versions and recorded in the ticket's comments: how to start an `IMMEDIATE` transaction through Drizzle on `better-sqlite3`, and the default busy timeout of `better-sqlite3`. If the default is not adequate, `createDb` sets it explicitly.
- [ ] Seam 2, `createProduct`: a deactivated admin, a deleted or expired session, a session of another employee, and an admin demoted to keeper all fail with the right error and create nothing. A keeper's real session gets `ActorNotAllowedError`. A deactivated admin with a taken SKU gets `ActorSessionEndedError`, not `SkuTakenError`.
- [ ] Error precedence (seam 1): a keeper with an invalid body to `POST /products` gets `403`; a request without a session and with an invalid body gets `401`.
- [ ] The migration is generated with `drizzle-kit generate` and committed.

## Comments

### Checked against the installed versions (2026-12-26)

`drizzle-orm` 0.45.4, `better-sqlite3` 13.2.0.

- **`IMMEDIATE` transaction:** `db.transaction(fn, { behavior: "immediate" })`. Drizzle passes `behavior` on to `better-sqlite3`'s own `.immediate()`; without the option it is `deferred`. Checked with two connections to one file: while the first is inside an empty `immediate` transaction, `BEGIN IMMEDIATE` on the second fails with `SQLITE_BUSY`; with a `deferred` one it succeeds. A nested `tx.transaction()` is a savepoint and takes no `behavior`.
- **Busy timeout:** `better-sqlite3` defaults to 5,000 ms (`lib/database.js`; `PRAGMA busy_timeout` on a `createDb` connection returns 5000). This is adequate, because write transactions here are short and synchronous, so `createDb` does not set it.

Later stock writes should use `writeAsActor` in `src/stock/actor.ts`: it opens the `IMMEDIATE` transaction and does the access re-check first.
