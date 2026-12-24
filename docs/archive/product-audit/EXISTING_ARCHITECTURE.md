# Existing Architecture
- Auth: JWT access + refresh tokens (RefreshToken model), bcryptjs, fail-fast JWT_SECRET, helmet, express-rate-limit (write/upload/location limiters), CORS allowlist.
- Authz: roles ADMIN/SALESMAN/ACCOUNTANT/SUPERVISOR/WAREHOUSE/AUDITOR/USER; `permissionMatrix.js` (26 permissions) used only on some routes; others use `requireRole`. Salesman scoping via territoryId.
- Layers: mostly routes -> services -> `database.js` (1.1k LOC Prisma wrapper). Business logic partly inline in index.js. DDD layers exist only for deliveries/vehicles.
- Stock: `StockLedger` + `VanStock` + `WarehouseStock` + `Batch`; stockLedgerService (837 LOC) with atomic updates, reversal links. Offline-sync path deliberately allows negative van stock and flags variance.
- Sync: /api/sync + /api/mobile, IdempotencyRecord, clientRequestId unique on orders/invoices/collections, OfflineNumberRange, syncConflictService (credit-limit and order conflicts).
- Compliance: vatService (5%/0/exempt, inclusive/exclusive, line-level rounding), TRN fields, e-invoice log/QR/hash fields (EInvoiceLog), VATReturn, ComplianceItem/Document.
- Integrations: IntegrationOutboxEvent, ErpMapping, erpConnector (stub-level, 60 LOC), Expo push, S3/MinIO storage, Sentry.
- Deploy: Dockerfile(+backend), docker-compose, Netlify/Vercel configs, PgBouncer pooled URL + DIRECT_URL.
