// Browser specs for warehouse transfer partial receipt and shortage resolution (M4.4.4): real Chromium, real clicks and key presses,
// isolated stack (scratch database, API :3101, Next :3100). Every scenario verifies the effect in the scratch database:
// transfer status, received quantities, stock buckets, ledger movements and audit records.
const { test, expect } = require('@playwright/test');
const { state, openAs, apiAs, db, count, shot } = require('./helpers');

const T = (key) => state().transfers[key];
const line = (t, kind, batch) => t.items.find((i) => i.kind === kind && (!batch || i.batchNumber === batch));
const path = (t) => `/dashboard/warehouse/transfers/${t.id}`;
const confirmBtn = (page, name) => page.getByTestId('confirm-dialog').getByRole('button', { name });

// ---- database facts ----
const statusOf = (t) => db(`select status from stock_transfers where id = '${t.id}'`);
const receivedOf = (i) => Number(db(`select received_qty from stock_transfer_items where id = '${i.id}'`));
const stock = (warehouseId, productId) => Number(db(`select coalesce(sum(quantity), 0) from warehouse_stocks where warehouse_id = '${warehouseId}' and product_id = '${productId}' and stock_status = 'SALEABLE'`));
const ledger = (t, type, productId) => db(`select coalesce(string_agg(quantity::text, ',' order by created_at, id), '') from stock_ledger where reference_type = 'STOCK_TRANSFER' and reference_id = '${t.id}' and movement_type = '${type}'${productId ? ` and product_id = '${productId}'` : ''}`);
const audit = (t) => db(`select coalesce(string_agg(action, ',' order by id), '') from audit_log where entity = 'StockTransfer' and entity_id = '${t.id}'`);
const posts = (page, t, action) => { const seen = []; page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes(`/warehouse-transfers/${t.id}/${action}`)) seen.push(r.url()); }); return seen; };

test('B1 Partial receipt: 4 of 10 and 6 of 6 are recorded, the shortage is shown and only the received units reach the target', async ({ browser }) => {
  const t = T('partial'); const water = line(t, 'water'); const juice = line(t, 'juice'); const { context, page } = await openAs(browser, 'accountant');
  await page.goto(path(t));
  await expect(page.getByTestId('transfer-status')).toHaveAttribute('data-status', 'IN_TRANSIT');
  await expect(page.getByTestId(`line-outstanding-${water.id}`)).toHaveText('10');
  await page.getByTestId(`receive-input-${water.id}`).fill('4');
  await page.getByTestId(`receive-input-${juice.id}`).fill('6');
  await page.getByTestId('receive-submit').click();
  await confirmBtn(page, 'Record receipt').click();
  await expect(page.getByTestId('transfer-status')).toHaveAttribute('data-status', 'PARTIALLY_RECEIVED');
  await expect(page.getByTestId(`shortage-${water.id}`)).toContainText('6 outstanding');
  await expect(page.getByTestId(`line-outstanding-${water.id}`)).toHaveText('6');
  await expect(page.getByTestId(`line-outstanding-${juice.id}`)).toHaveText('0');
  await shot(page, 'B1-partial-receipt');
  expect([statusOf(t), receivedOf(water), receivedOf(juice)]).toEqual(['PARTIALLY_RECEIVED', 4, 6]);
  expect([stock(t.dst.id, water.productId), stock(t.dst.id, juice.productId)]).toEqual([4, 6]);
  expect([stock(t.src.id, water.productId), stock(t.src.id, juice.productId)]).toEqual([90, 94]); // dispatch already took 10 and 6
  expect([ledger(t, 'WH_TRANSFER_RECEIPT', water.productId), ledger(t, 'WH_TRANSFER_RECEIPT', juice.productId)]).toEqual(['4', '6']);
  expect(audit(t)).toBe('WH_TRANSFER_CREATED,WH_TRANSFER_APPROVED,WH_TRANSFER_DISPATCHED,WH_TRANSFER_PARTIALLY_RECEIVED');
  await expect(page.getByTestId('history-row').filter({ hasText: 'Received at target' })).toHaveCount(2);
  await context.close();
});

