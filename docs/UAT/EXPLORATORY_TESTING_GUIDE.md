# Exploratory Testing Guide

Use time-boxed charters. Log interesting failures with the bug template. Do not require scripted steps.

## Session rules

- 60–90 minutes per charter  
- Note surprises, confusion, data oddities  
- Prefer mid-tier Android used in pilot  
- Stay within implemented features  

## Charters

### C1 — Offline chaos

Toggle airplane mode during order, collection, return, and Day End. Reconnect in different orders. Look for duplicates, stuck queues, crashes.

### C2 — Permission denial

Deny camera, then gallery, then location, then notifications. Confirm DeviceService messaging; ensure no white screen.

### C3 — Fat finger / large catalogs

Search and scroll large product/customer lists; rapid add/remove cart lines; rotate device if supported.

### C4 — Role hopping

Same device: login different roles (clear secure storage between). Hunt for cached data leakage.

### C5 — Print path stress

Repeated PDF generate/share; switch A4/thermal; disconnect printer mid-job (if hardware available).

### C6 — Sync conflict curiosity

Two devices same salesman if available; edit overlapping entities; observe Sync Issues BO behavior.

## Debrief

Capture: bugs filed, questions for PO, UX friction (non-blocking notes).
