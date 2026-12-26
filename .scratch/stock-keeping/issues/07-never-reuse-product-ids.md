# 07: Never reuse product ids

Status: ready-for-agent

Blocked by: 04 (Update and delete products)

Spec: [spec.md](../spec.md). Decisions: [ADR-0003](../../../docs/adr/0003-stock-ledger.md), [ADR-0001](../../../docs/adr/0001-stack-and-project-skeleton.md) for migrations. Vocabulary: [GLOSSARY.md](../../../GLOSSARY.md).

## Problem

`products.id` is `integer PRIMARY KEY` without `AUTOINCREMENT`, so SQLite gives a new product the highest existing id plus one. After the product with the highest id is deleted, the next product gets the same id. A client that still holds the old id then changes, deletes or records a receipt for a different product. Seen through the API: delete product 2, create a product, and the new product has id 2.

Movement history is not affected: a product with movements cannot be deleted, so its id never becomes free.

## What to build

The id of a deleted product is never given to another product. A request with the id of a deleted product always gets `404`. `products.id` becomes `INTEGER PRIMARY KEY AUTOINCREMENT`; existing products keep their ids, and existing movements stay attached to them.

## Migration risk

SQLite cannot add `AUTOINCREMENT` to an existing table, so `drizzle-kit generate` writes a migration that rebuilds `products`: create a new table, copy the rows, drop the old table, rename the new one.

Checked on 2026-12-26 against the installed versions: **this migration fails with `FOREIGN KEY constraint failed` on `DROP TABLE products` when the database holds a movement.** The file contains `PRAGMA foreign_keys=OFF`, but the Drizzle migrator runs migrations in a transaction, where SQLite ignores that pragma. On a database without movements the problem does not show, so a test on an empty database is not enough.

What worked in the same experiment: set `foreign_keys = OFF` on the connection before `migrate()`, run `PRAGMA foreign_key_check` after it, then set `foreign_keys = ON` again. This belongs in `runMigrations` (`src/db/client.ts`).

## Acceptance criteria

- [ ] Seam 1: after the product with the highest id is deleted, a new product gets a different id, also when the new product reuses the SKU. `GET`, `PATCH` and `DELETE` with the old id return `404`, and so does `POST /products/:id/receipts`.
- [ ] `products.id` is declared with `autoIncrement: true`. The migration is generated with `drizzle-kit generate` and committed (ADR-0001); the existing migration files are unchanged.
- [ ] Migration test: a database at migration `0002` with products and movements migrates without an error. Product ids and all other product fields, the movements and the stock levels are unchanged, and the unique SKU and the `reorder_point >= 0` check still apply.
- [ ] After `runMigrations`, foreign keys are enforced on the connection, also when a migration throws. A foreign key violation found after the migrations makes `runMigrations` throw.
- [ ] The `products.id` line in the schema section of `spec.md` and ADR-0003 say that product ids are never reused, and why.

## Out of scope

- Ids of employees and movements: neither is ever deleted, so their ids cannot be reused.
- Ids that were already reused before this migration, and ids above the highest existing one that were freed before it: the database holds no record of them.
