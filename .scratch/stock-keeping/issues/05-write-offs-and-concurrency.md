# 05: Write-offs and concurrency

Status: ready-for-agent

Blocked by: 02 (Receipts and live stock levels)

Spec: [spec.md](../spec.md). Decisions: [ADR-0003](../../../docs/adr/0003-stock-ledger.md), [ADR-0002](../../../docs/adr/0002-employee-authentication.md). Vocabulary: [GLOSSARY.md](../../../GLOSSARY.md).

## What to build

An admin or a keeper records a write-off for a product, with an optional note. A write-off can never take more than the stock level, so the stock level is never negative, also when several write-offs arrive at the same time, even from different database connections.

## Acceptance criteria

- [ ] `POST /products/:id/write-offs` with `{quantity, note?}`: an admin and a keeper get `201` with the movement; `kind` is `"write_off"`; `stockLevelAfter` is correct; no session gets `401`; without `application/json` the response is `415`. Quantity and note rules are the same as for receipts.
- [ ] A write-off of exactly the stock level passes and leaves 0. One piece more returns `409 {"error":"insufficient_stock"}`, nothing is written, and the stock level is unchanged. A write-off on a product with stock level 0 returns `409 insufficient_stock`.
- [ ] An unknown product id returns `404`.
- [ ] The write-off reads the stock level and inserts the movement in one `IMMEDIATE` transaction, after the access re-check.
- [ ] Seam 2, `recordWriteOff`: a deactivated employee, a deleted or expired session, and a session of another employee get `ActorSessionEndedError`, and nothing is written. A deactivated employee's write-off that would also exceed the stock level gets `ActorSessionEndedError`, not `InsufficientStockError`.
- [ ] Concurrency, HTTP (seam 1): with a stock level of 10, five write-offs of 3 sent at the same time give exactly three `201` and two `409 insufficient_stock`; the final stock level is 1 and never negative.
- [ ] Concurrency, seam 2: two independent connections to one temporary file database, each in its own worker thread or child process, start at the same moment through a barrier and each try a write-off that fits only alone. Exactly one succeeds, the other gets `InsufficientStockError`, and the stock level is never negative. The test makes real simultaneous write attempts. The temporary database file is removed after the test.
- [ ] Whether `worker_threads` can load the TypeScript module under Vitest is checked first; if not, child processes started with `tsx` are used. The choice is recorded in the ticket's comments.

## Comments

- Concurrency test: `worker_threads` are used. Under Vitest 5.1.2 on Node 24 a plain worker cannot load the domain module (`Cannot find module .../movements.js`, because Node does not resolve `.js` imports to `.ts` files). With `execArgv: ["--import", "tsx"]` it loads, so the child process fallback is not needed.
- `better-sqlite3` 13 has a default busy timeout of 5,000 ms (`lib/database.js`), so `createDb` does not set one.
- Synchronization: two flags in shared memory, no `sleep`. The first worker stops inside its write-off, after the stock level read and before the insert, and raises a flag. The second worker then tries to write with a busy timeout of 0, must get `SQLITE_BUSY`, and raises the other flag; only then the first one goes on and the second one tries again. So the barrier is inside the first write-off, not before both of them: `SQLITE_BUSY` proves that the attempts overlapped. Every wait has a time limit.
- The test fails with `behavior: "deferred"` instead of `"immediate"`, and when the stock level is read outside the transaction.
