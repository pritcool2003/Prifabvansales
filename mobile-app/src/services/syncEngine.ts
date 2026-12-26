import { database } from '../database';
import { SyncQueue } from '../database/models/SyncQueue';
import { ProductRepository } from '../repositories/ProductRepository';
import { CustomerRepository } from '../repositories/CustomerRepository';
import { OrderRepository } from '../repositories/OrderRepository';
import { CustomerPricingRepository } from '../repositories/CustomerPricingRepository';
import { PromotionRepository } from '../repositories/PromotionRepository';
import { apiClient } from '../services/api';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Q } from '@nozbe/watermelondb';
import { createClientRequestId } from './clientRequestId';
import { setSyncStatus } from './syncStatus';
import { assertSecureApiUrl, API_BASE_URL_VALUE } from './apiSecurity';
import { resolveOwnership, stampOwner, evaluateSubmission, ownerOf, queueDisplayState, QueueDisplayState } from './queueOwnership';
import { SyncRunGate, RunHandle } from './syncLifecycle';
import { AccountChangedError, SessionState } from './sessionBinding';
import { queueRecordAtomically } from './atomicQueue';
import { credentialAvailabilityReason, isPreDispatchAvailabilityFailure, SYNC_PAUSE_TEXT, SyncPauseReason } from './credentialAvailability';

const LAST_SYNC_KEY = 'last_sync_timestamp';
const MAX_RETRIES = 5;
const BASE_RETRY_DELAY_MS = 30_000; // 30 seconds
const MAX_RETRY_DELAY_MS = 30 * 60 * 1000; // 30 minutes

export type SyncState = 'idle' | 'syncing' | 'error';

export interface SyncStatus {
    state: SyncState;
    pending: number;
    retrying: number;
    failed: number;
    conflicts: number;
    synced: number;
    lastSyncAt: number | null;
    /** Generic counts only (never details): queued work of another account / of unknown owner that this account does not see or send. */
    heldOtherAccount: number;
    heldUnknownOwner: number;
}

export interface SyncQueueSnapshotItem {
    id: string;
    tableName: string;
    recordId: string;
    clientRequestId?: string;
    action: string;
    status: string;
    retryCount: number;
    nextRetryAt?: number;
    lastAttemptAt?: number;
    errorMessage?: string;
    createdAt: Date;
    // Human-readable enhanced fields
    entityName: string;
    /** M4.4.5B-S1: queued, in_progress, failed, conflict, server_confirmed (held states are never listed for another account). */
    displayState: QueueDisplayState;
    conflictDetails?: {
        reason: string;
        suggestedAction: string;
    };
}

export class SyncEngine {
    private productRepo = new ProductRepository();
    private customerRepo = new CustomerRepository();
    private orderRepo = new OrderRepository();
    private customerPricingRepo = new CustomerPricingRepository();
    private promotionRepo = new PromotionRepository();
    private syncQueueCollection = database.get<SyncQueue>('sync_queue');
    private gate = new SyncRunGate();
    private currentRun: RunHandle | null = null; // the run's immutable identity: the account it started with
    private heldOtherAccount = 0; // queued items of another account that this run did not send
    private heldUnknownOwner = 0; // queued items without a known owner (created before ownership stamping) that this run did not send
    private state: SyncState = 'idle';
    private initialized = false;

    /**
     * Cold startup initialization:
     * Recovers any stale 'syncing' items back to 'pending' state
     * that were left behind by force-close, power-loss, or process termination.
     */
    async initialize(): Promise<{ recoveredCount: number }> {
        if (this.initialized) return { recoveredCount: 0 };

        try {
            const staleItems = await this.syncQueueCollection
                .query(Q.where('status', 'syncing'))
                .fetch();

            let recoveredCount = 0;
            if (staleItems.length > 0) {
                await database.write(async () => {
                    for (const item of staleItems) {
                        await item.update((record) => {
                            record.status = 'pending';
                            record.errorMessage = undefined;
                        });
                        recoveredCount++;
                    }
                });
                console.log(`[SYNC_RECOVERY] Reset ${recoveredCount} stale 'syncing' item(s) to 'pending' on startup.`);
            }

            this.initialized = true;
            return { recoveredCount };
        } catch (error) {
            console.error('[SYNC_RECOVERY] Failed startup queue recovery:', error);
            return { recoveredCount: 0 };
        }
    }

