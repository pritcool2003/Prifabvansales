# Archived screens (Phase 1 — RC1)

Archived on 2026-08-03 during Production Readiness Phase 1.

## Proven unused before archive

| File | Imports | Navigator | Runtime navigate() |
|------|---------|-----------|--------------------|
| `BeatScreen.tsx` | None outside itself | Not registered in `AppNavigator.tsx` | None |
| `InventoryScreen.tsx` | None outside itself | Not registered in `AppNavigator.tsx` | None |

## Active replacements

- Beat / route UX: `screens/beat/BeatPlanScreen.tsx` → re-exports `screens/route/RouteScreen.tsx` (tab **Beat Plan**).
- Van stock UX: `screens/van-stock/VanStockScreen.tsx` (More → Van Stock).

## Policy

Verify → Deprecate → Archive → Delete.

These files are archived (removed from the live screen tree). Permanent deletion may follow after RC1 UAT if no restore request is made.

Do **not** re-import these into the navigator without product approval.
