# M4.4 Implementation roadmap (proposal, awaiting approval)

Date: 2026-11-19. Nothing here has been started. Based on `M4_4_WORKFLOW_GAP_ASSESSMENT.md`. Priority order: financial correctness, inventory integrity, customer-facing importance, offline reliability, dependencies.

Standing rules for every sub-milestone: no Git; no production access; `vansales` untouched without separate approval; scratch databases only; back up each file before editing; keep API contracts unless a change is justified and documented; no unrelated schema-drift repair; no M5; no physical-device claims; failing tests are never skipped or downgraded; evidence standard = affected files 10 of 10 consecutive, full suite 5 of 5, both typechecks pass.

## Proposed sequence

| Step | Scope | Why this order | Depends on |
|---|---|---|---|
| **M4.4.1** Server contract tests (no behaviour change unless a bug is found) | Dedicated suites: return approve -> credit note -> inspect -> restock; partial-receipt transfers (partial, over-receipt, cumulative, resolve, replay); OB ALIGN (admin only, concurrency, NEW_ONLY vs ALIGN); PDC lifecycle HTTP; credit/debit note status and apply; `PUT /collections/:id` contract | Closes M4.3G gaps 5a first; later UI work can then lean on proven server rules | none |
| **M4.4.2** Collections integrity fix | Remove or repair mobile Verify/Deposit (decision D1); stop `depositReference` overwriting `refNo`; align server response | Financial/audit defect, small, high value | 4.1 contract test for PUT |
| **M4.4.3** Return-to-credit-note chain | Define "Pending Approval" credit note effect; web credit-note detail/approve/apply UI, fix dead links and status vocabulary; web return flow wording; mobile status vocabulary | Financial correctness; unblocks note UIs | 4.1 |
| **M4.4.4** Warehouse partial receipt | Web receive dialog with per-line `receivedQty`, shortage display and resolve; optional mobile receipt screen producing `transferReceipts` (decision D2) | Inventory integrity | 4.1 |
| **M4.4.5** Mobile collections parity | Multi-invoice allocation, auto-allocate, on-account, post-dated cheque -> PDC capture (decision D3), idempotent offline replay | Customer-facing, depends on server rules proven | 4.1, 4.2 |
| **M4.4.6** Debit notes and PDC operations UI | Remove fake buttons or implement record-payment through collections; PDC views for mobile if D3 = yes | Operational | 4.3, 4.5 |
| **M4.4.7** Settlement, unload and count hardening | Rejected-settlement and recount round trip on mobile, conflict surfacing for rejected unload/count, stale snapshot handling | Offline reliability | 4.1 |
| **M4.4.8** Pre-sales orders | Verify mobile offline pre-sale path, stock reservation, delivery hand-off; fix gaps found | Customer-facing; larger unknown | 4.1 |
| **M4.4.9** UI test harness and closure | Decide on browser and emulator tests (D4); closure report with the production-gating list | Last | all |

Dependencies in one line: 4.1 -> {4.2, 4.3, 4.4, 4.7, 4.8}; 4.2 -> 4.5; 4.3 -> 4.6; 4.5 -> 4.6.

## Acceptance criteria per step
- **4.1** All listed scenarios pass 10 of 10 on a scratch database; any server defect found is reported, then fixed with a failing-then-passing test; suite size and counts recorded.
- **4.2** No mobile action reports success unless the server changed state; receipt reference never overwritten; HTTP test proves it; mobile typecheck passes.
- **4.3** A returned and approved item produces exactly one credit note; approving and applying it changes the customer balance once (replay-safe); no dead links; statuses shown equal server values; web typecheck passes.
- **4.4** Partial receipt of 2 of 5 then 5 of 5 yields cumulative stock with no duplicate ledger entries; shortage resolve closes the transfer; UI refuses over-receipt before submit and shows the server code if it still occurs.
- **4.5** Offline multi-invoice collection replays exactly once; allocation matches the server planner; on-account creates unallocated credit; typecheck and sync tests pass.
- **4.6** No button without a server effect; PDC state changes visible in clients.
- **4.7** Rejected offline unload/count/settlement shows the server reason and does not retry forever or lose data.
- **4.8** Pre-sale order created offline reaches fulfilment once, stock reserved once, shown correctly on both clients.
- **4.9** Closure report states exactly what was verified by code, emulator, or device (device = none unless actually tested).

## Estimates (effort, relative; code reading only, wide uncertainty)
4.1 large (several suites), 4.2 small, 4.3 medium-large, 4.4 medium, 4.5 large, 4.6 small-medium, 4.7 medium, 4.8 medium-large (unknowns), 4.9 small-medium.

## Decisions needed from you
- **D1** Mobile Verify/Deposit: remove the buttons (recommended) or build a real server-side deposit state?
- **D2** Is warehouse receipt performed on mobile or office-only (recommended: office-only on web first)?
- **D3** Is PDC capture on the van in scope (recommended: capture only, office handles deposit/realize/bounce)?
- **D4** UI test strategy: add Playwright for web and keep mobile at typecheck plus emulator checklist (recommended), or none?
- **D5** Should "Pending Approval" credit notes affect the customer balance before approval? (needs confirmation against current server behaviour in 4.1.)

## M4.3 production-gating list (still open, not addressed by M4.4 unless stated)
Node 18 base image; Compose/PgBouncer; non-Windows/arm64; reconciliation FK `NOT VALID` and 84 missing FKs; OB ALIGN, partial-receipt transfers and return flows untested (**targeted by 4.1**); unexplained earlier test failure; `.env` permissions, old JWT secret, demo account default password, physical-device testing, HTTPS/signing, secret manager, production-size backup drills; non-transactional PO/EXP/CUST/RT reservations; non-idempotent customer and van-transfer creation; manual customer-code collision.