    /**
     * Main sync pipeline - triggers initialization, pulls server changes, then pushes local queue.
     */
    async sync(): Promise<void> {
        if (!this.initialized) {
            await this.initialize();
        }

        // S1.5: while a logout is waiting for the active run, no new run may start.
        if (this.gate.isLogoutPending()) {
            console.log('[SYNC] Sign-out is pending - not starting a new sync run');
            return;
        }

        // C2-B: while a run is active a further call reads nothing and publishes nothing; the active run reports its own result.
        if (this.gate.isRunning()) {
            console.log('[SYNC] Sync already in progress - skipping duplicate run');
            return;
        }

        // C2-B: every credential check before the run is inside ONE error boundary. Only explicitly classified credential-availability
        // failures pause synchronisation (nothing sent, queue and credentials untouched, session kept); anything else stays an error.
        let accountId: string | null;
        try {
            // Missing session: do not send requests that are certain to be rejected, and never touch the queue. An UNREADABLE store is
            // not a missing session (C2-A): it pauses instead, and nothing is adopted, refreshed, pushed or deleted.
            const presence = await apiClient.sessionPresence();
            if (presence !== 'present') {
                this.pauseBeforeRun(presence === 'absent' ? 'sign_in_required'
                    : apiClient.credentialHealth().state === 'credential-unknown' ? 'credential_state_unknown' : 'storage_unavailable');
                return;
            }

            // S1.1: the run belongs to the account that is signed in now. An unknown account does not start a run.
            accountId = await apiClient.ensureSessionAccount();
            if (!accountId) {
                this.pauseBeforeRun('sign_in_required');
                return;
            }

            // S2.0b: never synchronise while the current credentials are not saved on this device (a refresh was rotated by the server but
            // could not be stored): the save is retried first; if it still fails, nothing is pulled or pushed and the queue is untouched.
            const readiness = await apiClient.syncReadiness();
            if (readiness !== 'ready') {
                this.pauseBeforeRun(readiness === 'not-saved' ? 'credentials_not_saved' : readiness === 'state-unknown' ? 'credential_state_unknown' : 'storage_unavailable');
                return;
            }
        } catch (error) {
            const reason = credentialAvailabilityReason(error);
            if (reason) {
                this.pauseBeforeRun(reason);
                return;
            }
            if (!this.gate.isRunning()) {
                this.state = 'error';
                setSyncStatus({ phase: 'error', finishedAt: Date.now(), step: undefined, error: (error as any)?.message || String(error) });
            }
            throw error;
        }

        const run = this.gate.tryStart(accountId);
        if (!run) {
            console.log('[SYNC] Sync already in progress - skipping duplicate run');
            return;
        }
        this.currentRun = run;
        this.state = 'syncing';
        console.log('[SYNC_STARTED] Starting full sync cycle...');
        setSyncStatus({ phase: 'syncing', startedAt: Date.now(), error: undefined, step: 'Starting' });

        try {
            // Step 1: Pull data from server to update local cache
            await this.pullFromServer();

            // Step 2: Push queued local modifications to server
            await this.pushToServer();

            if (run.shouldStop()) {
                // Stopped for sign-out at an item boundary: the rest of the queue is untouched and waits for the owner.
                this.state = 'idle';
                setSyncStatus({ phase: 'idle', finishedAt: Date.now(), error: undefined, step: undefined, message: 'Synchronisation stopped for sign-out. Remaining work is kept on this device.' });
                return;
            }

            // Step 3: Update last successful sync timestamp
            await AsyncStorage.setItem(LAST_SYNC_KEY, Date.now().toString());

            this.state = 'idle';
            const held = [
                this.heldOtherAccount > 0 ? `${this.heldOtherAccount} queued item(s) belong to another account` : '',
                this.heldUnknownOwner > 0 ? `${this.heldUnknownOwner} queued item(s) have no known owner` : '',
            ].filter(Boolean);
            setSyncStatus({ phase: 'ok', finishedAt: Date.now(), error: undefined, step: undefined, message: held.length ? `Synchronised. ${held.join(' and ')}; they were not sent and are kept on this device.` : 'Synchronised' });
            console.log('[SYNC_SUCCESS] Full sync completed successfully.');
        } catch (error) {
            if ((error as any)?.code === 'ACCOUNT_CHANGED' || (error as any)?.details?.code === 'ACCOUNT_CHANGED') {
                // Account changed during the run: stop quietly. Nothing was sent for the new account, the queue is preserved.
                this.state = 'idle';
                setSyncStatus({ phase: 'idle', finishedAt: Date.now(), error: undefined, step: undefined, message: 'Account changed: synchronisation stopped. Queued work is kept on this device.' });
                console.warn('[SYNC_ACCOUNT_CHANGED] Run stopped because the signed-in account changed; queue preserved.');
                return;
            }
            const pauseReason = credentialAvailabilityReason(error);
            if (pauseReason) {
                // C2-B: the credentials became unavailable during the run (before a pull stage or a push): paused, not failed. Nothing was
                // sent for the interrupted step, the queue item was restored, no credential, marker or session was changed.
                this.publishPause(pauseReason);
                console.warn(`[SYNC_PAUSED] ${pauseReason}: synchronisation paused; queue and credentials preserved.`);
                return;
            }
            if ((error as any)?.status === 401) {
                // Authentication failure, not a sync failure: queue items stay pending.
                this.state = 'idle';
                setSyncStatus({ phase: 'auth_required', finishedAt: Date.now(), step: undefined, error: 'Sign-in required. Your offline work is safe and will sync after you sign in.' });
                console.warn('[SYNC_AUTH_REQUIRED] Session rejected by the server; sync stopped, queue preserved.');
                return;
            }
            this.state = 'error';
            setSyncStatus({ phase: 'error', finishedAt: Date.now(), step: undefined, error: (error as any)?.message || String(error) });
            console.error('[SYNC_FAILURE] Sync cycle failed:', error);
            throw error;
        } finally {
            this.currentRun = null;
            run.finish();
        }
    }

    /** C2-B: a pause found before a run starts; never overwrites the status of a run that became active meanwhile. */
    private pauseBeforeRun(reason: SyncPauseReason): void {
        if (this.gate.isRunning()) return;
        this.publishPause(reason);
    }

    /** C2-B: publish a paused state (fixed text, no credential material). Changes no credential, marker, session or queue item. */
    private publishPause(reason: SyncPauseReason): void {
        this.state = 'idle';
        setSyncStatus({ phase: 'auth_required', reason, finishedAt: Date.now(), step: undefined, error: SYNC_PAUSE_TEXT[reason] });
    }

    private requireRun(): RunHandle {
        if (!this.currentRun) throw new Error('No synchronisation run is active.');
        return this.currentRun;
    }

    private isAccountChanged(error: any): boolean {
        return error?.code === 'ACCOUNT_CHANGED' || error?.details?.code === 'ACCOUNT_CHANGED';
    }

    /** The session must still be the one the run started with (same account, no sign-out or sign-in in between). */
    private assertRunSession(state: SessionState, run: RunHandle) {
        if (!apiClient.isSessionUnchanged(state, run.accountId)) throw new AccountChangedError();
    }

