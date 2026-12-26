# Spec: Stock keeping

Status: ready-for-agent

Decisions: [ADR-0003](../../docs/adr/0003-stock-ledger.md), [ADR-0002](../../docs/adr/0002-employee-authentication.md) for authentication and access control. Vocabulary: [GLOSSARY.md](../../GLOSSARY.md).

## Problem Statement

The shop can sign employees in, but the API knows nothing about the stock itself. The shop cannot record which products it keeps, how much of each product is in the warehouse, or what came in and went out. Nobody can see which products are running out. When a quantity looks wrong, there is no history that shows who recorded what, and nothing stops a write-off from taking more than the warehouse holds.

## Solution

An admin manages products: each has a name, an SKU, a unit (pieces only) and a reorder point. Admins and keepers record receipts and write-offs for a product. A write-off can never take more than the stock level. Recorded stock movements can never be changed or deleted; an admin fixes a mistake by recording a correction with a reason. Every employee can see all products with their current stock level and whether they need reorder, and the full movement history of one product, including who recorded each movement and the stock level after it. A product can be deleted only while it has no movements. All stock endpoints require a session.

## User Stories

### Products

1. As an admin, I want to create a product with a name, an SKU and a reorder point, so that the shop can keep stock of it.
2. As an admin, I want the SKU to be unique regardless of letter case, so that two products are never confused by their codes.
3. As an admin, I want a clear `409` when an SKU is already taken, so that I can choose another one.
4. As an admin, I want the SKU stored in upper case, so that it always looks the same however it was typed.
5. As an admin, I want the product name trimmed, so that stray spaces do not create names that look identical but differ.
6. As an admin, I want two products to be allowed the same name, so that I can keep similar products apart by SKU alone.
7. As an admin, I want the unit to default to pieces, so that I do not have to send it every time.
8. As an admin, I want a clear `400` when I send a unit other than pieces, so that I know only pieces are supported.
9. As an admin, I want the reorder point to be required when I create a product, so that no product is forgotten in reorder planning.
10. As an admin, I want to change a product's name, SKU or reorder point at any time, so that I can fix typos and adapt to demand.
11. As an admin, I want a product's history to stay attached to it after I change its SKU, so that renaming never loses movements.
12. As an admin, I want to delete a product that has no movements, so that I can remove a product created by mistake.
13. As an admin, I want a product with movements to be protected from deletion, so that its history is never lost.
14. As an admin, I want the SKU of a deleted product to become free again, so that I can reuse it for a correct product.
15. As a keeper, I want to view products, so that I know what the shop keeps.
16. As a keeper, I want to be refused when I try to create, change or delete a product, so that product data stays under admin control.
17. As an employee, I want to view one product by its id, so that a client can show its detail page.
18. As an employee, I want a `404` for an unknown product, so that the client can tell a missing product from other errors.

### Stock levels and reorder

19. As an employee, I want every product in the product list to show its current stock level, so that I can see the whole warehouse at once.
20. As an employee, I want each product to show whether it needs reorder, so that I know what to order.
21. As an admin, I want a product to need reorder only when its stock level is strictly below its reorder point, so that a product exactly at the reorder point is not flagged.
22. As an admin, I want a reorder point of zero to mean the product never needs reorder, so that I can turn the flag off for products we do not reorder.
23. As an employee, I want a new product to start with a stock level of zero, so that the stock level always matches the recorded movements.
24. As the shop owner, I want the stock level to be the sum of the product's movements, so that it can never drift away from the history.

### Receipts and write-offs

25. As a keeper, I want to record a receipt for a product, so that goods that arrive are counted.
26. As a keeper, I want to record a write-off for a product, so that goods that leave are counted.
27. As an admin, I want to record receipts and write-offs too, so that I can do the keeper's work when needed.
28. As an employee, I want every quantity to be a positive whole number, so that fractions and zero quantities cannot enter the history.
29. As an employee, I want a clear `400` for a quantity that is zero, negative, fractional, not a number, or above 1,000,000, so that typing errors are caught at once.
30. As an employee, I want a write-off that would take more than the stock level to be refused with `409 insufficient_stock`, so that the stock level never becomes negative.
31. As an employee, I want an optional note on a receipt or a write-off, so that I can record an invoice number or the reason for a write-off.
32. As an employee, I want the recorded movement returned after I record it, so that the client can show the new stock level at once.
33. As the shop owner, I want each movement to record which employee recorded it, so that I know who is responsible for each change.
34. As the shop owner, I want each movement to record the server time at which it was recorded, so that nobody can back-date a movement.
35. As the shop owner, I want two simultaneous write-offs never to make the stock level negative together, so that the rule holds even under concurrent use.

