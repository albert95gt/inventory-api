# 02: Receipts and live stock levels

Status: ready-for-agent

Blocked by: 01 (Create and list products)

Spec: [spec.md](../spec.md). Decisions: [ADR-0003](../../../docs/adr/0003-stock-ledger.md), [ADR-0002](../../../docs/adr/0002-employee-authentication.md). Vocabulary: [GLOSSARY.md](../../../GLOSSARY.md).

## What to build

An admin or a keeper records a receipt for a product, with an optional note. The receipt is returned with the employee who recorded it and the stock level right after it. From now on, every product's stock level is computed from its stock movements, and `needsReorder` in the product list and product view follows it.

## Acceptance criteria

- [ ] `POST /products/:id/receipts` with `{quantity, note?}`: an admin and a keeper get `201` with the `Movement` shape `{id, productId, kind, direction, quantity, note, reason, correctsMovementId, recordedAt, recordedBy: {id, username}, stockLevelAfter}`; `kind` is `"receipt"`; `direction`, `reason` and `correctsMovementId` are `null`; `recordedAt` is the server time; no session gets `401`; without `application/json` the response is `415`.
- [ ] The stock level is the sum of the product's movements, computed when read. There is still no stored stock level column. After receipts of 3 and 4, `GET /products` and `GET /products/:id` show `stockLevel` 7 and `stockLevelAfter` of the second receipt is 7.
- [ ] `needsReorder` follows the computed stock level: below the reorder point is `true`, equal to it is `false`, reorder point 0 is always `false`.
- [ ] Quantity boundaries (`400`): 0, −1, 1,000,001, `1.5` and `"5"` fail; 1 and 1,000,000 pass.
- [ ] Note: omitted is stored and returned as `null`; 500 characters pass; 501 characters, empty and whitespace-only fail with `400`; surrounding spaces are trimmed. Unknown fields return `400`.
- [ ] An unknown product id returns `404`; a non-numeric or unsafe id returns `400`.
- [ ] The `stock_movements` table follows the spec's schema, with `CHECK` constraints `quantity > 0`, `direction` not null exactly for corrections, and `note` not null for corrections; foreign keys to products, employees and the corrected movement.
- [ ] The receipt runs in an `IMMEDIATE` transaction that starts with the access re-check from 01.
- [ ] Seam 2, `recordReceipt`: a deactivated employee, a deleted or expired session, and a session of another employee get `ActorSessionEndedError`; nothing is written and the stock level is unchanged. An admin demoted to keeper can still record a receipt.
- [ ] The migration is generated with `drizzle-kit generate` and committed.
