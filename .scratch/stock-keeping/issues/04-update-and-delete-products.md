# 04: Update and delete products

Status: ready-for-agent

Blocked by: 02 (Receipts and live stock levels)

Spec: [spec.md](../spec.md). Decisions: [ADR-0003](../../../docs/adr/0003-stock-ledger.md), [ADR-0002](../../../docs/adr/0002-employee-authentication.md). Vocabulary: [GLOSSARY.md](../../../GLOSSARY.md).

## What to build

An admin changes a product's name, SKU, reorder point or unit at any time, and deletes a product that has no movements. A product with movements cannot be deleted. After a product is deleted, its SKU is free again.

## Acceptance criteria

- [ ] `PATCH /products/:id` with any of `{name, sku, reorderPoint, unit}`: an admin gets `200` with the product; a keeper gets `403`; no session gets `401`. An empty body or an unknown field returns `400`. The validation rules are the same as on create.
- [ ] Patch works on a product with movements; after an SKU change the product's history and stock level are unchanged.
- [ ] A taken SKU in any letter case returns `409 sku_taken` on patch; patching a product to its own SKU in another letter case succeeds.
- [ ] `DELETE /products/:id` on a product without movements: an admin gets `204`; the product is gone and its SKU can be used by a new product. A keeper gets `403`.
- [ ] `DELETE` on a product with a movement returns `409 {"error":"product_has_movements"}`, and the product is still there.
- [ ] `DELETE` with `Content-Type: application/json` and no body returns `204`, not `400 invalid_json`; without the header it returns `415` (ADR-0002). A body that is sent is ignored.
- [ ] Unknown product id returns `404` on patch and delete; a non-numeric or unsafe id returns `400`.
- [ ] Update and delete each run in one `IMMEDIATE` transaction that starts with the access re-check, then the existence, SKU and movement checks.
- [ ] Seam 2, `updateProduct` and `deleteProduct`: a deactivated admin, a deleted or expired session, a session of another employee, an admin demoted to keeper, and a keeper's real session all fail with the right error, and nothing changes. For a deactivated admin, an unknown product id gives `ActorSessionEndedError`, not `ProductNotFoundError`, and deleting a product with movements gives `ActorSessionEndedError`, not `ProductHasMovementsError`.
- [ ] Error precedence (seam 1): an admin with an invalid patch body for an unknown product id gets `400`, not `404`.