### Corrections

36. As an admin, I want to record a correction that increases or decreases a product's stock, so that I can fix a mistake without editing history.
37. As an admin, I want every correction to require a reason, so that anyone reading the history understands why it exists.
38. As an admin, I want to reference the movement a correction fixes, so that the link between a mistake and its fix is visible.
39. As an admin, I want to record a correction without a reference, so that I can fix a discrepancy found during a stock count that has no single wrong movement.
40. As an admin, I want a reference to a movement of another product to be refused, so that a correction never points at unrelated history.
41. As an admin, I want to correct the same movement more than once, and to reference an earlier correction, so that I can fix a wrong correction too.
42. As an admin, I want a decreasing correction that would make the stock level negative to be refused with `409 insufficient_stock`, so that corrections obey the same rule as write-offs.
43. As a keeper, I want to be refused when I try to record a correction, so that only admins fix history.
44. As the shop owner, I want no role to be able to change or delete a recorded movement, so that the history stays trustworthy.

### Movement history

45. As an employee, I want to see the full movement history of one product, so that I can trace how its stock level came about.
46. As an employee, I want each movement in the history to show the stock level right after it, so that I can see the running stock level without adding numbers myself.
47. As an employee, I want the history in the order in which movements were recorded, so that it reads as a timeline.
48. As the shop owner, I want the history order and the stock level after each movement to stay correct even if the server clock goes back, so that a clock change never corrupts the history.
49. As an employee, I want each movement to show the employee who recorded it by id and username, so that I know whom to ask.
50. As the shop owner, I want movements recorded by an employee who was later deactivated to still show that employee, so that history is never anonymised.
51. As an employee, I want each correction in the history to show its direction, reason and the movement it fixes, so that I understand the fix.

### Access

52. As the shop owner, I want every stock endpoint to require a session, so that nobody outside the shop can read or change stock.
53. As the shop owner, I want every state-changing stock request to require `Content-Type: application/json`, so that the CSRF protection from ADR-0002 also covers stock.
54. As the shop owner, I want a movement to be refused when its employee was deactivated, lost the required role, or lost the session after the request was checked but before the movement was written, so that deactivation takes effect even against requests already in progress in another process.
55. As the shop owner, I want creating, changing or deleting a product to be refused when the admin was deactivated, lost the admin role, or lost the session after the request was checked but before the change was written, so that a former admin cannot change products through a request already in progress.

## Implementation Decisions

### Modules

- **Stock domain module (new).** Holds all product and movement logic and is independent of HTTP. Functions take the database as the first argument. Every function that writes (product changes and movements) takes an actor context and, where it records a time, the current time from the caller, as the employee module does with its clock. The actor context is `{employeeId, sessionId}`: the employee and session that `requireAuth` accepted. Each function knows the role it needs and does not take it from the caller: `createProduct`, `updateProduct`, `deleteProduct` and `recordCorrection` need `admin`; `recordReceipt` and `recordWriteOff` accept either role. Interface:
  - `createProduct(db, input, actor, now)`, `updateProduct(db, id, patch, actor, now)`, `deleteProduct(db, id, actor, now)`, `getProduct(db, id)`, `listProducts(db)`. `now` in `updateProduct` and `deleteProduct` is used only for the session expiry check. Products come back with `stockLevel` and `needsReorder`.
  - `recordReceipt(db, productId, input, actor, now)`, `recordWriteOff(db, productId, input, actor, now)`, `recordCorrection(db, productId, input, actor, now)`. Each returns the recorded movement with `stockLevelAfter` and `recordedBy`.
  - `listMovements(db, productId)`.
  - Domain errors: `ProductNotFoundError`, `SkuTakenError`, `InsufficientStockError`, `ProductHasMovementsError`, `ActorSessionEndedError` (new), and the existing `ActorNotAllowedError` for a lost role. Invalid input raises the existing `ValidationError`.
