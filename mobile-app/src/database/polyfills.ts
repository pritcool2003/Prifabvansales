/**
 * Hermes does not provide a browser-like performance.now with .bind.
 * WatermelonDB calls performance.now.bind() at import time and will crash
 * the Android release APK without this polyfill.
 * Must run before any @nozbe/watermelondb import.
 */
(function patchPerformanceNowBind() {
  try {
    const perf =
      (typeof globalThis !== 'undefined' && (globalThis as any).performance) ||
      (typeof global !== 'undefined' && (global as any).performance) ||
      (typeof window !== 'undefined' && (window as any).performance);

    if (!perf || typeof perf.now !== 'function') {
      const now = () => Date.now();
      const shim = { now };
      if (typeof globalThis !== 'undefined') (globalThis as any).performance = shim;
      if (typeof global !== 'undefined') (global as any).performance = shim;
      return;
    }

    if (typeof perf.now.bind !== 'function') {
      const originalNow = perf.now;
      const boundNow = () => originalNow.call(perf);
      perf.now = boundNow;
    }
  } catch {
    // Never block boot on polyfill failure
  }
})();

export {};