test('B2 Cumulative receipt: totals 4, 7, then 10 post only the differences (4, 3, 3) and the last receipt completes the transfer', async ({ browser }) => {
  const t = T('cumul'); const water = line(t, 'water'); const juice = line(t, 'juice'); const { context, page } = await openAs(browser, 'accountant');
  await page.goto(path(t));
  const receive = async (waterTotal, juiceTotal) => {
    await page.getByTestId(`receive-input-${water.id}`).fill(String(waterTotal));
    if (juiceTotal !== undefined) await page.getByTestId(`receive-input-${juice.id}`).fill(String(juiceTotal));
    await page.getByTestId('receive-submit').click();
    await confirmBtn(page, 'Record receipt').click();
  };
  await receive(4);
  await expect(page.getByTestId(`line-received-${water.id}`)).toHaveText('4');
  await expect(page.getByTestId(`receive-input-${water.id}`)).toHaveValue('4'); // inputs restart from what the server says is received
  await receive(7);
  await expect(page.getByTestId(`line-received-${water.id}`)).toHaveText('7');
  expect(stock(t.dst.id, water.productId)).toBe(7);
  await receive(10, 6);
  await expect(page.getByTestId('transfer-status')).toHaveAttribute('data-status', 'RECEIVED');
  await expect(page.getByTestId('receive-panel')).toHaveCount(0);
  await expect(page.getByTestId('resolve-panel')).toHaveCount(0);
  expect(ledger(t, 'WH_TRANSFER_RECEIPT', water.productId)).toBe('4,3,3');
  expect([stock(t.dst.id, water.productId), stock(t.dst.id, juice.productId), statusOf(t)]).toEqual([10, 6, 'RECEIVED']);
  expect(audit(t).endsWith('WH_TRANSFER_PARTIALLY_RECEIVED,WH_TRANSFER_PARTIALLY_RECEIVED,WH_TRANSFER_RECEIVED')).toBe(true);
  await shot(page, 'B2-cumulative-complete');
  await context.close();
});

test('B3 Over-receipt and bad input are blocked before any request; a stale screen gets the server message and refetches', async ({ browser }) => {
  const t = T('over'); const water = line(t, 'water'); const { context, page } = await openAs(browser, 'accountant');
  const sent = posts(page, t, 'receive');
  await page.goto(path(t));
  const input = page.getByTestId(`receive-input-${water.id}`);
  for (const [value, message] of [['11', /Cannot exceed the 10 dispatched/], ['2.5', /Whole units only/], ['', /Enter a quantity/]]) {
    await input.fill(value);
    await expect(page.getByTestId(`receive-error-${water.id}`)).toHaveText(message);
    await expect(page.getByTestId('receive-submit')).toBeDisabled();
  }
  expect(sent).toHaveLength(0); // nothing reached the server
  expect([receivedOf(water), stock(t.dst.id, water.productId), ledger(t, 'WH_TRANSFER_RECEIPT')]).toEqual([0, 0, '']);
  await shot(page, 'B3-over-receipt-blocked');
  // stale screen: somebody else receives 5 first, then this (still showing 0 received) submits a total of 3
  expect((await apiAs('accountant', 'POST', `/api/inventory/warehouse-transfers/${t.id}/receive`, { items: [{ itemId: water.id, receivedQty: 5 }] })).status).toBe(201);
  await input.fill('3');
  await page.getByTestId('receive-submit').click();
  await confirmBtn(page, 'Record receipt').click();
  await expect(page.getByText(/receivedQty cannot decrease/)).toBeVisible();
  await expect(page.getByText(/INVALID_QUANTITY/)).toBeVisible();
  await expect(page.getByTestId(`line-received-${water.id}`)).toHaveText('5'); // refetched
  await expect(input).toHaveValue('5');
  expect([receivedOf(water), stock(t.dst.id, water.productId), ledger(t, 'WH_TRANSFER_RECEIPT', water.productId)]).toEqual([5, 5, '5']);
  await shot(page, 'B3-stale-screen-error');
  await context.close();
});

test('B4 Receive all remaining: one request, everything received, stock equals what was dispatched', async ({ browser }) => {
  const t = T('all'); const water = line(t, 'water'); const juice = line(t, 'juice'); const { context, page } = await openAs(browser, 'accountant');
  const sent = posts(page, t, 'receive');
  await page.goto(path(t));
  await page.getByTestId('receive-all').click();
  await confirmBtn(page, 'Receive all remaining').click();
  await expect(page.getByTestId('transfer-status')).toHaveAttribute('data-status', 'RECEIVED');
  expect(sent).toHaveLength(1);
  expect([receivedOf(water), receivedOf(juice), stock(t.dst.id, water.productId), stock(t.dst.id, juice.productId), statusOf(t)]).toEqual([10, 6, 10, 6, 'RECEIVED']);
  expect([ledger(t, 'WH_TRANSFER_RECEIPT', water.productId), ledger(t, 'WH_TRANSFER_RECEIPT', juice.productId)]).toEqual(['10', '6']);
  await shot(page, 'B4-receive-all');
  await context.close();
});