- **Products router (new).** Thin HTTP layer over the stock domain module. Mounted in `createApp` after `requireAuth` and before the error handler, so it is protected by default (ADR-0002). Uses `requireRole("admin")` on product management and corrections.
- **`requireAuth` (extended).** Besides the employee, it also exposes the id of the accepted session (the SHA-256 of the token, as stored in `sessions`), so that the write transaction can check the same session again. Its behaviour for requests does not change.
- **Validation module (extended).** New in-house checks for product input, product patch, receipt/write-off input and correction input, in the same style as the employee checks. No new dependency.
- **Error handler (extended).** Maps the new domain errors to responses (see the error table).
- **Database client.** The concurrency test needs a busy timeout, so that a second writer waits instead of failing at once with `SQLITE_BUSY`. `better-sqlite3` is believed to default to a 5,000 ms timeout; check the installed version during implementation and set it explicitly in `createDb` if needed.

### Schema

Generated with `drizzle-kit generate`; the migration is committed (ADR-0001).

- `products`: `id` (integer primary key with `AUTOINCREMENT`: the id of a product deleted after migration `0003` is never reused, so that a client that still holds it gets `404` and not a different product; there is no guarantee for ids freed before that migration, because the database holds no record of them, see ADR-0003), `name` (text, not null), `sku` (text, not null, unique; stored upper case), `unit` (text enum, only `pcs`, not null), `reorder_point` (integer, not null), `created_at` (`timestamp_ms`, not null).
- `stock_movements`: `id` (integer primary key), `product_id` (foreign key to `products.id`, not null, indexed), `kind` (text enum `receipt` | `write_off` | `correction`, not null), `direction` (text enum `increase` | `decrease`, nullable), `quantity` (integer, not null), `note` (text, nullable), `corrects_movement_id` (foreign key to `stock_movements.id`, nullable), `recorded_by` (foreign key to `employees.id`, not null), `recorded_at` (`timestamp_ms`, not null).
- `note` holds the optional note of a receipt or write-off and the required reason of a correction.
- Database `CHECK` constraints as a second line of defence: `quantity > 0`; `direction` is not null exactly when `kind = 'correction'`; `note` is not null when `kind = 'correction'`; `reorder_point >= 0`.
- There is no stored stock level (ADR-0003). The stock level is the sum of receipts and `increase` corrections minus write-offs and `decrease` corrections.
- The foreign key from `stock_movements.product_id` also blocks deleting a product with movements at the database level. The domain check comes first and gives the `409`.

### Validation rules

- `name`: string, 1–200 characters after trimming leading and trailing whitespace; stored trimmed. Not unique.
- `sku`: string, 1–64 characters from `A-Z`, `a-z`, `0-9`, `-`, `_`, `.`. Not trimmed (whitespace fails the character check). Stored upper case. Unique among all products, regardless of letter case.
- `unit`: optional; if present, must be `"pcs"`. Defaults to `pcs`.
- `reorderPoint`: required on create; JSON integer 0–1,000,000.
- `quantity`: required; JSON integer 1–1,000,000. Strings such as `"5"` are refused. (`5.0` in JSON parses to the integer 5 and is accepted.)
- `note` (receipt, write-off): optional string, 1–500 characters after trimming; stored trimmed. An empty or whitespace-only note is refused, not stored as null.
- `reason` (correction): required string, 1–500 characters after trimming; stored trimmed.
- `direction` (correction): required, `"increase"` or `"decrease"`.
- `correctsMovementId` (correction): optional positive safe integer. It must name an existing movement of the same product; otherwise `400 validation_failed` on that field.
- `:id` path parameters: positive safe integer, otherwise `400` (as in ADR-0002).
- Unknown body fields: `400`.
- `PATCH /products/:id`: accepts `name`, `sku`, `reorderPoint`, `unit`; all optional, at least one required. An empty body returns `400`.

### API contract

