# Performance Test Plan

**Goal:** Produce measured evidence missing from RC1 (performance score was low due to lack of device metrics).  
**Do not change application code** to “optimize” during this plan unless a Critical/High defect is proven.

---

## Environment

| Item | Value |
|------|-------|
| Build | Pilot candidate APK/AAB |
| Device | Mid-tier Android from device matrix |
| Data | ≥200 products, ≥100 customers (see UAT test data) |
| Network | Wi‑Fi and cellular runs |

## Method

1. Force-stop app; clear from recents for cold start.  
2. Use consistent stopwatch or Android Vitals / simple instrumentation notes.  
3. Repeat each metric **3 times**; record median.  
4. Capture memory via Android Profiler or `adb shell dumpsys meminfo com.vansales.executive` at idle after sync.  

## Benchmarks & targets (Pilot guidance)

| Metric | Method | Target (guidance) | Median | Pass |
|--------|--------|-------------------|--------|------|
| Cold start to Login interactive | Kill → launch | < 5s on mid-tier | | ☐ |
| Cold start to Dashboard (cached session) | Kill → launch logged-in | < 7s | | ☐ |
| Warm start to Dashboard | Background → foreground | < 2s | | ☐ |
| Database / Watermelon init (first after install) | Time to usable customers list | < 10s | | ☐ |
| Sync bootstrap (first) | Login → data ready | < 60s on Wi‑Fi for pilot data volume | | ☐ |
| Incremental sync | Header sync idle queue | < 15s typical | | ☐ |
| Large product list scroll | 200+ SKUs | No freeze >1s; scroll usable | | ☐ |
| Large customer list scroll | 100+ | Same | | ☐ |
| Large order cart | 30+ lines | Totals update <500ms perceived | | ☐ |
| Offline queue drain | 10 queued orders | All sync; 0 duplicates | | ☐ |
| Memory after sync idle | PSS / Java heap note | No continual climb on idle 10 min | | ☐ |
| Battery full-day field script | Start/end % | Note only; flag if >25%/hour idle GPS | | ☐ |
| CPU during sync | Profiler sample | Note spikes; no sustained 100% after sync | | ☐ |

Targets are **guidance for Pilot**, not contractual SLAs, until Product Owner ratifies.

## Reporting

Attach device model, OS, build number, data volume, network type, and raw timings to Pilot weekly review.

## Out of scope

Load testing the API at thousands of RPS (separate ops exercise if required).
