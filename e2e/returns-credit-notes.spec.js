// Browser specs for the return -> credit note workflow (M4.4.3). Real Chromium against the isolated stack (scratch database,
// API :3101, Next :3100). Financial figures are checked both on screen and through the API, which is the authority.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const E = require('./harness/env');

const state = () => JSON.parse(fs.readFileSync(E.STATE_FILE, 'utf8'));
const sc = () => state().scenarios;
const authFile = (role) => path.join(E.AUTH_DIR, `${role}.json`);

async function openAs(browser, role) {
  const context = await browser.newContext({ storageState: authFile(role), viewport: { width: 1280, height: 900 } });
  return { context, page: await context.newPage() };
}
const tokens = {}; // one API login per role (the login endpoint is rate limited)
async function apiAs(role, method, url, body) {
  const u = state().users[role];
  const headers = { 'Content-Type': 'application/json', 'X-Mobile-Client': 'vansales-native' };
  if (!tokens[role]) {
    const login = await fetch(`${E.API_URL}/api/auth/login`, { method: 'POST', headers, body: JSON.stringify({ email: u.email, password: u.password }) });
    if (login.status !== 200) throw new Error(`API login for ${role} failed: ${login.status}`);
    tokens[role] = (await login.json()).token;
  }
  const res = await fetch(`${E.API_URL}${url}`, { method, headers: { ...headers, Authorization: `Bearer ${tokens[role]}` }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, body: json };
}
const { spawnSync } = require('child_process');
function db(sql) { // read-only checks against the throw-away e2e database named in the harness pid file
  const pids = JSON.parse(fs.readFileSync(path.join(require('os').tmpdir(), 'vansales-e2e-pids.json'), 'utf8'));
  if (!/^vansales_e2e_/.test(pids.db)) throw new Error('refusing to query a database that is not an e2e scratch database');
  const c = E.adminConnection();
  const r = spawnSync(E.pgBin('psql'), ['-h', c.host, '-p', c.port, '-U', c.user, '-d', pids.db, '-At', '-c', sql], { env: { ...process.env, PGPASSWORD: c.password }, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`psql failed: ${r.stderr}`);
  return r.stdout.trim();
}
const count = (sql) => Number(db(sql));
const net = async (customerId) => (await apiAs('accountant', 'GET', `/api/receivables/customers/${customerId}/balance`)).body.netBalance;
const pick = async (page, trigger, optionName) => { await trigger.click(); await page.getByRole('option', { name: optionName }).click(); };
const shot = (page, name) => page.screenshot({ path: path.join('e2e-results', 'screenshots', `${name}.png`), fullPage: true });

test('1 Create Return: the invoice picker offers only the selected customer\'s invoices (with lines) and the return is created', async ({ browser }) => {
  const s = sc(); const { context, page } = await openAs(browser, 'admin');
  await page.goto('/dashboard/returns/add');
  await pick(page, page.getByTestId('return-customer'), s.alpha.customer.name);
  await expect(page.getByTestId('return-invoice')).toBeEnabled();
  await page.getByTestId('return-invoice').click();
  await expect(page.getByRole('option', { name: s.alpha.invoice.invoiceNo })).toBeVisible();
  await expect(page.getByRole('option', { name: s.bravo.invoice.invoiceNo })).toHaveCount(0); // another customer's invoice is never offered
  await page.getByRole('option', { name: s.alpha.invoice.invoiceNo }).click();
  await expect(page.getByTestId('return-qty-0')).toBeVisible(); // the invoice lines arrived with the repaired read model
  await page.getByTestId('return-qty-0').fill('2');
  await shot(page, '1-create-return-form');
  await page.getByTestId('return-submit').click();
  await page.waitForURL(/\/dashboard\/returns\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('return-status')).toHaveText('PENDING');
  await expect(page.getByTestId('return-invoice-ref')).toHaveText(s.alpha.invoice.invoiceNo);
  await shot(page, '1-create-return-detail');
  await context.close();
});

test('2 Approving a return shows the generated credit note as Pending Approval and the customer balance does not move', async ({ browser }) => {
  const s = sc().approve; const { context, page } = await openAs(browser, 'admin');
  const before = await net(s.customer.id);
  await page.goto(`/dashboard/returns/${s.ret.id}`);
  await page.getByTestId('return-approve').click();
  await expect(page.getByTestId('confirm-dialog')).toContainText('Pending Approval');
  await page.getByRole('button', { name: 'Approve return' }).click();
  await expect(page.getByTestId('return-status')).toHaveText('APPROVED');
  await expect(page.getByTestId('credit-note-card')).toBeVisible();
  await expect(page.getByTestId('credit-note-status')).toHaveText('Pending Approval');
  await expect(page.getByTestId('credit-note-amount')).toHaveText('AED 31.50');
  await expect(page.getByTestId('credit-note-pending-explanation')).toBeVisible();
  await expect(page.getByTestId('return-approve')).toHaveCount(0); // no second approval offered
  expect(await net(s.customer.id)).toBe(before); // D5: Pending Approval has no balance effect
  expect(count(`select count(*) from credit_notes where sales_return_id = '${s.ret.id}'`)).toBe(1); // exactly one credit note, no second creation path
  expect(count(`select count(*) from credit_note_allocations a join credit_notes n on n.id = a.credit_note_id where n.sales_return_id = '${s.ret.id}'`)).toBe(0);
  await shot(page, '2-return-approved-credit-note-pending');
  await page.getByTestId('credit-note-link').click();
  await page.waitForURL(/\/dashboard\/credit-notes\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('credit-note-status')).toHaveText('Pending Approval');
  await expect(page.getByTestId('balance-net')).toHaveText('AED 105.00');
  await expect(page.getByTestId('credit-note-return-link')).toBeVisible();
  await context.close();
});

test('3 Approving the credit note updates its status, applied amount and the customer balance exactly once', async ({ browser }) => {
  const s = sc().noteApprove; const { context, page } = await openAs(browser, 'accountant');
  expect(await net(s.customer.id)).toBe(105);
  await page.goto('/dashboard/credit-notes');
  const card = page.getByTestId(`credit-note-${s.note.number}`);
  await expect(card.getByTestId('credit-note-status')).toHaveText('Pending Approval');
  await expect(card.getByTestId('credit-note-return-link')).toContainText(s.ret.returnNumber);
  await expect(card.getByTestId('credit-note-invoice')).toContainText(s.invoice.invoiceNo);
  await card.getByTestId('credit-note-approve').click();
  await page.getByRole('button', { name: 'Approve credit note' }).click();
  await expect(card.getByTestId('credit-note-status')).toHaveText('Approved');
  await expect(card.getByTestId('credit-note-applied')).toHaveText('AED 31.50');
  await expect(card.getByTestId('credit-note-unapplied')).toHaveText('AED 0.00');
  await expect(card.getByTestId('credit-note-approve')).toHaveCount(0);
  expect(await net(s.customer.id)).toBe(73.5);
  expect(count(`select count(*) from credit_note_allocations where credit_note_id = '${s.note.id}'`)).toBe(1);
  expect(count(`select count(*) from audit_log where entity = 'CreditNote' and entity_id = '${s.note.id}' and action = 'CREDIT_NOTE_APPROVED'`)).toBe(1);
  await shot(page, '3-credit-note-approved-list');
  await card.getByTestId('credit-note-open').click();
  await page.waitForURL(/\/dashboard\/credit-notes\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('balance-net')).toHaveText('AED 73.50');
  await expect(page.getByTestId('balance-invoice-outstanding')).toHaveText('AED 73.50');
  await expect(page.getByTestId('credit-note-applied-note')).toBeVisible(); // applied: cancellation explained, not offered
  await expect(page.getByTestId('credit-note-cancel')).toHaveCount(0);
  await shot(page, '3-credit-note-approved-detail');
  expect(await net(s.customer.id)).toBe(73.5); // viewing it again changed nothing
  await context.close();
});

test('4 Rejecting the credit note warns on the linked return, which stays Approved, and gives the customer no credit', async ({ browser }) => {
  const s = sc().noteReject; const { context, page } = await openAs(browser, 'admin');
  await page.goto(`/dashboard/credit-notes/${s.note.id}`);
  await page.getByTestId('credit-note-reject').click();
  await expect(page.getByTestId('confirm-dialog')).toContainText('NOT reversed');
  await page.getByRole('button', { name: 'Reject credit note' }).click();
  await expect(page.getByTestId('credit-note-status')).toHaveText('Rejected');
  await expect(page.getByTestId('credit-note-voided-warning')).toBeVisible();
  await expect(page.getByTestId('balance-net')).toHaveText('AED 105.00');
  await page.getByTestId('credit-note-return-link').click();
  await page.waitForURL(/\/dashboard\/returns\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('credit-note-warning')).toContainText(`${s.note.number} was rejected`);
  await expect(page.getByTestId('return-status')).toHaveText('APPROVED');
  await expect(page.getByTestId('inspection-panel')).toBeVisible(); // inspection is still possible (decision B3)
  await shot(page, '4-return-with-rejected-note-warning');
  expect(await net(s.customer.id)).toBe(105);
  expect((await apiAs('accountant', 'PUT', `/api/credit-notes/${s.note.id}/status`, { status: 'Approved' })).status).toBe(409); // final
  await context.close();
});

test('5 Inspection restocks the chosen buckets once, completes the return and leaves the credit note untouched', async ({ browser }) => {
  const s = sc().inspect; const st = state(); const { context, page } = await openAs(browser, 'accountant');
  await page.goto(`/dashboard/returns/${s.ret.id}`);
  const panel = page.getByTestId('inspection-panel');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('credit-note-status')).toHaveText('Pending Approval');
  const wh = panel.getByRole('combobox').first();
  if (!(await wh.innerText()).includes(st.warehouse.name)) { await wh.click(); await page.getByRole('option', { name: st.warehouse.name }).click(); }
  const qty = panel.locator('input[type=number]');
  await qty.nth(0).fill('2'); await qty.nth(1).fill('1'); // 2 saleable + 1 damaged = the 3 returned
  await shot(page, '5-inspection-form');
  await page.getByTestId('inspection-submit').click();
  await expect(page.getByTestId('inspected-note')).toBeVisible();
  await expect(page.getByTestId('return-status')).toHaveText('COMPLETED');
  await expect(page.getByTestId('credit-note-status')).toHaveText('Pending Approval'); // independent of the note
  await expect(page.getByTestId('inspection-panel')).toHaveCount(0); // cannot be inspected twice
  const stock = (await apiAs('admin', 'GET', `/api/inventory/warehouse-stock?warehouse_id=${st.warehouse.id}&product_id=${st.product.id}`)).body;
  const by = Object.fromEntries(stock.map((r) => [r.stockStatus, r.quantity]));
  expect([by.SALEABLE, by.DAMAGED]).toEqual([2, 1]);
  // a replay (what a second click or a stale tab would send) is refused and posts nothing
  const again = await apiAs('admin', 'POST', `/api/inventory/returns/${s.ret.id}/inspect`, { warehouseId: st.warehouse.id, items: [{ returnItemId: s.ret.itemId, saleableQty: 3 }] });
  expect(again.status).toBe(409);
  const stock2 = (await apiAs('admin', 'GET', `/api/inventory/warehouse-stock?warehouse_id=${st.warehouse.id}&product_id=${st.product.id}`)).body;
  expect(Object.fromEntries(stock2.map((r) => [r.stockStatus, r.quantity]))).toEqual(by);
  expect(await net(s.customer.id)).toBe(105);
  await shot(page, '5-inspection-done');
  await context.close();
});

test('6 Role visibility: a supervisor sees the screens but none of the approval, rejection or inspection actions', async ({ browser }) => {
  const a = sc().rolesPending; const b = sc().rolesNote; const { context, page } = await openAs(browser, 'supervisor');
  await page.goto(`/dashboard/returns/${a.ret.id}`);
  await expect(page.getByTestId('return-status')).toHaveText('PENDING');
  await expect(page.getByTestId('no-approve-note')).toBeVisible();
  await expect(page.getByTestId('return-approve')).toHaveCount(0);
  await expect(page.getByTestId('return-reject')).toHaveCount(0);
  await page.goto(`/dashboard/returns/${b.ret.id}`);
  await expect(page.getByTestId('no-inspect-note')).toBeVisible();
  await expect(page.getByTestId('inspection-panel')).toHaveCount(0);
  await page.goto('/dashboard/credit-notes');
  const card = page.getByTestId(`credit-note-${b.note.number}`);
  await expect(card).toBeVisible();
  await expect(card.getByTestId('credit-note-no-permission')).toBeVisible();
  await expect(card.getByTestId('credit-note-approve')).toHaveCount(0);
  await expect(card.getByTestId('credit-note-reject')).toHaveCount(0);
  await shot(page, '6-supervisor-credit-notes');
  // the server refuses the same actions regardless of what the UI shows
  expect((await apiAs('supervisor', 'PATCH', `/api/returns/${a.ret.id}/status`, { status: 'APPROVED' })).status).toBe(403);
  expect((await apiAs('supervisor', 'PUT', `/api/credit-notes/${b.note.id}/status`, { status: 'Approved' })).status).toBe(403);
  expect((await apiAs('supervisor', 'POST', `/api/inventory/returns/${b.ret.id}/inspect`, {})).status).toBe(403);
  await context.close();
  const admin = await openAs(browser, 'admin'); // positive control: the same card offers the actions to an administrator
  await admin.page.goto('/dashboard/credit-notes');
  await expect(admin.page.getByTestId(`credit-note-${b.note.number}`).getByTestId('credit-note-approve')).toBeVisible();
  await admin.context.close();
});

test('7a A stale screen: approving an already approved return shows the server\'s message and refreshes to the real state', async ({ browser }) => {
  const s = sc().stale; const { context, page } = await openAs(browser, 'admin');
  await page.goto(`/dashboard/returns/${s.ret.id}`);
  await expect(page.getByTestId('return-status')).toHaveText('PENDING');
  expect((await apiAs('accountant', 'PATCH', `/api/returns/${s.ret.id}/status`, { status: 'APPROVED' })).status).toBe(200); // someone else approved it meanwhile
  await page.getByTestId('return-approve').click();
  await page.getByRole('button', { name: 'Approve return' }).click();
  await expect(page.getByText(/Return is already APPROVED/)).toBeVisible();
  await expect(page.getByText(/INVALID_STATE/)).toBeVisible();
  await expect(page.getByTestId('return-status')).toHaveText('APPROVED'); // refreshed
  await shot(page, '7a-stale-approve-error');
  expect((await apiAs('admin', 'GET', '/api/credit-notes')).body.filter((n) => n.sales_return_id === s.ret.id)).toHaveLength(1);
  await context.close();
});

test('7b Duplicate clicks: real double-click and rapid repeated key presses create one approval, one allocation and one credit effect (checked in the scratch database)', async ({ browser }) => {
  const s = sc().dbl; const { context, page } = await openAs(browser, 'admin');
  const puts = [];
  page.on('request', (r) => { if (r.method() === 'PUT' && r.url().includes(`/api/credit-notes/${s.note.id}/status`)) puts.push(r.url()); });
  await page.goto('/dashboard/credit-notes');
  const card = page.getByTestId(`credit-note-${s.note.number}`);
  const dialog = page.getByTestId('confirm-dialog');
  const confirm = page.getByRole('button', { name: 'Approve credit note' });

  // (a) a real double-click on Approve: at most ONE confirmation dialog may exist afterwards and no request may be sent yet
  await card.getByTestId('credit-note-approve').dblclick();
  expect(await dialog.count()).toBeLessThanOrEqual(1);
  expect(puts).toHaveLength(0);
  if (await dialog.count()) await page.keyboard.press('Escape'); // cancel it: nothing is confirmed
  await expect(dialog).toHaveCount(0);
  expect(count(`select count(*) from credit_note_allocations where credit_note_id = '${s.note.id}'`)).toBe(0);

  // (b) open the dialog again and press Enter twice in quick succession on the focused confirm button (real keyboard events)
  await card.getByTestId('credit-note-approve').click();
  await expect(confirm).toBeVisible();
  await confirm.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter'); // may re-open the dialog (focus returns to Approve): that is harmless until it is confirmed
  await expect(card.getByTestId('credit-note-status')).toHaveText('Approved');
  if (await dialog.count()) await page.keyboard.press('Escape'); // dismiss a re-opened dialog without confirming it
  await expect(dialog).toHaveCount(0);

  expect(puts).toHaveLength(1); // exactly one status request left the browser
  // the scratch database is the proof: one credit note, one approval, one allocation, one credit effect
  expect(count(`select count(*) from credit_notes where sales_return_id = '${s.ret.id}'`)).toBe(1);
  expect(db(`select status from credit_notes where id = '${s.note.id}'`)).toBe('Approved');
  expect(count(`select count(*) from credit_note_allocations where credit_note_id = '${s.note.id}'`)).toBe(1);
  expect(db(`select amount from credit_note_allocations where credit_note_id = '${s.note.id}'`)).toBe('31.50');
  expect(count(`select count(*) from audit_log where entity = 'CreditNote' and entity_id = '${s.note.id}' and action = 'CREDIT_NOTE_APPROVED'`)).toBe(1);
  const note = (await apiAs('admin', 'GET', `/api/credit-notes/${s.note.id}`)).body;
  expect([note.applied_amount_fils, note.unapplied_amount_fils]).toEqual([3150, 0]);
  expect(await net(s.customer.id)).toBe(73.5);
  // exact figures from the scratch database records (not assumptions about the customer's totals)
  const noteTotal = db(`select total_inc_vat from credit_notes where id = '${s.note.id}'`);
  const noteUnapplied = db(`select n.total_inc_vat - coalesce((select sum(a.amount) from credit_note_allocations a where a.credit_note_id = n.id and a.reversed_at is null), 0) from credit_notes n where n.id = '${s.note.id}'`);
  expect([noteTotal, noteUnapplied]).toEqual(['31.50', '0.00']); // this note: 31.50 issued, 0.00 left unapplied
  const invoiceOutstanding = db(`select i.grand_total - coalesce((select sum(a.amount) from credit_note_allocations a where a.invoice_id = i.id and a.reversed_at is null), 0) from invoices i where i.id = '${s.invoice.id}'`);
  expect(invoiceOutstanding).toBe('73.50'); // 105.00 - 31.50 applied once
  const customerOwed = db(`select coalesce(sum(i.grand_total - coalesce((select sum(a.amount) from credit_note_allocations a where a.invoice_id = i.id and a.reversed_at is null), 0)), 0) from invoices i join orders o on o.id = i.order_id where o.customer_id = '${s.customer.id}'`);
  expect(customerOwed).toBe('73.50'); // the customer has no receipts, debit notes or other credit notes in this scenario
  const bal = (await apiAs('accountant', 'GET', `/api/receivables/customers/${s.customer.id}/balance`)).body;
  expect([bal.invoiceOutstanding, bal.netBalance]).toEqual([73.5, 73.5]); // the API agrees with the database
  await shot(page, '7b-duplicate-click');
  await context.close();
});