| Method and path                  | Access        | Body                                                 | Success            |
| -------------------------------- | ------------- | ---------------------------------------------------- | ------------------ |
| `GET /products`                  | admin, keeper | –                                                    | `200` `[Product]`  |
| `GET /products/:id`              | admin, keeper | –                                                    | `200` `Product`    |
| `POST /products`                 | admin         | `{name, sku, reorderPoint, unit?}`                   | `201` `Product`    |
| `PATCH /products/:id`            | admin         | `{name?, sku?, reorderPoint?, unit?}`                | `200` `Product`    |
| `DELETE /products/:id`           | admin         | –                                                    | `204`              |
| `POST /products/:id/receipts`    | admin, keeper | `{quantity, note?}`                                  | `201` `Movement`   |
| `POST /products/:id/write-offs`  | admin, keeper | `{quantity, note?}`                                  | `201` `Movement`   |
| `POST /products/:id/corrections` | admin         | `{direction, quantity, reason, correctsMovementId?}` | `201` `Movement`   |
| `GET /products/:id/movements`    | admin, keeper | –                                                    | `200` `[Movement]` |

- `Product`: `{id, name, sku, unit, reorderPoint, stockLevel, needsReorder, createdAt}`.
- `Movement`: `{id, productId, kind, direction, quantity, note, reason, correctsMovementId, recordedAt, recordedBy: {id, username}, stockLevelAfter}`. `kind` is `"receipt"`, `"write_off"` or `"correction"`. For receipts and write-offs, `direction`, `reason` and `correctsMovementId` are `null`. For corrections, `note` is `null` and `reason` holds the reason.
- `needsReorder` is `stockLevel < reorderPoint`.
- `GET /products` is sorted by SKU ascending. No pagination and no filters.
- `GET /products/:id/movements` is sorted by movement `id` ascending (oldest first), regardless of `recordedAt`. `id` is the only sort key: there is no sort by `recordedAt`, not even as a first key with `id` as a tie-breaker. `stockLevelAfter` is the running sum in the same `id` order. If the server clock went back, `recordedAt` may decrease from one movement to the next in the history; this is expected and not corrected (ADR-0003). No pagination.
- **`DELETE /products/:id` and `Content-Type`.** The request has no body, but it must still send `Content-Type: application/json`; without it the response is `415 unsupported_media_type`. This is not a new rule: ADR-0002 requires it for every `POST`, `PUT`, `PATCH` and `DELETE`, including body-less requests, and the global `requireJsonContentType` middleware already enforces it before `requireAuth`. The body-less `POST /auth/logout` and `POST /employees/:id/deactivate` work the same way.
  - Honest note: for `DELETE` this header adds little CSRF protection of its own. An HTML form cannot send `DELETE`, and a cross-origin `fetch` with `DELETE` needs a CORS preflight whatever its content type. The rule is kept because ADR-0002 made it uniform for all state-changing methods; making `DELETE` an exception would mean amending ADR-0002 and the shared middleware, which is outside this feature.
  - A `DELETE` with the header and no body, or with an empty JSON object, returns `204`, not `400 invalid_json`. Any body that is sent is ignored, as in the body-less employee endpoints.
- Movement endpoints for an unknown product return `404`.

### Error responses

New entries; everything else follows ADR-0002.

| Case                                                                                                             | Status | Body                                                |
| ---------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------- |
| Unknown product                                                                                                  | `404`  | `{"error":"not_found"}`                             |
| SKU taken (any letter case)                                                                                      | `409`  | `{"error":"sku_taken"}`                             |
| Write-off or decrease beyond the stock level                                                                     | `409`  | `{"error":"insufficient_stock"}`                    |
| Deleting a product with movements                                                                                | `409`  | `{"error":"product_has_movements"}`                 |
| `correctsMovementId` unknown or of another product                                                               | `400`  | `validation_failed` with field `correctsMovementId` |
| Session ended or employee deactivated before a product change or movement was written (`ActorSessionEndedError`) | `401`  | `{"error":"unauthenticated"}`                       |
| Employee lost the required role before a product change or movement was written (`ActorNotAllowedError`)         | `403`  | `{"error":"forbidden"}`                             |

### Transactions and consistency (ADR-0003)