test('B5 Shortage resolution RETURN_TO_SOURCE: a reason is required; the missing units go back to the source and the transfer is closed', async ({ browser }) => {
  const t = T('ret'); const water = line(t, 'water'); const { context, page } = await openAs(browser, 'accountant');
  const sent = posts(page, t, 'resolve');
  await page.goto(path(t));
  await expect(page.getByTestId('transfer-status')).toHaveAttribute('data-status', 'PARTIALLY_RECEIVED');
  await expect(page.getByTestId(`shortage-${water.id}`)).toContainText('6 outstanding');
  await page.getByTestId('resolve-return').click();
  const dialog = page.getByTestId('confirm-dialog');
  await expect(dialog).toContainText('6 x E2E Water 1.5L');
  await expect(dialog).toContainText('E2E Src ret');
  await confirmBtn(page, 'Return to source').click();
  await expect(dialog).toContainText('Reason is required'); // refused in the UI, nothing sent
  await dialog.getByRole('textbox').fill('abc');
  await confirmBtn(page, 'Return to source').click();
  await expect(dialog).toContainText('at least 5');
  expect(sent).toHaveLength(0);
  await dialog.getByRole('textbox').fill('Pallet located at the depot');
  await confirmBtn(page, 'Return to source').click();
  await expect(page.getByTestId('transfer-status')).toHaveAttribute('data-status', 'CLOSED_WITH_VARIANCE');
  await expect(page.getByTestId('resolution-text')).toHaveText('RETURN_TO_SOURCE: Pallet located at the depot');
  await expect(page.getByTestId('resolve-panel')).toHaveCount(0);
  await expect(page.getByTestId('receive-panel')).toHaveCount(0);
  expect(sent).toHaveLength(1);
  expect([statusOf(t), stock(t.src.id, water.productId), stock(t.dst.id, water.productId)]).toEqual(['CLOSED_WITH_VARIANCE', 96, 4]);
  expect(stock(t.src.id, water.productId) + stock(t.dst.id, water.productId)).toBe(100); // conservation: nothing created or lost
  expect(ledger(t, 'WH_TRANSFER_SHORTAGE_RETURN')).toBe('6'); expect(ledger(t, 'WH_TRANSFER_WRITE_OFF')).toBe('');
  expect(audit(t).endsWith('WH_TRANSFER_RESOLVED')).toBe(true);
  expect(db(`select resolution from stock_transfers where id = '${t.id}'`)).toBe('RETURN_TO_SOURCE: Pallet located at the depot');
  expect((await apiAs('accountant', 'POST', `/api/inventory/warehouse-transfers/${t.id}/resolve`, { action: 'WRITE_OFF', reason: 'a replay must be refused' })).status).toBe(409);
  expect([stock(t.src.id, water.productId), ledger(t, 'WH_TRANSFER_WRITE_OFF')]).toEqual([96, '']);
  await shot(page, 'B5-return-to-source');
  await context.close();
});

test('B6 Shortage resolution WRITE_OFF: stock-ledger only, nothing returns to any warehouse, and the UI says so', async ({ browser }) => {
  const t = T('wo'); const water = line(t, 'water'); const { context, page } = await openAs(browser, 'admin');
  await page.goto(path(t));
  await expect(page.getByTestId('resolve-panel')).toContainText('no financial or general-ledger entry is posted');
  await page.getByTestId('resolve-writeoff').click();
  const dialog = page.getByTestId('confirm-dialog');
  await expect(dialog).toContainText('stock ledger only');
  await expect(dialog).toContainText('no financial or general-ledger entry is posted');
  await expect(dialog).toContainText('3 x E2E Water 1.5L');
  await dialog.getByRole('textbox').fill('Damaged beyond use in transit');
  await confirmBtn(page, 'Write off').click();
  await expect(page.getByTestId('transfer-status')).toHaveAttribute('data-status', 'CLOSED_WITH_VARIANCE');
  await expect(page.getByTestId('resolution-text')).toHaveText('WRITE_OFF: Damaged beyond use in transit');
  expect([stock(t.src.id, water.productId), stock(t.dst.id, water.productId)]).toEqual([90, 7]); // nothing went back to the source
  expect(stock(t.src.id, water.productId) + stock(t.dst.id, water.productId)).toBe(97); // 100 minus the 3 written off
  expect([ledger(t, 'WH_TRANSFER_WRITE_OFF'), ledger(t, 'WH_TRANSFER_SHORTAGE_RETURN')]).toEqual(['3', '']);
  expect(count(`select count(*) from stock_ledger where reference_id = '${t.id}' and movement_type not like 'WH_TRANSFER_%'`)).toBe(0); // no other posting of any kind
  expect(audit(t).endsWith('WH_TRANSFER_RESOLVED')).toBe(true);
  await shot(page, 'B6-write-off');
  await context.close();
});

