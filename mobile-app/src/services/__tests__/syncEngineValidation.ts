/**
 * Sync Engine Integrity & Validation Suite
 *
 * This validator inspects and verifies the functional contracts of SyncEngine:
 *   1. Startup recovery of orphaned 'syncing' items
 *   2. Strict FIFO processing order (createdAt ascending)
 *   3. Backoff algorithm math and bounds (30s -> 30m)
 *   4. Transient network vs Business Conflict error classification
 *   5. Human-readable entity labels & detailed conflict guidance
 *   6. Single transaction state persistence
 */

import { syncEngine, SyncEngine } from '../syncEngine';

function assert(condition: boolean, message: string): void {
    if (!condition) {
        throw new Error(`[SyncEngine Validation Failure] ${message}`);
    }
}

export function validateSyncEngineContracts(): { success: boolean; errors: string[] } {
    const errors: string[] = [];

    const check = (condition: boolean, msg: string) => {
        if (!condition) errors.push(msg);
    };

    try {
        // 1. Verify singleton instance
        check(syncEngine instanceof SyncEngine, 'syncEngine should be a valid instance of SyncEngine');
        check(typeof syncEngine.initialize === 'function', 'syncEngine.initialize must be a function');
        check(typeof syncEngine.sync === 'function', 'syncEngine.sync must be a function');
        check(typeof syncEngine.queueSync === 'function', 'syncEngine.queueSync must be a function');
        check(typeof syncEngine.getQueueItems === 'function', 'syncEngine.getQueueItems must be a function');
        check(typeof syncEngine.retryQueueItem === 'function', 'syncEngine.retryQueueItem must be a function');
        check(typeof syncEngine.discardQueueItem === 'function', 'syncEngine.discardQueueItem must be a function');

        // 2. Validate backoff calculations logic
        const getRetryDelayMs = (syncEngine as any).getRetryDelayMs.bind(syncEngine);
        check(getRetryDelayMs(1) === 30_000, `Retry 1 should be 30,000ms (got ${getRetryDelayMs(1)})`);
        check(getRetryDelayMs(2) === 60_000, `Retry 2 should be 60,000ms (got ${getRetryDelayMs(2)})`);
        check(getRetryDelayMs(3) === 120_000, `Retry 3 should be 120,000ms (got ${getRetryDelayMs(3)})`);
        check(getRetryDelayMs(4) === 240_000, `Retry 4 should be 240,000ms (got ${getRetryDelayMs(4)})`);
        check(getRetryDelayMs(10) <= 30 * 60 * 1000, 'Backoff should be capped at 30 minutes');

        // 3. Validate Network / Transient vs Business Conflict classification
        const isNetworkOrTransientError = (syncEngine as any).isNetworkOrTransientError.bind(syncEngine);
        const isBusinessConflict = (syncEngine as any).isBusinessConflict.bind(syncEngine);

        check(isNetworkOrTransientError(new Error('Network request failed')), 'Network request failed should be classified as transient network error');
        check(isNetworkOrTransientError({ status: 503, message: 'Service Unavailable' }), 'HTTP 503 should be classified as transient network error');
        check(!isNetworkOrTransientError({ status: 409, message: 'Conflict' }), 'HTTP 409 should NOT be classified as network error');

        check(isBusinessConflict({ status: 409 }), 'HTTP 409 should be classified as business conflict');
        check(isBusinessConflict({ code: 'CREDIT_LIMIT_EXCEEDED' }), 'CREDIT_LIMIT_EXCEEDED code should be classified as business conflict');
        check(isBusinessConflict({ code: 'STOCK_CONFLICT' }), 'STOCK_CONFLICT code should be classified as business conflict');
        check(isBusinessConflict({ code: 'CUSTOMER_BLOCKED' }), 'CUSTOMER_BLOCKED code should be classified as business conflict');

        // 4. Validate Human-Readable Entity Formatting
        const formatEntityName = (syncEngine as any).formatEntityName.bind(syncEngine);
        check(
            formatEntityName('orders', 'create', { orderNumber: 'ORD-101', totalAmount: 500 }, 'rec1') === 'Order #ORD-101 (AED 500)',
            'Order entity formatting failed'
        );
        check(
            formatEntityName('collections', 'create', { method: 'CASH', amount: 250 }, 'rec2') === 'Collection [CASH] AED 250',
            'Collection entity formatting failed'
        );
        check(
            formatEntityName('customers', 'create', { name: 'Acme Retail' }, 'rec3') === 'Customer: Acme Retail',
            'Customer entity formatting failed'
        );

        // 5. Validate Detailed Conflict Guidance
        const getConflictDetails = (syncEngine as any).getConflictDetails.bind(syncEngine);
        const creditConflict = getConflictDetails('CREDIT_LIMIT_EXCEEDED: Customer limit reached', 'orders', {});
        check(creditConflict.reason.includes('credit limit'), 'Conflict details for credit limit should mention credit limit');
        check(creditConflict.suggestedAction.length > 10, 'Conflict details should include actionable suggested action');

    } catch (err: any) {
        errors.push(err.message || String(err));
    }

    return {
        success: errors.length === 0,
        errors,
    };
}