- Recording a write-off or a decreasing correction reads the stock level and inserts the movement in one transaction in `IMMEDIATE` mode. If the movement would make the stock level negative, nothing is written and `InsufficientStockError` is raised.
- Receipts and increasing corrections also run in an `IMMEDIATE` transaction, so `stockLevelAfter` in the response is computed against a consistent state.
- `createProduct` checks SKU uniqueness and inserts in one `IMMEDIATE` transaction.
- `updateProduct` checks that the product exists, checks SKU uniqueness and updates in one `IMMEDIATE` transaction.
- `deleteProduct` checks that the product exists, checks for movements and deletes in one `IMMEDIATE` transaction.
- For create and update, the unique constraint is the final guard and its violation also maps to `SkuTakenError`.
- **Error precedence.** A request is checked in this order, and the first failing step decides the response:
  1. Request pipeline (ADR-0002): wrong `Content-Type` → `415`; malformed JSON → `400 invalid_json`.
  2. `requireAuth`: no, unknown or expired session, or a deactivated employee → `401`.
  3. `requireRole("admin")` on product changes and corrections → `403`.
  4. Input validation, without database access: body fields and the `:id` path parameter → `400 validation_failed`. It may run before the transaction because it does not depend on the database state.
  5. Inside the `IMMEDIATE` transaction, the access re-check (below) → `401` or `403`.
  6. Inside the same transaction, checks of the database state: unknown product → `404`; taken SKU → `409 sku_taken`; product with movements → `409 product_has_movements`; `correctsMovementId` unknown or of another product → `400 validation_failed`; stock level too low → `409 insufficient_stock`.