test('B7 Roles: warehouse staff can receive but not resolve; supervisor and auditor can do neither; the server refuses the same calls', async ({ browser }) => {
  const t = T('roles'); const water = line(t, 'water');
  const wh = await openAs(browser, 'warehouse');
  await wh.page.goto(path(t));
  await expect(wh.page.getByTestId('receive-panel')).toBeVisible();
  await expect(wh.page.getByTestId('resolve-panel')).toHaveCount(0);
  await expect(wh.page.getByTestId('no-resolve-note')).toBeVisible();
  await shot(wh.page, 'B7-warehouse-role');
  await wh.context.close();
  for (const role of ['supervisor', 'auditor']) {
    const u = await openAs(browser, role);
    await u.page.goto(path(t));
    await expect(u.page.getByTestId('transfer-status')).toHaveAttribute('data-status', 'PARTIALLY_RECEIVED');
    await expect(u.page.getByTestId('receive-panel')).toHaveCount(0);
    await expect(u.page.getByTestId('resolve-panel')).toHaveCount(0);
    await expect(u.page.getByTestId('no-receive-note')).toBeVisible();
    await expect(u.page.getByTestId('no-resolve-note')).toBeVisible();
    await expect(u.page.getByTestId(`receive-input-${water.id}`)).toHaveCount(0);
    await u.context.close();
  }
  const base = `/api/inventory/warehouse-transfers/${t.id}`;
  expect((await apiAs('supervisor', 'POST', `${base}/receive`, { items: [{ itemId: water.id, receivedQty: 5 }] })).status).toBe(403);
  expect((await apiAs('auditor', 'POST', `${base}/receive`, { items: [{ itemId: water.id, receivedQty: 5 }] })).status).toBe(403);
  for (const role of ['warehouse', 'supervisor', 'auditor']) expect((await apiAs(role, 'POST', `${base}/resolve`, { action: 'WRITE_OFF', reason: 'not permitted' })).status).toBe(403);
  expect([statusOf(t), receivedOf(water), stock(t.dst.id, water.productId)]).toEqual(['PARTIALLY_RECEIVED', 4, 4]); // nothing changed
  const ac = await openAs(browser, 'accountant'); // positive control
  await ac.page.goto(path(t));
  await expect(ac.page.getByTestId('receive-panel')).toBeVisible(); await expect(ac.page.getByTestId('resolve-panel')).toBeVisible();
  await ac.context.close();
});

test('B8 Duplicate clicks and replays: a real double-click and double Enter send one request and post stock once; an API replay posts nothing', async ({ browser }) => {
  const t = T('dbl'); const water = line(t, 'water'); const { context, page } = await openAs(browser, 'accountant');
  const sent = posts(page, t, 'receive');
  await page.goto(path(t));
  await page.getByTestId(`receive-input-${water.id}`).fill('4');
  await page.getByTestId('receive-submit').dblclick(); // a real double-click: at most one confirmation dialog, no request yet
  const dialog = page.getByTestId('confirm-dialog');
  expect(await dialog.count()).toBeLessThanOrEqual(1);
  expect(sent).toHaveLength(0);
  if (!(await dialog.count())) await page.getByTestId('receive-submit').click();
  const confirm = confirmBtn(page, 'Record receipt');
  await expect(confirm).toBeVisible();
  await confirm.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter'); // may re-open the dialog (focus returns to the submit button): harmless until confirmed
  await expect(page.getByTestId('transfer-status')).toHaveAttribute('data-status', 'PARTIALLY_RECEIVED');
  if (await dialog.count()) await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(sent).toHaveLength(1);
  expect([receivedOf(water), stock(t.dst.id, water.productId), ledger(t, 'WH_TRANSFER_RECEIPT', water.productId)]).toEqual([4, 4, '4']);
  expect(count(`select count(*) from audit_log where entity = 'StockTransfer' and entity_id = '${t.id}' and action = 'WH_TRANSFER_PARTIALLY_RECEIVED'`)).toBe(1);
  // replaying the identical cumulative request through the API (what a retry would send) moves nothing
  const replay = await apiAs('accountant', 'POST', `/api/inventory/warehouse-transfers/${t.id}/receive`, { items: [{ itemId: water.id, receivedQty: 4 }] });
  expect(replay.status).toBe(201);
  expect([receivedOf(water), stock(t.dst.id, water.productId), ledger(t, 'WH_TRANSFER_RECEIPT', water.productId)]).toEqual([4, 4, '4']);
  await shot(page, 'B8-duplicate-clicks');
  await context.close();
});

