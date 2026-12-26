# 06: Corrections

Status: ready-for-agent

Blocked by: 03 (Movement history), 05 (Write-offs and concurrency)

Spec: [spec.md](../spec.md). Decisions: [ADR-0003](../../../docs/adr/0003-stock-ledger.md), [ADR-0002](../../../docs/adr/0002-employee-authentication.md). Vocabulary: [GLOSSARY.md](../../../GLOSSARY.md).

## What to build

An admin fixes a mistake by recording a correction that increases or decreases a product's stock, always with a reason and optionally with a reference to the movement it fixes. A decreasing correction can never make the stock level negative. Keepers cannot record corrections. Corrections appear in the movement history with their direction, reason and reference.

## Acceptance criteria

- [ ] `POST /products/:id/corrections` with `{direction, quantity, reason, correctsMovementId?}`: an admin gets `201` with the movement; `kind` is `"correction"`; `note` is `null` and `reason` holds the reason; a keeper gets `403`; no session gets `401`; without `application/json` the response is `415`.
- [ ] `increase` adds to the stock level and `decrease` subtracts from it. A `decrease` beyond the stock level returns `409 insufficient_stock`, nothing is written, and the stock level is unchanged; the stock check is the same one write-offs use.
- [ ] Validation (`400`): a missing, empty or whitespace-only reason, or one over 500 characters; a missing or invalid direction; quantity boundaries as for receipts; `correctsMovementId` that is not a positive safe integer; unknown fields.
- [ ] `correctsMovementId` pointing at a movement of the same product passes, including an earlier correction and a movement that was already corrected. An unknown movement or a movement of another product returns `400 validation_failed` on `correctsMovementId`. This existence check runs inside the transaction, after the access re-check.
- [ ] The correction quantity is not limited by the quantity of the referenced movement.
- [ ] In `GET /products/:id/movements`, a correction shows `direction`, `reason` and `correctsMovementId`, its `note` is `null`, and `stockLevelAfter` accounts for its direction.
- [ ] Seam 2, `recordCorrection`: a deactivated admin, a deleted or expired session, and a session of another employee get `ActorSessionEndedError`; an admin demoted to keeper gets `ActorNotAllowedError`; nothing is written in either case.
- [ ] Error precedence (seam 1): a keeper with an invalid correction body gets `403`, not `400`.