- No check that reads product, movement or SKU data may run before the access re-check. In particular, the `correctsMovementId` check is a database-state check (step 6), not input validation (step 4); only its format (a positive safe integer) belongs to step 4.
- How to start an `IMMEDIATE` transaction through Drizzle on `better-sqlite3` (a transaction `behavior` option, or `better-sqlite3`'s own `.immediate()`) must be checked against the installed versions.
- **Access re-check inside the write transaction.** `requireAuth` checks the session with a separate read, outside any transaction. ADR-0002 only guarantees that requests in _one_ process do not interleave, because `better-sqlite3` handlers are synchronous. It also names running several processes as a possible deployment. So another process can commit a deactivation (which deletes all the employee's sessions in one transaction) after `requireAuth` has accepted the request but before the change is written. Without a re-check, a deactivated employee's movement or product change would still be recorded.
- Therefore every function that writes, that is `createProduct`, `updateProduct`, `deleteProduct`, `recordReceipt`, `recordWriteOff` and `recordCorrection`, checks again as the first step inside its `IMMEDIATE` transaction, before it reads or changes any product or movement data, that:
  1. the session `sessionId` still exists, has not expired at `now`, and its employee is the actor context's `employeeId` (a session of any other employee fails this check, even when that employee is an active admin);
  2. the employee is still active;
  3. the employee still has the role the function needs (`admin` for product changes and corrections).
- If check 1 or 2 fails, nothing is written and `ActorSessionEndedError` is raised (`401 unauthenticated`, as `requireAuth` would answer). If check 3 fails, nothing is written and `ActorNotAllowedError` is raised (`403 forbidden`).
- The re-check comes before every database-state check (step 6 of the error precedence), so a request from an employee who lost access gets `401` or `403`, never `404`, `409` or a `400` on `correctsMovementId`. Input validation (step 4) may still answer `400` first.
- Because the transaction is `IMMEDIATE`, it holds the write lock from its first statement. A deactivation in another process is then either committed before the re-check (the change is refused) or waits until the change is committed (the change was legitimately made while the employee still had access). There is no window in between.
- This follows the re-check of the acting admin in ADR-0002's deactivation transaction. It goes further by checking the session too, because deactivation ends sessions and a request must not outlive its session.
- Reads (`GET`) are not re-checked: they change nothing, and `requireAuth` has already accepted the session.

## Testing Decisions

### What makes a good test

- Test external behaviour only: HTTP status codes, response bodies and what later requests return. Do not assert on SQL, table rows or internal function calls when an HTTP request can show the same thing.
- Each test sets up its own data through the public API or the existing domain helpers (`createAdmin`, `createEmployee`) and an in-memory database from `createTestDb`.
- Use the controlled clock (`createClock`) for anything that depends on time.

### Seams

1. **HTTP through `createApp(db, options)` with supertest.** Almost every test. Prior art: `tests/employees.test.ts`, `tests/auth.test.ts`.
2. **The stock domain module.** Used for the two things HTTP in one process cannot show: real concurrency, with two independent connections to one temporary file database, and the access re-check inside the write transaction, where the test changes the session or employee between taking the actor context and calling the domain function. Prior art for a domain seam: `tests/deactivate-employee.test.ts` (seam 4 of ADR-0002).

### Required tests

Items without a mark use seam 1.

**Access**

- Every stock endpoint without a session returns `401`.
- A keeper gets `403` on `POST /products`, `PATCH /products/:id`, `DELETE /products/:id` and `POST /products/:id/corrections`.
- A keeper can list and view products, view the movement history, and record receipts and write-offs.
- An admin can use every stock endpoint.
- `POST`, `PATCH` and `DELETE` on stock endpoints without `application/json` return `415`; this includes the body-less `DELETE /products/:id`.
- `DELETE /products/:id` with `Content-Type: application/json` and no body returns `204`, not `400 invalid_json`.

**Products**

- Create returns `201` with `stockLevel` 0, `needsReorder` according to the reorder point, `unit` `pcs` and the SKU in upper case.
- SKU uniqueness: a taken SKU in any letter case returns `409 sku_taken`, on create and on patch.
- Validation boundaries: name of 0 and 201 characters (after trimming) returns `400`, 1 and 200 pass, and surrounding spaces are trimmed; SKU of 0 and 65 characters or with a character outside the allowed set returns `400`, 1 and 64 pass; reorder point of −1, 1,000,001, a fraction or a string returns `400`, 0 and 1,000,000 pass; a unit other than `pcs` returns `400`; a missing reorder point returns `400`; an unknown field returns `400`.
- Two products may share a name.
- Patch changes name, SKU and reorder point, including on a product with movements; the history stays attached after an SKU change. An empty patch body returns `400`.
- Delete without movements returns `204`, and the SKU can then be reused. Delete with a movement returns `409 product_has_movements`, and the product is still there.
- Unknown product id returns `404` on view, patch, delete and every movement endpoint; a non-numeric or unsafe id returns `400`.
- `GET /products` is sorted by SKU.

**Stock levels and reorder**

- The stock level follows receipts, write-offs and corrections in both directions.
- `needsReorder`: stock level below the reorder point is `true`; equal to it is `false`; reorder point 0 is always `false`.

**Movements**

- Receipt and write-off return `201` with the movement, `recordedBy` set to the acting employee and `stockLevelAfter` correct.
- Quantity boundaries: 0, −1, 1,000,001, `1.5` and `"5"` return `400`; 1 and 1,000,000 pass.
- Note: omitted is accepted and returned as `null`; 500 characters pass; 501 characters, empty and whitespace-only return `400`; surrounding spaces are trimmed.
- A write-off of exactly the stock level passes and leaves 0; one more returns `409 insufficient_stock`, and the stock level is unchanged.
- Correction: increase and decrease change the stock level; a missing or empty reason returns `400`; a missing or invalid direction returns `400`; a decrease beyond the stock level returns `409 insufficient_stock`.
- Correction reference: a movement of the same product passes, including an earlier correction and a movement that was already corrected; an unknown movement or a movement of another product returns `400 validation_failed` on `correctsMovementId`.
- There is no endpoint to change or delete a movement: `PATCH` and `DELETE` on a movement path return the same response as any unknown route.

**History**

- The history lists all movements of one product only, oldest first, with `stockLevelAfter` as the running sum and every field of `Movement`.
- The history is sorted by movement `id` ascending, regardless of `recordedAt`.
- With equal `recordedAt` values, the order follows `id`.
- When the clock goes back between two movements, the later movement has a smaller `recordedAt` but a larger `id`: it still comes second, and `stockLevelAfter` still follows `id` order. The test asserts that `recordedAt` decreases between those two entries, to prove the order does not depend on it.
- A movement recorded by an employee who is later deactivated still shows that employee's id and username.

**Access re-check in movement transactions** _(seam 2)_

The test builds the actor context from a real session, then changes the state directly, then calls the domain function, as `tests/deactivate-employee.test.ts` does.

- After the employee is deactivated (through the employee domain function, which also deletes sessions), `recordReceipt`, `recordWriteOff` and `recordCorrection` raise `ActorSessionEndedError`, and the history and stock level are unchanged.
- After the session is deleted (as by logout), or when `now` is past the session's expiry, the movement functions raise `ActorSessionEndedError` and nothing is written.
- With a session that belongs to another employee than `employeeId`, the movement functions raise `ActorSessionEndedError`.
- After an admin's role is changed to keeper directly in the database, `recordCorrection` raises `ActorNotAllowedError` and nothing is written; `recordReceipt` and `recordWriteOff` still succeed, because they accept either role.
- The re-check runs before the stock check: a deactivated employee's write-off that would also exceed the stock level raises `ActorSessionEndedError`, not `InsufficientStockError`.

**Access re-check in product changes** _(seam 2)_

Same set-up as above, with an admin's session.

- After the admin is deactivated, `createProduct`, `updateProduct` and `deleteProduct` raise `ActorSessionEndedError`; no product is created, the product is unchanged, and the product still exists.
- After the session is deleted, when `now` is past the session's expiry, or with a session of another employee, the three functions raise `ActorSessionEndedError` and nothing changes.
- After the admin's role is changed to keeper directly in the database, the three functions raise `ActorNotAllowedError` and nothing changes.
- A keeper's actor context (a real keeper session) gets `ActorNotAllowedError` from all three functions, so the domain enforces the admin role even without `requireRole`.
- The re-check runs before the other checks: for a deactivated admin, `updateProduct` and `deleteProduct` on an unknown product id raise `ActorSessionEndedError`, not `ProductNotFoundError`; `createProduct` with a taken SKU raises `ActorSessionEndedError`, not `SkuTakenError`; `deleteProduct` on a product with movements raises `ActorSessionEndedError`, not `ProductHasMovementsError`.

**Error precedence** _(seam 1)_

- A keeper sending an invalid body to `POST /products` or `POST /products/:id/corrections` gets `403`, not `400` (step 3 before step 4).
- An admin sending an invalid body for an unknown product id gets `400`, not `404` (step 4 before step 6).
- A request without a session and with an invalid body gets `401`, not `400` (step 2 before step 4).

**Access re-check error mapping** _(seam 1)_

- The error handler maps `ActorSessionEndedError` to `401 {"error":"unauthenticated"}` and `ActorNotAllowedError` to `403 {"error":"forbidden"}`. Through HTTP in one process the race cannot be produced, so this is checked by mounting a test route that raises each error, as ADR-0002's tests do for `500`.

**Concurrency**

- HTTP: with a stock level of 10, five write-offs of 3 sent at the same time give exactly three `201` and two `409 insufficient_stock`, and the final stock level is 1. Within one process this mainly checks the outcome, because `better-sqlite3` is synchronous.
- _(seam 2)_ Two independent connections to one temporary file database, each in its own worker thread or child process, start at the same moment through a barrier and each try a write-off that would only fit alone. Exactly one succeeds, the other gets `InsufficientStockError`, and the stock level is never negative. The test must make real simultaneous write attempts. Whether `worker_threads` can load the TypeScript module under Vitest is not yet verified; child processes started with `tsx` (already a dev dependency) are the fallback. The temporary database file is removed after the test.

## Out of Scope

- Changing or deleting recorded stock movements, by any role.
- Archiving products that have movements.
- Units other than pieces, and fractional quantities.
- Back-dating movements or recording when a movement actually happened.
- Idempotency keys against a request sent twice (for example after a network failure); an admin fixes a duplicate with a correction.
- Several warehouses or locations.
- Prices and stock value.
- Pagination and filters on product lists and movement history.
- A stored stock level column or cache.

## Further Notes

- A keeper can compensate an excessive receipt with an ordinary write-off. This is accepted (ADR-0003): it cannot make the stock level negative, and the employee who recorded it is visible.
- Changing an SKU changes how it appears everywhere, history included, because movements reference the product by id.
- Busy timeout and the Drizzle `IMMEDIATE` transaction API are unverified against the installed versions; both must be checked at the start of implementation.
- Tickets are created in a separate step.