test('B9 Zero receipt behind an explicit confirmation, then shortage resolution returns everything to the source', async ({ browser }) => {
  const t = T('zero'); const water = line(t, 'water'); const juice = line(t, 'juice'); const { context, page } = await openAs(browser, 'accountant');
  await page.goto(path(t));
  await page.getByTestId('receive-zero').click();
  const dialog = page.getByTestId('confirm-dialog');
  await expect(dialog).toContainText('every dispatched unit becomes a shortage');
  expect(statusOf(t)).toBe('IN_TRANSIT'); // nothing happens until it is confirmed
  await confirmBtn(page, 'Nothing arrived').click();
  await expect(page.getByTestId('transfer-status')).toHaveAttribute('data-status', 'PARTIALLY_RECEIVED');
  await expect(page.getByTestId(`shortage-${water.id}`)).toContainText('10 outstanding');
  await expect(page.getByTestId(`shortage-${juice.id}`)).toContainText('6 outstanding');
  await expect(page.getByTestId('receive-zero')).toHaveCount(0);
  expect([receivedOf(water), receivedOf(juice), stock(t.dst.id, water.productId), stock(t.dst.id, juice.productId)]).toEqual([0, 0, 0, 0]);
  expect(ledger(t, 'WH_TRANSFER_RECEIPT')).toBe('');
  await page.getByTestId('resolve-return').click();
  await dialog.getByRole('textbox').fill('Nothing arrived, goods are at the depot');
  await confirmBtn(page, 'Return to source').click();
  await expect(page.getByTestId('transfer-status')).toHaveAttribute('data-status', 'CLOSED_WITH_VARIANCE');
  expect([stock(t.src.id, water.productId), stock(t.src.id, juice.productId), stock(t.dst.id, water.productId)]).toEqual([100, 100, 0]); // everything is back
  expect([ledger(t, 'WH_TRANSFER_SHORTAGE_RETURN', water.productId), ledger(t, 'WH_TRANSFER_SHORTAGE_RETURN', juice.productId)]).toEqual(['10', '6']);
  expect(audit(t)).toBe('WH_TRANSFER_CREATED,WH_TRANSFER_APPROVED,WH_TRANSFER_DISPATCHED,WH_TRANSFER_PARTIALLY_RECEIVED,WH_TRANSFER_RESOLVED');
  await shot(page, 'B9-zero-receipt-resolved');
  await context.close();
});

test('Batch-split lines stay separate rows (B-EARLY 6, B-LATE 4) and are received per row', async ({ browser }) => {
  const t = T('split'); const early = line(t, 'water', 'B-EARLY'); const late = line(t, 'water', 'B-LATE'); const { context, page } = await openAs(browser, 'accountant');
  expect(t.items).toHaveLength(2);
  await page.goto(path(t));
  await expect(page.locator('[data-testid^="transfer-line-"]')).toHaveCount(2); // never merged by product
  await expect(page.getByTestId(`transfer-line-${early.id}`)).toContainText('B-EARLY');
  await expect(page.getByTestId(`transfer-line-${late.id}`)).toContainText('B-LATE');
  await expect(page.getByTestId(`line-dispatched-${early.id}`)).toHaveText('6');
  await expect(page.getByTestId(`line-dispatched-${late.id}`)).toHaveText('4');
  await page.getByTestId(`receive-input-${early.id}`).fill('6');
  await page.getByTestId(`receive-input-${late.id}`).fill('1');
  await page.getByTestId('receive-submit').click();
  await confirmBtn(page, 'Record receipt').click();
  await expect(page.getByTestId('transfer-status')).toHaveAttribute('data-status', 'PARTIALLY_RECEIVED');
  await expect(page.getByTestId(`shortage-${late.id}`)).toContainText('batch B-LATE');
  await expect(page.getByTestId(`shortage-${late.id}`)).toContainText('3 outstanding');
  await expect(page.getByTestId(`shortage-${early.id}`)).toHaveCount(0);
  expect([receivedOf(early), receivedOf(late)]).toEqual([6, 1]);
  expect(count(`select count(*) from stock_ledger where reference_id = '${t.id}' and movement_type = 'WH_TRANSFER_RECEIPT'`)).toBe(2);
  expect(stock(t.dst.id, early.productId)).toBe(7);
  await shot(page, 'batch-split-rows');
  await context.close();
});
