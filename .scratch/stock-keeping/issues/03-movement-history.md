# 03: Movement history

Status: ready-for-agent

Blocked by: 02 (Receipts and live stock levels)

Spec: [spec.md](../spec.md). Decisions: [ADR-0003](../../../docs/adr/0003-stock-ledger.md), [ADR-0002](../../../docs/adr/0002-employee-authentication.md). Vocabulary: [GLOSSARY.md](../../../GLOSSARY.md).

## What to build

Any employee sees the full movement history of one product, in the order the movements were recorded, with the stock level after each movement and the employee who recorded it. The order depends only on the movement id, so a server clock that goes back never reorders the history.

## Acceptance criteria

- [ ] `GET /products/:id/movements`: admins and keepers get `200` with `[Movement]` of this product only; no session gets `401`; an unknown product returns `404`; a non-numeric or unsafe id returns `400`; a product without movements returns `[]`.
- [ ] The history is sorted by movement `id` ascending only, regardless of `recordedAt`. `stockLevelAfter` is the running sum in the same order.
- [ ] With equal `recordedAt` values, the order follows `id`.
- [ ] When the clock goes back between two movements, the later movement has a smaller `recordedAt` but still comes second, and `stockLevelAfter` follows `id` order. The test asserts that `recordedAt` decreases between those two entries.
- [ ] A movement recorded by an employee who is later deactivated still shows that employee's `id` and `username`.
- [ ] There is no endpoint to change or delete a movement: `PATCH` and `DELETE` on a movement path return the same response as any unknown route.
