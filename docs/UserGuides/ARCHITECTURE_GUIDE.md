# Architecture Guide (Frozen)

**Status:** Architecture FROZEN at RC1. Do not redesign without change control.

## System context

```text
┌─────────────────┐     HTTPS      ┌──────────────────┐
│ Next.js Back-   │ ◄────────────► │ Express API      │
│ office (app/)   │                │ (server/ + Prisma)│
└─────────────────┘                └────────┬─────────┘
                                            │
                                   ┌────────▼─────────┐
                                   │ PostgreSQL       │
                                   │ (+ PgBouncer)    │
                                   └──────────────────┘
┌─────────────────┐     HTTPS      ┌──────────────────┐
│ Expo RN Mobile  │ ◄────────────► │ Same API         │
│ (mobile-app/)   │                │ + sync endpoints │
└────────┬────────┘                └──────────────────┘
         │
    WatermelonDB (native)
```

## Mobile layering (mandatory)

```text
Screen → DeviceService / printerService / OpsService / financial engines
           → Adapters → SDK / hardware
```

| Framework | Location | Rule |
|-----------|----------|------|
| Device | `mobile-app/src/services/device` | No direct Expo device SDK in screens |
| Printing | `mobile-app/src/services/printing` | Screens use `printerService` only |
| Document output | `mobile-app/src/services/document` | PDF/share from snapshots |
| Operations | `mobile-app/src/services/ops` | Logging/monitoring/flags/health |
| Offline sync | `syncEngine` + WatermelonDB | Frozen business sync behavior |
| Financial | VAT, pricing, promotions, returns, settlement | Frozen engines |

## Auth model

- Web: cookie session (no bearer JWT in browser storage).  
- Mobile: token in SecureStore (native).  

## Key docs

- `PRINTING.md`, `DEVICE.md`, `OPS.md`  
- `docs/archive/RC1_CERTIFICATION_REPORT.md`  
- `README.md` known gaps  

## Explicit non-architecture

Biometrics, mPOS, on-device LLM, guaranteed OS background sync interval — **not** part of frozen architecture.
