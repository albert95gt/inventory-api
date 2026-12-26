# ADR-0003: Stock ledger with immutable movements

- Status: accepted
- Date: 2026-12-25

## Context

The API now keeps stock for products (see `GLOSSARY.md`). Stock comes in through receipts and goes out through write-offs. The stock level of a product must never be negative, and every stock movement must show which employee recorded it. Recorded movements must stay trustworthy as a history of what happened in the warehouse.

## Decision

### Movements are immutable

- A stock movement is never changed or deleted, by any role. There is no endpoint for it.
- Mistakes are fixed by a correction: a new movement with a direction (`increase` | `decrease`), a positive quantity and a required reason. It may reference the movement it fixes; that movement must belong to the same product. The quantity is not limited by the referenced movement's quantity.
- Every movement quantity is a positive integer. A correction's sign comes from its direction, so the "always positive" rule has no exceptions.
- A product with at least one movement cannot be deleted. A product without movements can be.

Rejected: editing or deleting movements. It would make the history unreliable and the recorded-by employee meaningless.

### Product ids are never reused

- The id of a product deleted after migration `0003` is never given to another product. A client that still holds the old id gets `404`, instead of changing, deleting or recording a movement for a different product.
- `products.id` is therefore `INTEGER PRIMARY KEY AUTOINCREMENT`. Without `AUTOINCREMENT`, SQLite gives a new product the highest existing id plus one, which is the old id again after the product with the highest id is deleted.
- Movements and employees are never deleted, so their ids do not need `AUTOINCREMENT`.
- Limitation: there is no guarantee for products deleted before migration `0003`. The migration can only continue from the highest id that exists when it runs. Ids above it that were freed earlier can each be given to a new product once more, and with no products left the ids start at 1 again. Ids that were already reused stay as they are. The database holds no record of these ids: deleting a product leaves no trace, and only products without movements could be deleted, so the movements do not show them either.
- The migration rebuilds `products` with foreign keys switched off. The foreign key check runs before the commit, in the same transaction as all pending migrations, so a violation rolls all of them back and the app does not start. Drizzle's `migrate()` commits by itself, so `runMigrations` reads the files with Drizzle's `readMigrationFiles` and runs the transaction itself, with the same `__drizzle_migrations` table.

### Stock level is derived, not stored

- The stock level of a product is the sum of its movements (receipts and `increase` corrections add, write-offs and `decrease` corrections subtract). There is no stored stock column.
- Rejected: a stock column on the product, updated in the same transaction. It is faster to read, but it is a second source of truth that can drift from the movements. For a small shop, summing over an index on `product_id` is fast enough.

### Order of movements

- Movements are ordered by `id` alone. `id` grows with every insert, so it is the order in which movements were recorded.
- `recordedAt` is the server time of recording and is informational only. It is not used for ordering or for `stockLevelAfter`. If the system clock goes back, `recordedAt` may decrease between two consecutive movements, but the history order and `stockLevelAfter` stay correct.
- Rejected: ordering by `recordedAt` with `id` as a tie-breaker. A clock moved back would reorder the history and make `stockLevelAfter` wrong.

### Consistency check

- A write-off and a `decrease` correction read the current stock level and insert the movement in one transaction. If the movement would make the stock level negative, the transaction is rolled back and the request fails with `409` `{"error":"insufficient_stock"}`.
- The transaction runs in `IMMEDIATE` mode, so it takes the write lock before it reads the stock level. A second connection cannot read the same stock level and write in between.
- Within one process `better-sqlite3` is synchronous, so requests do not interleave anyway. `IMMEDIATE` protects against several connections or processes using the same database file.
- Deleting a product checks for movements in the same kind of transaction, so a movement cannot be recorded between the check and the delete.
- Creating and changing a product also run in an `IMMEDIATE` transaction, with the SKU uniqueness check inside it.

#### Access re-check for movements and product changes

- `requireAuth` (ADR-0002) checks the session with a separate read, outside any transaction. ADR-0002 rules out interleaving only within one process. With several processes on one database file, another process can commit a deactivation, which deletes the employee's sessions, after the request was accepted and before the change is written.
- Therefore every write of this feature, which means recording a receipt, write-off or correction and creating, changing or deleting a product, checks again as the first step inside its `IMMEDIATE` transaction, before it reads or changes any product or movement data, that:
  1. the session that `requireAuth` accepted still exists, has not expired, and belongs to the acting employee named in the actor context (a session of any other employee fails);
  2. the employee is still active;
  3. the employee still has the role the action needs: `admin` for product changes and corrections, either role for receipts and write-offs.
- A failed check 1 or 2 writes nothing and returns `401` `{"error":"unauthenticated"}`. A failed check 3 writes nothing and returns `403` `{"error":"forbidden"}`. Input validation that needs no database access may answer `400` before the transaction. The access re-check comes before every check of the database state (unknown product, taken SKU, movements of a product, the referenced movement, the stock level).
- The domain functions know the role they need, so they enforce it even when called without the HTTP `requireRole` middleware.
- Because the transaction holds the write lock from its first statement, a concurrent deactivation is either committed before the re-check (the change is refused) or waits until the change is committed (the change was made while the employee still had access).
- This extends the acting-admin re-check of ADR-0002's deactivation with a session check, because deactivation ends sessions and a request must not outlive its session.
- Reads are not re-checked: they change nothing.

## Consequences

- Fixing a mistake leaves both the mistake and its correction in the history. This is intended.
- A keeper cannot record corrections, but can compensate an excessive receipt with an ordinary write-off. This was accepted: it cannot make the stock level negative and the employee who recorded it is visible.
- Reading many stock levels sums movements per product. If this becomes slow, a stored stock level can be added later as a cache, with the movements staying the source of truth.
- Concurrent writers on one database file may get `SQLITE_BUSY`. A busy timeout on the connection is needed so that a second writer waits instead of failing at once.
- The concurrency test must use two independent connections to one temporary file database and make real simultaneous write attempts. An in-memory database cannot be shared between connections.