    /** Logout coordination (S1.5): wait up to 10 s for the active run, then request a stop at the next item boundary. */
    stopForLogout() {
        return this.gate.stopForLogout({ graceMs: 10_000, settleMs: 60_000, sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) });
    }

    endLogout() {
        this.gate.endLogout();
    }

    isLogoutPending() {
        return this.gate.isLogoutPending();
    }

    /**
     * Pull master & operational data from server
     */
    private async pullFromServer() {
        console.log('[SYNC_PULL] Fetching bootstrap data from server...');
        const counts: Record<string, number> = { products: 0, customers: 0, orders: 0, customerPrices: 0, promotions: 0 };

        try {
            const API_BASE_URL = API_BASE_URL_VALUE;
            assertSecureApiUrl(API_BASE_URL);
            // S1.4: everything this pull stores belongs to the run's account; the session is re-checked before any write.
            const run = this.requireRun();
            const sessionState = apiClient.getSessionState();
            this.assertRunSession(sessionState, run);
            // S2.0b: the run's credentials are captured ONCE as a session ticket; the pull never reads the token from the store again
            const runTicket = await apiClient.captureTicket(run.accountId);
            this.assertRunSession(sessionState, run); // the ticket belongs to the run's session

            const fetchJSON = async (endpoint: string) => {
                this.assertRunSession(sessionState, run);
                const res = await fetch(`${API_BASE_URL}${endpoint}`, apiClient.ticketRequestInit(runTicket));
                if (!res.ok) {
                    const err: any = new Error(`HTTP ${res.status} on ${endpoint}`);
                    err.status = res.status;
                    throw err;
                }
                return res.json();
            };

            // Paged bootstrap: repeat with the per-entity cursors until the server reports nothing more.
            // (A catalogue or customer base larger than one page used to be silently truncated.)
            let cursor: Record<string, string> = {};
            let pages = 0;
            let hasMore = false;
            const deliveredCustomerIds = new Set<string>();
            do {
                if (run.shouldStop()) return; // sign-out requested: stop at a page boundary
                setSyncStatus({ step: `Downloading page ${pages + 1}` });
                const qs = new URLSearchParams({ limit: '500' });
                if (Object.keys(cursor).length) qs.set('cursor', JSON.stringify(cursor));
                const bootstrap = await fetchJSON(`/api/sync/bootstrap?${qs.toString()}`);
                this.assertRunSession(sessionState, run); // never write this response if the account changed while it was in flight
                const products = bootstrap.entities?.products || [];
                const customers = bootstrap.entities?.customers || [];
                const orders = bootstrap.entities?.orders || [];
                const customerPrices = bootstrap.entities?.prices?.customerPrices || bootstrap.entities?.customerPrices || bootstrap.entities?.customer_pricing || [];
                const promotions = bootstrap.entities?.promotions || [];

                await Promise.all([
                    this.productRepo.syncFromServer(products),
                    this.customerRepo.syncFromServer(customers),
                    this.orderRepo.syncFromServer(orders),
                    this.customerPricingRepo.syncFromServer(customerPrices),
                    this.promotionRepo.syncFromServer(promotions),
                ]);
                customers.forEach((c: any) => c?.id && deliveredCustomerIds.add(c.id));
                counts.products += products.length; counts.customers += customers.length; counts.orders += orders.length;
                counts.customerPrices += customerPrices.length; counts.promotions += promotions.length;

                hasMore = Boolean(bootstrap.hasMore);
                const next: Record<string, string> = { ...cursor };
                for (const [name, p] of Object.entries<any>(bootstrap.pagination || {})) if (p?.cursor) next[name] = p.cursor;
                cursor = next;
                pages += 1;
            } while (hasMore && pages < 200);

            // A complete pull defines the customers this salesman may see: drop the ones that left the scope.
            this.assertRunSession(sessionState, run);
            if (!hasMore && pages < 200) {
                const removed = await this.customerRepo.pruneNotIn(deliveredCustomerIds);
                if (removed) counts.customersRemoved = removed;
            }

            // Data that is read online but must also be available offline: van stock, today's route.
            this.assertRunSession(sessionState, run);
            setSyncStatus({ step: 'Van stock and route' });
            try {
                const { loadVanLines } = require('./stockOps');
                this.assertRunSession(sessionState, run); // the last check before the request; nothing is awaited between it and the call below
                const van = await loadVanLines({ boundAccountId: run.accountId, beforeWrite: () => this.assertRunSession(sessionState, run) });
                counts.vanStockLines = van.lines.length;
            } catch (e) {
                if (this.isAccountChanged(e)) throw e; // an account change stops the pull; it is not a "snapshot not refreshed" warning
                if (credentialAvailabilityReason(e)) throw e; // C2-B: unavailable credentials stop the pull (paused), never a warning
                console.warn('[SYNC_PULL] van stock snapshot not refreshed:', (e as any)?.message || e);
            }
            try {
                const route = await fetchJSON('/api/mobile/route/today');
                this.assertRunSession(sessionState, run);
                await AsyncStorage.setItem('routeToday:v1', JSON.stringify({ at: Date.now(), route }));
                const stops = Array.isArray(route?.data) ? route.data : Array.isArray(route?.stops) ? route.stops : Array.isArray(route) ? route : [];
                counts.routeStops = stops.length;
            } catch (e) {
                if (this.isAccountChanged(e)) throw e; // same: never continue the pull after the account changed
                if (credentialAvailabilityReason(e)) throw e; // C2-B: same for unavailable credentials
                console.warn('[SYNC_PULL] route not refreshed:', (e as any)?.message || e);
            }

            console.log(`[SYNC_PULL_SUCCESS] Pulled products=${counts.products}, customers=${counts.customers}, orders=${counts.orders}, customerPrices=${counts.customerPrices}, promotions=${counts.promotions} (pages=${pages})`);
            setSyncStatus({ counts });
        } catch (error) {
            console.error('[SYNC_PULL_FAILED] Data pull failed:', error);
            throw error;
        }
    }

    /**
     * Push local queue to server sequentially (strict FIFO) to prevent dependency race conditions.
     */
    private async pushToServer() {
        const run = this.requireRun();
        const itemsToProcess = await this.getProcessableQueueItems();
        if (itemsToProcess.length === 0) {
            console.log('[SYNC_PUSH] No pending or retryable queue items ready.');
            return;
        }

        console.log(`[SYNC_PUSH_START] Processing ${itemsToProcess.length} queued item(s) in strict FIFO sequence...`);

        // Process sequentially to guarantee parent-before-child ordering (e.g. Customer -> Order -> Collection)
        for (const item of itemsToProcess) {
            if (run.shouldStop()) break;
            const outcome = await this.processQueueItem(item);
            if (outcome === 'abort') throw new AccountChangedError();
        }
    }

    /**
     * Process an individual queue entry with crash-safe transaction boundaries and backoff logic.
     */
    private async processQueueItem(item: SyncQueue): Promise<'done' | 'abort'> {
        const run = this.requireRun();
        // S1.2: before EVERY submission (the first included) the live session, the run account and the item's stamp must all agree.
        const verdict = evaluateSubmission({ runAccountId: run.accountId, sessionAccountId: apiClient.getSessionAccountId(), owner: await ownerOf(AsyncStorage, this.requestKeyOf(item)) });
        if (!verdict.ok) {
            console.warn(`[SYNC_ABORT] ${verdict.reason}: remaining queue left untouched`);
            return 'abort';
        }
        const attemptAt = Date.now();
        const previousAttemptAt = item.lastAttemptAt;
        const previousStatus = item.status; // C2-B: kept so a pre-dispatch credential failure restores the item exactly
        const previousErrorMessage = item.errorMessage;

        // 1. Mark status = 'syncing'
        try {
            await database.write(async () => {
                await item.update((i) => {
                    i.status = 'syncing';
                    i.lastAttemptAt = attemptAt;
                    i.errorMessage = undefined;
                });
            });
        } catch (dbErr) {
            console.error('[SYNC_ERROR] Failed to transition item status to syncing:', dbErr);
            return 'done';
        }

        // 2. Execute server HTTP operation
        try {
            const payload = this.parsePayload(item.payload);
            const clientRequestId = item.clientRequestId || payload.clientRequestId || createClientRequestId(item.tableName);
            const result = await this.executeSyncAction(item.tableName, item.action, payload, item.recordId, clientRequestId, run.accountId);

            // 3. Atomically mark synced AND apply result to local entity in a single transaction
            await database.write(async () => {
                await item.update((i) => {
                    i.status = 'synced';
                    i.nextRetryAt = undefined;
                    i.errorMessage = undefined;
                });
                await this.applyServerResultInTx(item, result);
            });

            console.log(`[SYNC_ITEM_SUCCESS] action=${item.action} table=${item.tableName} record=${item.recordId}`);
            return 'done';
        } catch (error: any) {
            if (error?.status === 401) {
                // Not the item's fault: put it back untouched (no retry count, no failure) and stop the whole run.
                await database.write(async () => {
                    await item.update((i) => { i.status = 'pending'; i.errorMessage = undefined; });
                });
                throw error;
            }
            if (error?.details?.code === 'ACCOUNT_CHANGED' || error?.code === 'ACCOUNT_CHANGED') {
                // Refused at dispatch because the account changed after the check: nothing was sent. Put the item back exactly as it was.
                await database.write(async () => {
                    await item.update((i) => { i.status = 'pending'; i.lastAttemptAt = previousAttemptAt; i.errorMessage = undefined; });
                });
                return 'abort';
            }
            // C2-B: a credential-availability failure is not the item's fault. Retry count, retry time and the ownership stamp are never
            // touched and the item is never marked failed; the run then pauses. Raised before dispatch (nothing was sent): the item is
            // restored EXACTLY (status, last attempt, error message). An unknown credential state after a server 401: the existing 401
            // treatment (back to pending, nothing counted).
            if (credentialAvailabilityReason(error)) {
                const preDispatch = isPreDispatchAvailabilityFailure(error);
                await database.write(async () => {
                    await item.update((i) => {
                        if (preDispatch) { i.status = previousStatus; i.lastAttemptAt = previousAttemptAt; i.errorMessage = previousErrorMessage; }
                        else { i.status = 'pending'; i.errorMessage = undefined; }
                    });
                });
                throw error;
            }
            const isConflict = this.isBusinessConflict(error);
            const isTransientNetworkError = this.isNetworkOrTransientError(error);

            // M4.4.5B B2 contract: retries are strictly bounded at MAX_RETRIES (5) for all non-auth failures.
            const retryCount = item.retryCount + 1;
            const exhausted = retryCount >= MAX_RETRIES;
            const nextRetryAt = (exhausted || isConflict) ? undefined : Date.now() + this.getRetryDelayMs(retryCount);

            const newStatus = isConflict ? 'conflict' : 'failed';
            // M4.4.5B: retries are bounded (MAX_RETRIES). A request the server still reports as in progress is NOT repaired by retrying:
            // after the last automatic attempt it stays here as a FAILED item (same request id, same payload) and the user can press Retry.
            const formattedError = this.formatSyncError(error) + (exhausted && (error?.code || error?.details?.code) === 'IDEMPOTENCY_IN_PROGRESS' ? ' [automatic retries used up; the collection is kept on this device, use Retry]' : '');

            console.error(
                `[SYNC_ITEM_FAILED] action=${item.action} table=${item.tableName} record=${item.recordId} status=${newStatus} retry=${retryCount}/${MAX_RETRIES}`,
                error
            );

            await database.write(async () => {
                await item.update((i) => {
                    i.status = newStatus;
                    i.retryCount = retryCount;
                    i.nextRetryAt = nextRetryAt;
                    i.errorMessage = formattedError;
                });
            });
            return 'done';
        }
    }

    /**
     * Competitor coverage (2026-12-24): uploads photos listed in payload.pendingPhotos ({ target: 'photoUrl' | 'answers.<id>', uri })
     * and writes the server file path into the target. A failed upload throws, so the queue item is retried as usual.
     */
    private async resolvePendingPhotos(payload: any, accountId: string) {
        const pending = Array.isArray(payload?.pendingPhotos) ? payload.pendingPhotos : [];
        if (!pending.length) {
            if (payload && 'pendingPhotos' in payload) { const { pendingPhotos: _omit, ...rest } = payload; return rest; }
            return payload;
        }
        const out: any = { ...payload, answers: payload.answers ? { ...payload.answers } : payload.answers };
        for (const photo of pending) {
            const form = new FormData();
            form.append('photo', { uri: photo.uri, name: `field-${Date.now()}.jpg`, type: 'image/jpeg' } as any);
            const uploaded: any = await apiClient.request('/merchandising/photos', { method: 'POST', body: form as any, boundAccountId: accountId });
            const url = uploaded?.photoUrl || uploaded?.url;
            if (!url) throw new Error('Photo upload did not return a file path');
            if (photo.target === 'photoUrl') out.photoUrl = url;
            else if (String(photo.target).startsWith('answers.')) out.answers = { ...(out.answers || {}), [String(photo.target).slice(8)]: url };
        }
        delete out.pendingPhotos;
        return out;
    }

    /**
     * Execute HTTP sync operation.
     */
    private async executeSyncAction(tableName: string, action: string, payload: any, recordId: string, clientRequestId: string, accountId: string) {
        if (tableName === 'orders' && action !== 'create') {
            const serverId = payload.id || payload.serverId || recordId;
            if (!serverId) throw new Error('Missing server id for order update');
            return apiClient.request(`/orders/${serverId}`, {
                method: action === 'delete' ? 'DELETE' : 'PUT',
                headers: { 'X-Client-Request-Id': clientRequestId },
                body: action === 'delete' ? undefined : JSON.stringify(payload),
                boundAccountId: accountId,
            });
        }

        const syncEntity = this.mapTableToSyncEntity(tableName);
        if (syncEntity) {
            // photos taken offline (surveys, asset checks) are uploaded just before the item is pushed
            payload = await this.resolvePendingPhotos(payload, accountId);
            const response = await apiClient.request('/sync/push', {
                method: 'POST',
                body: JSON.stringify({
                    operations: [{
                        entity: syncEntity,
                        action,
                        clientRequestId,
                        deviceTimestamp: payload.deviceTimestamp || new Date().toISOString(),
                        payload: { ...payload, clientRequestId }
                    }]
                }),
                retries: 0,
                boundAccountId: accountId,
            });
            const result = response?.results?.[0];
            if (!result || result.status !== 'synced') {
                const message = result?.error || `Sync failed for ${syncEntity}`;
                const error: any = new Error(message);
                error.code = result?.code;
                error.details = result?.details;
                // keep the HTTP status the server reported for this operation so business rejections are not retried blindly
                error.status = result?.statusCode;
                throw error;
            }
            return result.resource;
        }

        const idempotencyHeaders = { 'X-Client-Request-Id': clientRequestId };
        switch (tableName) {
            case 'customers':
                if (action === 'create') {
                    const normalizedPayload = {
                        ...payload,
                        clientRequestId,
                        creditLimit: payload.creditLimit ?? payload.credit_limit
                    };
                    return apiClient.request('/customers', {
                        method: 'POST',
                        headers: idempotencyHeaders,
                        body: JSON.stringify(normalizedPayload),
                        boundAccountId: accountId,
                    });
                } else if (action === 'update') {
                    const serverId = payload.id || payload.serverId || recordId;
                    if (!serverId) throw new Error('Missing server id for customer update');

                    try {
                        const serverCustomer = await apiClient.request(`/customers/${serverId}`, { boundAccountId: accountId });
                        if (serverCustomer && payload.updatedAt && serverCustomer.updatedAt) {
                            const localTime = new Date(payload.updatedAt).getTime();
                            const serverTime = new Date(serverCustomer.updatedAt).getTime();
                            if (serverTime > localTime) {
                                console.warn(`[SYNC_CONFLICT_RESOLVED] Customer ${serverId} is newer on server; skipping update`);
                                return serverCustomer;
                            }
                        }
                    } catch (_error) {
                        // Continue update attempt if prefetch fails.
                    }

                    return apiClient.request(`/customers/${serverId}`, {
                        method: 'PUT',
                        headers: idempotencyHeaders,
                        body: JSON.stringify(payload),
                        boundAccountId: accountId,
                    });
                }
                break;

            default:
                throw new Error(`Unknown sync table: ${tableName}`);
        }
    }

    /**
     * Add an operation to the local sync queue
     */
    async queueSync(tableName: string, recordId: string, action: 'create' | 'update' | 'delete', payload: any, clientRequestId?: string) {
        const requestId = clientRequestId || payload?.clientRequestId || createClientRequestId(tableName);
        // M4.4.5B: record who created this work BEFORE it exists, so it can never be sent under another account (fails closed)
        const accountId = await this.currentAccountId();
        if (!accountId) throw new Error('Sign in again before saving new work: the account is unknown, so it could not be tied to you.');
        await stampOwner(AsyncStorage, requestId, accountId);
        await database.write(async () => {
            await this.syncQueueCollection.create((item) => {
                item.tableName = tableName;
                item.recordId = recordId;
                item.clientRequestId = requestId;
                item.action = action;
                item.payload = JSON.stringify({ ...payload, clientRequestId: requestId });
                item.status = 'pending';
                item.retryCount = 0;
                item.nextRetryAt = undefined;
                item.lastAttemptAt = undefined;
                item.errorMessage = undefined;
            });
        });

        console.log(`[SYNC_QUEUED] action=${action} table=${tableName} record=${recordId} requestId=${requestId}`);
        try { require('./foregroundSync').foregroundSync.poke(); } catch { /* loop not available (tests, web) */ }
    }

    /**
     * M4.4.5B-S1: queue work TOGETHER with its local business record(s). The account is checked first (unknown account: nothing is
     * written), the ownership stamp is written, then the records and the queue row are committed in ONE database batch, so a failure
     * leaves no orphan record. The stamp (AsyncStorage) and the batch (WatermelonDB) are separate stores, not one transaction: see atomicQueue.ts.
     */
    async queueWithRecords(args: {
        tableName: string;
        action: 'create' | 'update' | 'delete';
        payload: any;
        clientRequestId?: string;
        prepare: () => Promise<{ recordId: string; models: any[] }> | { recordId: string; models: any[] };
    }) {
        const queued = await queueRecordAtomically({
            sessionAccountId: () => this.currentAccountId(),
            newRequestId: (tableName) => createClientRequestId(tableName),
            stamp: (requestId, accountId) => stampOwner(AsyncStorage, requestId, accountId),
            findExisting: async (requestId) => {
                const rows = await this.syncQueueCollection.query(Q.where('client_request_id', requestId)).fetch();
                return rows[0] ? { recordId: rows[0].recordId } : null;
            },
            commit: (requestId, accountId, build) => database.write(async () => {
                if ((await this.currentAccountId()) !== accountId) throw new AccountChangedError(); // ACCOUNT_CHANGED: nothing is written
                const { recordId, models } = await build();
                const queueRow = this.syncQueueCollection.prepareCreate((item) => {
                    item.tableName = args.tableName;
                    item.recordId = recordId;
                    item.clientRequestId = requestId;
                    item.action = args.action;
                    item.payload = JSON.stringify({ ...args.payload, clientRequestId: requestId });
                    item.status = 'pending';
                    item.retryCount = 0;
                    item.nextRetryAt = undefined;
                    item.lastAttemptAt = undefined;
                    item.errorMessage = undefined;
                });
                await database.batch(...models, queueRow);
                return recordId;
            }),
        }, { tableName: args.tableName, action: args.action, payload: args.payload, clientRequestId: args.clientRequestId, build: async () => args.prepare() });
        try { require('./foregroundSync').foregroundSync.poke(); } catch { /* loop not available (tests, web) */ }
        return queued;
    }

    /** Refuses (QUEUE_OWNED_BY_OTHER_ACCOUNT) when the queued request belongs to another account; used before a local change that must be mirrored in the queue. */
    async assertOwnQueuedRequest(clientRequestId: string) {
        const rows = await this.syncQueueCollection.query(Q.where('client_request_id', clientRequestId)).fetch();
        for (const row of rows) await this.assertOwnItem(row);
    }

    /**
     * Amend an existing queued payload (e.g. adding check-out data to a pending visit)
     */
    async amendQueuedPayload(clientRequestId: string, patch: Record<string, any>) {
        const items = await this.syncQueueCollection
            .query(Q.where('client_request_id', clientRequestId))
            .fetch();
        const item = items.find((entry) => entry.status === 'pending' || entry.status === 'failed');
        if (!item) throw new Error('Queued item not found or already syncing');
        await this.assertOwnItem(item);

        await database.write(async () => {
            await item.update((entry) => {
                const payload = this.parsePayload(entry.payload);
                entry.payload = JSON.stringify({ ...payload, ...patch });
                entry.status = 'pending';
                entry.errorMessage = undefined;
                entry.nextRetryAt = undefined;
            });
        });
        console.log(`[SYNC_AMENDED] Amended queue item requestId=${clientRequestId}`);
    }

    async getLastSyncTime(): Promise<number | null> {
        const timestamp = await AsyncStorage.getItem(LAST_SYNC_KEY);
        return timestamp ? parseInt(timestamp, 10) : null;
    }

    /** The signed-in account's work that exists only on this device (not yet 'synced'), grouped for the logout warning. Other accounts appear only as generic counts. */
    async getUnsyncedSummary(): Promise<{ total: number; byType: Record<string, number>; conflicts: number; heldOtherAccount: number; heldUnknownOwner: number }> {
        const { ownership, all } = await this.classifyOwnership();
        const notDone = all.filter((item) => item.status !== 'synced');
        const items = notDone.filter((item) => ownership.mine.has(this.requestKeyOf(item)));
        const labels: Record<string, string> = { orders: 'orders', collections: 'collections', sales_returns: 'returns', returns: 'returns', customer_visits: 'visits', visits: 'visits', customers: 'customers', expenses: 'expenses' };
        const byType: Record<string, number> = {};
        for (const i of items) { const k = labels[i.tableName] || i.tableName; byType[k] = (byType[k] || 0) + 1; }
        return {
            total: items.length,
            byType,
            conflicts: items.filter((i) => i.status === 'conflict').length,
            heldOtherAccount: notDone.filter((item) => ownership.others.has(this.requestKeyOf(item))).length,
            heldUnknownOwner: notDone.filter((item) => ownership.unknown.has(this.requestKeyOf(item))).length,
        };
    }

    async getStatus(): Promise<SyncStatus> {
        const now = Date.now();
        const { ownership, all } = await this.classifyOwnership();
        const own = all.filter((item) => ownership.mine.has(this.requestKeyOf(item)));
        const failedItems = own.filter((item) => item.status === 'failed');
        const notDone = all.filter((item) => item.status !== 'synced');

        const retrying = failedItems.filter((item) =>
            item.retryCount < MAX_RETRIES && (!item.nextRetryAt || item.nextRetryAt <= now)
        ).length;

        return {
            state: this.state,
            pending: own.filter((item) => item.status === 'pending').length,
            retrying,
            failed: failedItems.length,
            conflicts: own.filter((item) => item.status === 'conflict').length,
            synced: own.filter((item) => item.status === 'synced').length,
            lastSyncAt: await this.getLastSyncTime(),
            heldOtherAccount: notDone.filter((item) => ownership.others.has(this.requestKeyOf(item))).length,
            heldUnknownOwner: notDone.filter((item) => ownership.unknown.has(this.requestKeyOf(item))).length,
        };
    }

    /**
     * Fetch all queue items with enriched human-readable metadata for UI screens.
     */
    /** Van units already promised by queued, not yet synced van-sale orders (used to stop overselling offline). */
    async getPendingVanSaleQuantities(): Promise<Record<string, number>> {
        const items = await this.syncQueueCollection.query().fetch();
        const sold: Record<string, number> = {};
        for (const item of items) {
            if (item.tableName !== 'orders' || item.action !== 'create') continue;
            if (item.status === 'synced' || item.status === 'conflict') continue;
            const payload = this.parsePayload(item.payload) || {};
            const type = payload.order_type || payload.orderType || 'VAN_SALE';
            if (type !== 'VAN_SALE' || (payload.status || 'PENDING') !== 'CONFIRMED') continue;
            for (const line of payload.order_items || payload.orderItems || []) {
                const pid = line.product_id || line.productId;
                if (pid) sold[pid] = (sold[pid] || 0) + Number(line.quantity || 0);
            }
        }
        return sold;
    }

    async getQueueItems(): Promise<SyncQueueSnapshotItem[]> {
        const { ownership, all } = await this.classifyOwnership();
        const items = all.filter((item) => ownership.mine.has(this.requestKeyOf(item))); // another account's queue is not shown here

        const enriched: SyncQueueSnapshotItem[] = items.map((item) => {
            const payload = this.parsePayload(item.payload);
            const entityName = this.formatEntityName(item.tableName, item.action, payload, item.recordId);
            const conflictDetails = (item.status === 'conflict' || item.status === 'failed')
                ? this.getConflictDetails(item.errorMessage, item.tableName, payload)
                : undefined;

            return {
                id: item.id,
                tableName: item.tableName,
                recordId: item.recordId,
                clientRequestId: item.clientRequestId,
                action: item.action,
                status: item.status,
                retryCount: item.retryCount,
                nextRetryAt: item.nextRetryAt,
                lastAttemptAt: item.lastAttemptAt,
                errorMessage: item.errorMessage,
                createdAt: item.createdAt,
                entityName,
                displayState: queueDisplayState(item.status, 'mine'),
                conflictDetails,
            };
        });

        return enriched.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    }

    async retryQueueItem(id: string) {
        const item = await this.syncQueueCollection.find(id);
        await this.assertOwnItem(item);
        await database.write(async () => {
            await item.update((entry) => {
                entry.status = 'pending';
                entry.retryCount = 0;
                entry.nextRetryAt = undefined;
                entry.errorMessage = undefined;
            });
        });
        console.log(`[SYNC_MANUAL_RETRY] Reset queue item ${id} to pending.`);
    }

    async discardQueueItem(id: string) {
        const item = await this.syncQueueCollection.find(id);
        await this.assertOwnItem(item);
        await database.write(async () => {
            await item.destroyPermanently();
        });
        console.log(`[SYNC_MANUAL_DISCARD] Destroyed queue item ${id}.`);
    }

    async updateQueuedPayload(id: string, patch: Record<string, any>) {
        const item = await this.syncQueueCollection.find(id);
        await this.assertOwnItem(item);
        await database.write(async () => {
            await item.update((entry) => {
                const payload = this.parsePayload(entry.payload);
                entry.payload = JSON.stringify({ ...payload, ...patch });
                entry.status = 'pending';
                entry.retryCount = 0;
                entry.nextRetryAt = undefined;
                entry.errorMessage = undefined;
            });
        });
    }

    async clearSyncedItems() {
        const syncedItems = await this.syncQueueCollection
            .query(Q.where('status', 'synced'))
            .fetch();

        if (syncedItems.length === 0) return;

        await database.write(async () => {
            await database.batch(
                ...syncedItems.map((item) => item.prepareDestroyPermanently())
            );
        });

        console.log(`[SYNC_CLEARED] Cleared ${syncedItems.length} synced queue item(s).`);
    }

    /** The signed-in account (the API client's in-memory session identity); null when unknown, which fails closed. */
    private async currentAccountId(): Promise<string | null> {
        return apiClient.ensureSessionAccount();
    }

    private requestKeyOf(item: SyncQueue): string {
        return item.clientRequestId || item.id;
    }

    /** Which queue items belong to the signed-in account (M4.4.5B: account A's queued work is never sent under account B). */
    private async classifyOwnership(): Promise<{ ownership: Awaited<ReturnType<typeof resolveOwnership>>; all: SyncQueue[] }> {
        const all = await this.syncQueueCollection.query().fetch();
        const ownership = await resolveOwnership(AsyncStorage, await this.currentAccountId(), all.map((item) => this.requestKeyOf(item)));
        return { ownership, all };
    }

    private async assertOwnItem(item: SyncQueue) {
        const { ownership } = await this.classifyOwnership();
        if (!ownership.mine.has(this.requestKeyOf(item))) {
            const error: any = new Error('This queued item belongs to another account. Sign in with that account to retry, change or discard it.');
            error.code = 'QUEUE_OWNED_BY_OTHER_ACCOUNT';
            throw error;
        }
    }

    /**
     * Query processable items strictly sorted by createdAt ascending (FIFO).
     */
    private async getProcessableQueueItems(): Promise<SyncQueue[]> {
        const now = Date.now();
        const [pending, failed] = await Promise.all([
            this.syncQueueCollection.query(Q.where('status', 'pending')).fetch(),
            this.syncQueueCollection.query(Q.where('status', 'failed')).fetch(),
        ]);

        const retryableFailed = failed.filter((item) =>
            item.retryCount < MAX_RETRIES && (!item.nextRetryAt || item.nextRetryAt <= now)
        );

        // M4.4.5B: only the signed-in account's own items are sent; the others stay untouched on the device.
        // S1.1: the account is the one the run started with, not a fresh lookup.
        const run = this.requireRun();
        const candidates = [...pending, ...retryableFailed];
        const ownership = await resolveOwnership(AsyncStorage, run.accountId, candidates.map((item) => this.requestKeyOf(item)));
        const allProcessable = candidates.filter((item) => ownership.mine.has(this.requestKeyOf(item)));
        this.heldOtherAccount = candidates.filter((item) => ownership.others.has(this.requestKeyOf(item))).length;
        this.heldUnknownOwner = candidates.filter((item) => ownership.unknown.has(this.requestKeyOf(item))).length;
        // Enforce strict FIFO ordering by creation timestamp
        return allProcessable.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    }

    private parsePayload(rawPayload: string): any {
        try {
            return JSON.parse(rawPayload);
        } catch (_error) {
            return {};
        }
    }

    private getRetryDelayMs(retryCount: number): number {
        const delay = BASE_RETRY_DELAY_MS * Math.pow(2, Math.max(0, retryCount - 1));
        return Math.min(delay, MAX_RETRY_DELAY_MS);
    }

    private isNetworkOrTransientError(error: any): boolean {
        const msg = (error?.message || '').toLowerCase();
        return (
            msg.includes('network request failed') ||
            msg.includes('failed to fetch') ||
            msg.includes('timeout') ||
            msg.includes('connection refused') ||
            error?.status === 502 ||
            error?.status === 503 ||
            error?.status === 504 ||
            // M4.4.5B: the server is still processing (or did not finish) an earlier attempt of the SAME request: try again later
            (error?.code || error?.details?.code) === 'IDEMPOTENCY_IN_PROGRESS'
        );
    }

    private isBusinessConflict(error: any): boolean {
        // M4.4.5B: the ONLY 409 that is not a business rejection. Exact code only; every other 409 stays terminal.
        if ((error?.code || error?.details?.code) === 'IDEMPOTENCY_IN_PROGRESS') return false;
        const conflictCodes = new Set([
            'STOCK_CONFLICT',
            'PRICE_CHANGED',
            'CUSTOMER_NOT_FOUND',
            'CUSTOMER_BLOCKED',
            'CREDIT_LIMIT_EXCEEDED',
            'DUPLICATE_PAYMENT',
            'INVOICE_ALREADY_SETTLED',
            'RETURN_APPROVAL_REQUIRED',
            'OVER_RETURN',
            'INVOICE_NOT_FOUND',
            'INVOICE_CUSTOMER_MISMATCH',
            'INSUFFICIENT_STOCK',
            'DUPLICATE_MOVEMENT',
            'COUNT_INCOMPLETE',
            'WAREHOUSE_REQUIRED',
        ]);
        const status = error?.status || error?.details?.status;
        // 400 / 404 / 409 / 422 from the server are business-rule rejections: retrying the same payload cannot succeed.
        return [400, 404, 409, 422].includes(status) || conflictCodes.has(error?.code) || conflictCodes.has(error?.details?.code);
    }

    private formatSyncError(error: any): string {
        const code = error?.code || error?.details?.code;
        const message = error?.message || error?.details?.error || 'Unknown error';
        return code ? `${code}: ${message}` : message;
    }

    private mapTableToSyncEntity(tableName: string) {
        const map: Record<string, string> = {
            orders: 'orders',
            collections: 'collections',
            returns: 'returns',
            sales_returns: 'returns',
            visits: 'visits',
            customer_visits: 'visits',
            expenses: 'expenses',
            day_start_end: 'dayStartEnd',
            shifts: 'dayStartEnd',
            settlements: 'settlements',
            van_unloads: 'vanUnloads',
            van_stock_counts: 'stockCounts',
            transfer_receipts: 'transferReceipts',
            survey_responses: 'surveyResponses',
            asset_verifications: 'assetVerifications',
            asset_service_requests: 'assetServiceRequests',
            field_alerts: 'fieldAlerts',
            messages: 'messages',
            shelf_audits: 'shelfAudits',
            customer_contacts: 'customerContacts',
            delivery_signatures: 'deliverySignatures',
            visit_skips: 'visitSkips',
        };
        return map[tableName];
    }

    private formatEntityName(tableName: string, action: string, payload: any, recordId: string): string {
        const prefix = action.toUpperCase();
        switch (tableName) {
            case 'orders': {
                const num = payload.orderNumber || payload.order_number || recordId.slice(0, 8);
                const amt = payload.totalAmount || payload.total_amount ? ` (AED ${payload.totalAmount || payload.total_amount})` : '';
                return `Order #${num}${amt}`;
            }
            case 'collections': {
                const method = payload.method || 'PAYMENT';
                const amt = payload.amount ? ` AED ${payload.amount}` : '';
                return `Collection [${method}]${amt}`;
            }
            case 'sales_returns':
            case 'returns': {
                const reason = payload.reason ? `: ${payload.reason}` : '';
                const amt = payload.totalAmount || payload.total_amount ? ` (AED ${payload.totalAmount || payload.total_amount})` : '';
                return `Sales Return${reason}${amt}`;
            }
            case 'customer_visits':
            case 'visits':
                return `Customer Visit Check-In`;
            case 'settlements':
                return `End of Day Settlement (${payload.businessDate || 'Today'})`;
            case 'van_unloads':
                return `Van unload (${(payload.items || []).length} line(s))`;
            case 'van_stock_counts':
                return `Van stock count (${(payload.items || []).length} line(s))`;
            case 'customers':
                return `Customer: ${payload.name || payload.customerName || recordId}`;
            case 'survey_responses':
                return `Survey: ${payload.surveyTitle || payload.surveyId || recordId.slice(0, 8)}`;
            case 'asset_verifications':
                return `Asset check ${payload.assetCode || ''}`.trim();
            case 'asset_service_requests':
                return `Asset service request ${payload.assetCode || ''}`.trim();
            case 'field_alerts':
                return `Location alert (${payload.type || ''})`;
            case 'messages':
                return 'Message to supervisor';
            case 'shelf_audits':
                return `Shelf audit (${(payload.products || []).length} items)`;
            case 'customer_contacts':
                return `Customer contact ${payload.name || ''}`.trim();
            case 'delivery_signatures':
                return `Delivery signature (${payload.signerName || ''})`;
            case 'visit_skips':
                return `Skipped visit (${payload.reasonCode || ''})`;
            default:
                return `${prefix} ${tableName}`;
        }
    }

    private getConflictDetails(errorMessage: string | undefined, tableName: string, payload: any): { reason: string; suggestedAction: string } {
        const msg = errorMessage || '';

        if (msg.includes('CREDIT_LIMIT_EXCEEDED')) {
            return {
                reason: 'Customer credit limit exceeded.',
                suggestedAction: 'Collect outstanding payments from customer or request a credit limit increase in Backoffice.',
            };
        }
        if (msg.includes('CUSTOMER_BLOCKED')) {
            return {
                reason: 'Customer account is blocked on backoffice.',
                suggestedAction: 'Contact Backoffice Admin to unblock customer account before resubmitting.',
            };
        }
        if (msg.includes('STOCK_CONFLICT')) {
            return {
                reason: 'Insufficient van stock on server for one or more order items.',
                suggestedAction: 'Review order quantities or request stock transfer from warehouse.',
            };
        }
        if (msg.includes('IDEMPOTENCY_IN_PROGRESS')) {
            return {
                reason: 'The server is still processing, or did not finish, an earlier attempt of this same collection.',
                suggestedAction: 'Your collection is safe on this device and keeps the same request id, so retrying cannot create a second receipt. Wait a few minutes and tap Retry. If it keeps failing, ask the back office whether a receipt was already recorded before discarding. Retrying does not repair a request the server left unfinished.',
            };
        }
        if (msg.includes('IDEMPOTENCY_KEY_REUSED')) {
            return {
                reason: 'This request id was already used for a different collection.',
                suggestedAction: 'Do not retry. Check the customer statement for the receipt, then discard this item and enter the collection again if it is still needed.',
            };
        }
        if (msg.includes('INVOICE_ALREADY_SETTLED')) {
            return {
                reason: 'The invoice is already fully paid (settled), possibly by the office or by another receipt.',
                suggestedAction: 'Open the customer statement to confirm. Discard this item if the payment is already recorded.',
            };
        }
        if (msg.includes('DUPLICATE_PAYMENT')) {
            return {
                reason: 'The server refused this payment. The invoice may already be settled, the payment reference may already be recorded on this invoice, or the amount may be more than the invoice outstanding balance.',
                suggestedAction: 'Open the customer statement to check the outstanding balance and the receipts on this invoice. Discard this item if the payment is already recorded; otherwise record a new collection with the correct amount or reference.',
            };
        }
        if (msg.includes('UNALLOCATED_REMAINDER')) {
            return {
                reason: 'The receipt is for more than the amount allocated to invoices.',
                suggestedAction: 'Discard this item and record the collection again with an amount that matches the invoice allocation.',
            };
        }
        if (msg.includes('ALLOCATION_EXCEEDS_RECEIPT')) {
            return {
                reason: 'The amounts allocated to invoices exceed the receipt amount.',
                suggestedAction: 'Discard this item and record the collection again with matching amounts.',
            };
        }
        if (msg.includes('DUPLICATE_ALLOCATION')) {
            return {
                reason: 'The same invoice appears more than once in this receipt.',
                suggestedAction: 'Discard this item and record the collection again with one amount per invoice.',
            };
        }
        if (msg.includes('INVALID_ALLOCATION')) {
            return {
                reason: 'An invoice allocation in this receipt is not valid (it must be greater than zero).',
                suggestedAction: 'Discard this item and record the collection again.',
            };
        }
        if (msg.includes('INVALID_COLLECTION')) {
            return {
                reason: 'The collection is missing required details or the amount is not valid.',
                suggestedAction: 'Discard this item and record the collection again with a customer, a method and an amount greater than zero.',
            };
        }
        if (msg.includes('INVALID_METHOD')) {
            return {
                reason: 'The server does not accept this payment method.',
                suggestedAction: 'Discard this item and record the collection again with Cash, Cheque, Bank transfer or Card.',
            };
        }
        if (msg.includes('PDC_REQUIRED')) {
            return {
                reason: 'A post-dated cheque cannot be recorded as an ordinary collection.',
                suggestedAction: 'Do not retry. Give the cheque to the back office to register as a PDC (post-dated cheque), then discard this item.',
            };
        }
        if (msg.includes('INVOICE_NOT_FOUND')) {
            return {
                reason: 'The invoice was not found for this customer under your account (it may belong to another salesman or have been removed).',
                suggestedAction: 'Check the customer statement or ask the back office. Discard this item if the invoice is not yours to collect.',
            };
        }
        if (msg.includes('CUSTOMER_NOT_FOUND')) {
            return {
                reason: 'The customer was not found in your territory.',
                suggestedAction: 'Check the customer with the back office, then discard this item.',
            };
        }

        return {
            reason: errorMessage || 'Server rejected the operation due to business validation rules.',
            suggestedAction: 'Review record details, modify payload if needed, or contact system admin.',
        };
    }

    private async applyServerResultInTx(item: SyncQueue, result: any) {
        if (!result) return;

        if (item.tableName === 'orders') {
            const order = await this.orderRepo.getById(item.recordId).catch(() => null);
            if (!order) return;
            await order.update((record) => {
                record.serverId = result.id || record.serverId;
                record.orderNumber = result.orderNumber || result.order_number || record.orderNumber;
                record.status = result.status || record.status;
                record.paymentStatus = result.paymentStatus || result.payment_status || record.paymentStatus;
                record.syncedAt = Date.now();
            });
            return;
        }

        if (item.tableName === 'collections') {
            const collection = await database.get<any>('collections').find(item.recordId).catch(() => null);
            if (!collection) return;
            await collection.update((record: any) => {
                record.serverId = result.id || record.serverId;
                record.receiptNo = result.receiptNo || result.receipt_no || record.receiptNo;
                record.status = result.status || 'SYNCED';
                record.syncedAt = Date.now();
            });
            return;
        }

        if (item.tableName === 'sales_returns' || item.tableName === 'returns') {
            const salesReturn = await database.get<any>('sales_returns').find(item.recordId).catch(() => null);
            if (!salesReturn) return;
            await salesReturn.update((record: any) => {
                record.serverId = result.id || record.serverId;
                record.status = result.status || 'SYNCED';
                record.syncedAt = Date.now();
            });
            return;
        }

        if (item.tableName === 'customer_visits' || item.tableName === 'visits') {
            const visit = await database.get<any>('customer_visits').find(item.recordId).catch(() => null);
            if (!visit) return;
            await visit.update((record: any) => {
                record.serverId = result.id || record.serverId;
                record.status = result.status || 'SYNCED';
                record.syncedAt = Date.now();
            });
            return;
        }

        if (item.tableName === 'settlements') {
            const settlement = await database.get<any>('settlements').find(item.recordId).catch(() => null);
            if (!settlement) return;
            await settlement.update((record: any) => {
                record.serverId = result.id || record.serverId;
                record.status = result.status || 'SUBMITTED';
                record.syncedAt = Date.now();
            });
        }
    }
}

// Export singleton instance
export const syncEngine = new SyncEngine();
