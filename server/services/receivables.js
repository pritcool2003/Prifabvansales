/**
 * Receivables math. All money is handled in integer fils (1 AED = 100 fils)
 * to avoid floating point drift. Pure functions first, DB helpers below.
 */
const db = require('../database');
const { Prisma } = require('@prisma/client');

const toFils = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100);
const fromFils = (fils) => fils / 100;

class ReceivablesError extends Error {
  constructor(message, statusCode = 400, code = 'RECEIVABLES_ERROR', details = undefined) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

/** Amount settled against an invoice: direct collections + applied on-account allocations. */
const invoicePaidFils = (invoice) => {
  const direct = (invoice.collections || [])
    .filter((c) => !c.deletedAt)
    .reduce((sum, c) => sum + toFils(c.amount), 0);
  const applied = (invoice.collectionAllocations || [])
    .filter((a) => !a.reversedAt)
    .reduce((sum, a) => sum + toFils(a.amount), 0);
  const credited = (invoice.creditAllocations || [])
    .filter((a) => !a.reversedAt)
    .reduce((sum, a) => sum + toFils(a.amount), 0);
  return direct + applied + credited;
};

const invoicePaid = (invoice) => fromFils(invoicePaidFils(invoice));
const invoiceOutstanding = (invoice) => fromFils(Math.max(toFils(invoice.grandTotal) - invoicePaidFils(invoice), 0));

/** Prisma `include` fragment so every consumer loads what invoicePaid() needs. */
const PAID_INCLUDE = Object.freeze({
  collections: { where: { deletedAt: null } },
  collectionAllocations: { where: { reversedAt: null } },
  creditAllocations: { where: { reversedAt: null } }
});

/**
 * Decide how a receipt amount is applied.
 * @param {number} amount           receipt amount (AED)
 * @param {Array}  invoices         [{ id, outstanding, createdAt }] eligible invoices
 * @param {Object} opts
 *   explicit: [{ invoiceId, amount }]  caller-chosen split (validated)
 *   auto: boolean                      allocate oldest-first (FIFO)
 *   allowOnAccount: boolean            leftover becomes an on-account credit (else error)
 * @returns {{ allocations: Array<{invoiceId, amount}>, onAccount: number }}
 */
function planAllocation(amount, invoices, { explicit = null, auto = false, allowOnAccount = false } = {}) {
  const total = toFils(amount);
  if (!(total > 0)) throw new ReceivablesError('Amount must be greater than zero', 400, 'INVALID_AMOUNT');

  const byId = new Map(invoices.map((inv) => [inv.id, { ...inv, outstandingFils: toFils(inv.outstanding) }]));
  const allocations = [];
  let remaining = total;

  if (explicit && explicit.length) {
    const seen = new Set();
    for (const line of explicit) {
      const invoiceId = line.invoiceId;
      const lineFils = toFils(line.amount);
      if (!(lineFils > 0)) throw new ReceivablesError('Allocation amount must be greater than zero', 400, 'INVALID_ALLOCATION', { invoiceId });
      if (seen.has(invoiceId)) throw new ReceivablesError('Invoice appears more than once in allocations', 400, 'DUPLICATE_ALLOCATION', { invoiceId });
      seen.add(invoiceId);
      const inv = byId.get(invoiceId);
      if (!inv) throw new ReceivablesError('Invoice not eligible for allocation', 404, 'INVOICE_NOT_FOUND', { invoiceId });
      if (lineFils > inv.outstandingFils) {
        throw new ReceivablesError(
          `Allocation exceeds outstanding balance. Outstanding AED ${fromFils(inv.outstandingFils).toFixed(2)}`,
          409, 'DUPLICATE_PAYMENT', { invoiceId, outstanding: fromFils(inv.outstandingFils), amount: fromFils(lineFils) }
        );
      }
      if (lineFils > remaining) throw new ReceivablesError('Allocations exceed receipt amount', 400, 'ALLOCATION_EXCEEDS_RECEIPT');
      inv.outstandingFils -= lineFils;
      remaining -= lineFils;
      allocations.push({ invoiceId, amount: fromFils(lineFils) });
    }
  }

  if (auto && remaining > 0) {
    const ordered = [...byId.values()].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt) || String(a.id).localeCompare(String(b.id)));
    for (const inv of ordered) {
      if (remaining <= 0) break;
      if (inv.outstandingFils <= 0) continue;
      const take = Math.min(inv.outstandingFils, remaining);
      inv.outstandingFils -= take;
      remaining -= take;
      const existing = allocations.find((a) => a.invoiceId === inv.id);
      if (existing) existing.amount = fromFils(toFils(existing.amount) + take);
      else allocations.push({ invoiceId: inv.id, amount: fromFils(take) });
    }
  }

  if (remaining > 0 && !allowOnAccount) {
    throw new ReceivablesError(
      `Receipt exceeds the amount allocated to invoices by AED ${fromFils(remaining).toFixed(2)}`,
      409, 'UNALLOCATED_REMAINDER', { unallocated: fromFils(remaining) }
    );
  }

  return { allocations, onAccount: fromFils(remaining) };
}

const statusFor = (grandTotal, paidFils) => {
  const total = toFils(grandTotal);
  if (paidFils <= 0) return 'OPEN';
  if (paidFils >= total) return 'PAID';
  return 'PARTIALLY_PAID';
};

/**
 * Recompute invoice + order payment status inside a transaction.
 * CANCELLED invoices are left alone.
 */
async function refreshInvoiceStatus(tx, invoiceId) {
  const invoice = await tx.invoice.findUnique({ where: { id: invoiceId }, include: PAID_INCLUDE });
  if (!invoice) return null;
  if (invoice.status === 'CANCELLED') return invoice.status;
  const status = statusFor(invoice.grandTotal, invoicePaidFils(invoice));
  if (status !== invoice.status) await tx.invoice.update({ where: { id: invoiceId }, data: { status } });
  await tx.order.update({
    where: { id: invoice.orderId },
    data: { paymentStatus: status === 'PAID' ? 'PAID' : status === 'PARTIALLY_PAID' ? 'PARTIALLY_PAID' : 'UNPAID' }
  });
  return status;
}

/**
 * Customer receivable position.
 *   netBalance = invoice outstanding - unapplied on-account credit - approved credit notes + approved debit notes
 * (positive = customer owes us). PDCs in hand are reported separately and NOT netted.
 */
async function getCustomerBalance(customerId, prisma = db.prisma) {
  const [invoices, onAccount, onAccountAllocations, creditNotes, debitNotes, pdcs] = await Promise.all([
    prisma.invoice.findMany({
      where: { deletedAt: null, status: { not: 'CANCELLED' }, order: { customerId } },
      include: PAID_INCLUDE
    }),
    prisma.collection.findMany({ where: { customerId, invoiceId: null, deletedAt: null }, select: { id: true, amount: true } }),
    prisma.collectionAllocation.findMany({
      where: { reversedAt: null, collection: { customerId, invoiceId: null, deletedAt: null } },
      select: { amount: true }
    }),
    prisma.creditNote.findMany({ where: { customerId, status: 'Approved' }, include: { allocations: { where: { reversedAt: null }, select: { amount: true } } } }),
    prisma.debitNote.findMany({ where: { customerId, status: 'Approved' }, include: { allocations: { where: { reversedAt: null }, select: { amount: true } } } }),
    prisma.pDC.findMany({ where: { customerId, status: { in: ['PENDING', 'DEPOSITED'] } }, select: { amount: true, status: true } })
  ]);

  const sum = (rows, key) => rows.reduce((s, r) => s + toFils(r[key]), 0);
  const invoiceTotalFils = sum(invoices, 'grandTotal');
  const invoiceOutstandingFils = invoices.reduce((s, inv) => s + Math.max(toFils(inv.grandTotal) - invoicePaidFils(inv), 0), 0);
  const unappliedFils = Math.max(sum(onAccount, 'amount') - sum(onAccountAllocations, 'amount'), 0);
  // Credit notes: only the part NOT yet applied to an invoice still floats as customer credit.
  const creditNoteTotalFils = sum(creditNotes, 'totalIncVat');
  const unappliedCreditFils = creditNotes.reduce((s, n) => s + Math.max(toFils(n.totalIncVat) - sum(n.allocations, 'amount'), 0), 0);
  // Debit notes are receivables of their own: outstanding = total - receipts applied to them.
  const debitNoteTotalFils = sum(debitNotes, 'totalIncVat');
  const debitOutstandingFils = debitNotes.reduce((s, n) => s + Math.max(toFils(n.totalIncVat) - sum(n.allocations, 'amount'), 0), 0);

  return {
    customerId,
    invoiceTotal: fromFils(invoiceTotalFils),
    invoiceOutstanding: fromFils(invoiceOutstandingFils),
    unappliedOnAccount: fromFils(unappliedFils),
    approvedCreditNotes: fromFils(creditNoteTotalFils),
    unappliedCreditNotes: fromFils(unappliedCreditFils),
    approvedDebitNotes: fromFils(debitNoteTotalFils),
    debitNotesOutstanding: fromFils(debitOutstandingFils),
    // positive = customer owes us
    netBalance: fromFils(invoiceOutstandingFils + debitOutstandingFils - unappliedFils - unappliedCreditFils),
    pdcInHand: fromFils(sum(pdcs, 'amount')),
    openInvoiceCount: invoices.filter((inv) => toFils(inv.grandTotal) > invoicePaidFils(inv)).length
  };
}

/**
 * Net receivable position for many customers in one set-based query (used by the mobile bootstrap so that the
 * balance a salesman sees is the authoritative server figure, never the denormalised customers.current_balance).
 * Same definition as getCustomerBalance(): invoice outstanding + approved debit notes owed - unapplied on-account
 * receipts - unapplied approved credit notes. Returns Map(customerId -> { netBalance, invoiceOutstanding, ... }).
 */
async function getOutstandingByCustomer(customerIds, prisma = db.prisma) {
  const ids = [...new Set((customerIds || []).filter(Boolean))];
  const result = new Map(ids.map((id) => [id, { netBalance: 0, invoiceOutstanding: 0, unappliedOnAccount: 0, unappliedCreditNotes: 0, debitNotesOutstanding: 0 }]));
  if (!ids.length) return result;
  const idList = Prisma.join(ids);
  const rows = await prisma.$queryRaw(Prisma.sql`
    WITH inv AS (
      SELECT o.customer_id, i.id, i.grand_total FROM invoices i JOIN orders o ON o.id = i.order_id
       WHERE i.deleted_at IS NULL AND i.status::text <> 'CANCELLED' AND o.customer_id IN (${idList})
    ),
    paid AS (
      SELECT inv.id,
             COALESCE((SELECT SUM(c.amount) FROM collections c WHERE c.invoice_id = inv.id AND c.deleted_at IS NULL), 0)
           + COALESCE((SELECT SUM(a.amount) FROM collection_allocations a WHERE a.invoice_id = inv.id AND a.reversed_at IS NULL), 0)
           + COALESCE((SELECT SUM(a.amount) FROM credit_note_allocations a WHERE a.invoice_id = inv.id AND a.reversed_at IS NULL), 0) AS paid
        FROM inv
    ),
    inv_out AS (
      SELECT inv.customer_id, SUM(GREATEST(inv.grand_total - paid.paid, 0)) AS v FROM inv JOIN paid ON paid.id = inv.id GROUP BY 1
    ),
    onacct AS (
      SELECT c.customer_id,
             GREATEST(SUM(c.amount) - COALESCE(SUM((SELECT SUM(a.amount) FROM collection_allocations a WHERE a.collection_id = c.id AND a.reversed_at IS NULL)), 0), 0) AS v
        FROM collections c WHERE c.customer_id IN (${idList}) AND c.invoice_id IS NULL AND c.deleted_at IS NULL GROUP BY 1
    ),
    cn AS (
      SELECT n.customer_id, SUM(GREATEST(n.total_inc_vat - COALESCE((SELECT SUM(a.amount) FROM credit_note_allocations a WHERE a.credit_note_id = n.id AND a.reversed_at IS NULL), 0), 0)) AS v
        FROM credit_notes n WHERE n.customer_id IN (${idList}) AND n.status = 'Approved' GROUP BY 1
    ),
    dn AS (
      SELECT n.customer_id, SUM(GREATEST(n.total_inc_vat - COALESCE((SELECT SUM(a.amount) FROM collection_allocations a WHERE a.debit_note_id = n.id AND a.reversed_at IS NULL), 0), 0)) AS v
        FROM debit_notes n WHERE n.customer_id IN (${idList}) AND n.status = 'Approved' GROUP BY 1
    )
    SELECT c.id AS customer_id, COALESCE(inv_out.v, 0) AS invoice_outstanding, COALESCE(onacct.v, 0) AS on_account,
           COALESCE(cn.v, 0) AS credit_notes, COALESCE(dn.v, 0) AS debit_notes
      FROM customers c
      LEFT JOIN inv_out ON inv_out.customer_id = c.id LEFT JOIN onacct ON onacct.customer_id = c.id
      LEFT JOIN cn ON cn.customer_id = c.id LEFT JOIN dn ON dn.customer_id = c.id
     WHERE c.id IN (${idList})`);
  for (const r of rows) {
    const invoiceOutstanding = toFils(r.invoice_outstanding); const onAccount = toFils(r.on_account);
    const credit = toFils(r.credit_notes); const debit = toFils(r.debit_notes);
    result.set(r.customer_id, {
      netBalance: fromFils(invoiceOutstanding + debit - onAccount - credit),
      invoiceOutstanding: fromFils(invoiceOutstanding), unappliedOnAccount: fromFils(onAccount),
      unappliedCreditNotes: fromFils(credit), debitNotesOutstanding: fromFils(debit)
    });
  }
  return result;
}

const AGING_BUCKETS = [['current', 0, 30], ['d31_60', 31, 60], ['d61_90', 61, 90], ['over90', 91, Infinity]];

/**
 * Statement for the web back office: open invoices with age bucket, unapplied receipts, credit notes with an
 * unapplied remainder and debit notes still owed. All arithmetic happens here (integer fils); the UI only renders it.
 * Aging is measured from the invoice date (credit-days based due dates are not modelled yet).
 */
async function getCustomerStatement(customerId, prisma = db.prisma, now = new Date(), opts = {}) {
  // M4.4.5B access control: with opts.ownerSalesmanId (a SALESMAN on the mobile app) the invoice-level and receipt-level DETAIL is
  // limited to what that salesman owns or collected; balance and aging stay customer-wide, and the rest of the customer's open
  // invoices are reported only as an anonymous aggregate. Without opts nothing changes (office routes, M4.1 tests).
  const owner = opts && opts.ownerSalesmanId ? String(opts.ownerSalesmanId) : null;
  const [balance, invoices, receipts, creditNotes, debitNotes, recent] = await Promise.all([
    getCustomerBalance(customerId, prisma),
    prisma.invoice.findMany({
      where: { deletedAt: null, status: { not: 'CANCELLED' }, order: { customerId } },
      include: owner ? { ...PAID_INCLUDE, order: { select: { salesmanId: true } } } : PAID_INCLUDE,
      orderBy: { createdAt: 'asc' }
    }),
    prisma.collection.findMany({
      where: { customerId, invoiceId: null, deletedAt: null, ...(owner ? { receivedById: owner } : {}) },
      include: { allocations: { where: { reversedAt: null }, select: { amount: true } } },
      orderBy: { createdAt: 'asc' }
    }),
    owner ? Promise.resolve([]) : prisma.creditNote.findMany({ where: { customerId, status: 'Approved' }, include: { allocations: { where: { reversedAt: null }, select: { amount: true } } } }),
    owner ? Promise.resolve([]) : prisma.debitNote.findMany({ where: { customerId, status: 'Approved' }, include: { allocations: { where: { reversedAt: null }, select: { amount: true } } } }),
    // every live receipt (direct and on-account, applied or not) so that any of them can be reversed from the screen
    prisma.collection.findMany({
      where: { customerId, deletedAt: null, ...(owner ? { receivedById: owner } : {}) },
      include: { allocations: { where: { reversedAt: null }, select: { amount: true } }, invoice: { select: { invoiceNo: true } } },
      orderBy: { createdAt: 'desc' }, take: 50
    })
  ]);
  const sum = (rows) => rows.reduce((s, r) => s + toFils(r.amount), 0);
  const aging = { current: 0, d31_60: 0, d61_90: 0, over90: 0 };
  const openInvoices = [];
  const otherOpen = { count: 0, fils: 0 };
  for (const inv of invoices) {
    const outstanding = Math.max(toFils(inv.grandTotal) - invoicePaidFils(inv), 0);
    if (outstanding <= 0) continue;
    const ageDays = Math.max(Math.floor((now.getTime() - new Date(inv.createdAt).getTime()) / 86400000), 0);
    const bucket = AGING_BUCKETS.find(([, lo, hi]) => ageDays >= lo && ageDays <= hi)[0];
    aging[bucket] += outstanding;
    if (owner && inv.order?.salesmanId !== owner) { otherOpen.count += 1; otherOpen.fils += outstanding; continue; } // anonymous: nothing identifying leaves the server
    openInvoices.push({ id: inv.id, invoiceNo: inv.invoiceNo, date: inv.createdAt, grandTotal: Number(inv.grandTotal), outstanding: fromFils(outstanding), ageDays, bucket, status: inv.status });
  }
  const unappliedReceipts = receipts
    .map((r) => ({ id: r.id, receiptNo: r.receiptNo, method: r.method, date: r.collectedAt || r.createdAt, amount: Number(r.amount), unapplied: fromFils(Math.max(toFils(r.amount) - sum(r.allocations), 0)) }))
    .filter((r) => r.unapplied > 0);
  const unappliedCredits = creditNotes
    .map((n) => ({ id: n.id, number: n.number, date: n.date, total: Number(n.totalIncVat), unapplied: fromFils(Math.max(toFils(n.totalIncVat) - sum(n.allocations), 0)) }))
    .filter((n) => n.unapplied > 0);
  const openDebits = debitNotes
    .map((n) => ({ id: n.id, number: n.number, date: n.date, total: Number(n.totalIncVat), outstanding: fromFils(Math.max(toFils(n.totalIncVat) - sum(n.allocations), 0)) }))
    .filter((n) => n.outstanding > 0);
  const recentReceipts = recent.map((r) => ({
    id: r.id, receiptNo: r.receiptNo, method: r.method, date: r.collectedAt || r.createdAt, amount: Number(r.amount),
    invoiceNo: r.invoice?.invoiceNo || null, appliedOnAccount: fromFils(sum(r.allocations))
  }));
  return {
    balance,
    recentReceipts,
    aging: Object.fromEntries(Object.entries(aging).map(([k, v]) => [k, fromFils(v)])),
    openInvoices,
    ...(owner ? { otherOpenInvoices: { count: otherOpen.count, outstanding: fromFils(otherOpen.fils) } } : {}),
    unappliedReceipts,
    unappliedCredits,
    openDebits
  };
}

/**
 * Financial integrity check for one customer (or all when customerId is omitted). Returns violations; empty = consistent.
 *  - no invoice settled for more than its total
 *  - invoice status agrees with what has been settled
 *  - receipts / credit notes / debit notes are not over-applied
 */
async function reconcileCustomersReference(customerId, prisma = db.prisma) {
  const violations = [];
  const invoices = await prisma.invoice.findMany({
    where: { deletedAt: null, ...(customerId ? { order: { customerId } } : {}) },
    include: { ...PAID_INCLUDE, order: { select: { customerId: true } } }
  });
  for (const inv of invoices) {
    const paid = invoicePaidFils(inv);
    const total = toFils(inv.grandTotal);
    if (paid > total) violations.push({ type: 'INVOICE_OVERSETTLED', invoiceId: inv.id, invoiceNo: inv.invoiceNo, total: fromFils(total), settled: fromFils(paid) });
    if (inv.status !== 'CANCELLED' && inv.status !== statusFor(inv.grandTotal, paid)) {
      violations.push({ type: 'INVOICE_STATUS_MISMATCH', invoiceId: inv.id, invoiceNo: inv.invoiceNo, status: inv.status, expected: statusFor(inv.grandTotal, paid) });
    }
  }
  const scope = customerId ? { customerId } : {};
  const receipts = await prisma.collection.findMany({ where: { deletedAt: null, invoiceId: null, ...scope }, include: { allocations: { where: { reversedAt: null } } } });
  for (const r of receipts) {
    const applied = r.allocations.reduce((s, a) => s + toFils(a.amount), 0);
    if (applied > toFils(r.amount)) violations.push({ type: 'RECEIPT_OVERAPPLIED', collectionId: r.id, receiptNo: r.receiptNo, amount: Number(r.amount), applied: fromFils(applied) });
  }
  const cns = await prisma.creditNote.findMany({ where: { status: 'Approved', ...scope }, include: { allocations: { where: { reversedAt: null } } } });
  for (const n of cns) {
    const applied = n.allocations.reduce((s, a) => s + toFils(a.amount), 0);
    if (applied > toFils(n.totalIncVat)) violations.push({ type: 'CREDIT_NOTE_OVERAPPLIED', creditNoteId: n.id, number: n.number, total: Number(n.totalIncVat), applied: fromFils(applied) });
  }
  const dns = await prisma.debitNote.findMany({ where: { status: 'Approved', ...scope }, include: { allocations: { where: { reversedAt: null } } } });
  for (const n of dns) {
    const applied = n.allocations.reduce((s, a) => s + toFils(a.amount), 0);
    if (applied > toFils(n.totalIncVat)) violations.push({ type: 'DEBIT_NOTE_OVERAPPLIED', debitNoteId: n.id, number: n.number, total: Number(n.totalIncVat), applied: fromFils(applied) });
  }
  return { ok: violations.length === 0, checkedInvoices: invoices.length, violations };
}

/**
 * Set-based financial consistency check (M4): the database does the grouping and comparison; only violations are
 * returned (capped by `limit` per check, exact totals in `violationTotals`). Authoritative data only, no cached balances.
 * `reconcileCustomersReference` is the original in-memory algorithm, kept for equivalence testing.
 */
async function reconcileCustomers(customerId, prisma = db.prisma, { limit = 200 } = {}) {
  const lim = Math.min(Math.max(parseInt(limit, 10) || 200, 1), 5000);
  const invScope = customerId ? Prisma.sql`AND i.order_id IN (SELECT id FROM orders WHERE customer_id = ${customerId})` : Prisma.empty;
  const colScope = customerId ? Prisma.sql`AND c.customer_id = ${customerId}` : Prisma.empty;
  const cnScope = customerId ? Prisma.sql`AND n.customer_id = ${customerId}` : Prisma.empty;

  const [invRows, invCount, rcpRows, cnRows, dnRows] = await Promise.all([
    prisma.$queryRaw(Prisma.sql`
      WITH direct AS (SELECT invoice_id, SUM(amount) AS s FROM collections WHERE deleted_at IS NULL AND invoice_id IS NOT NULL GROUP BY 1),
           applied AS (SELECT invoice_id, SUM(amount) AS s FROM collection_allocations WHERE reversed_at IS NULL AND invoice_id IS NOT NULL GROUP BY 1),
           credited AS (SELECT invoice_id, SUM(amount) AS s FROM credit_note_allocations WHERE reversed_at IS NULL GROUP BY 1),
           inv AS (
             SELECT i.id, i.invoice_no, i.status::text AS status, i.grand_total,
                    COALESCE(d.s, 0) + COALESCE(a.s, 0) + COALESCE(c.s, 0) AS paid
               FROM invoices i
               LEFT JOIN direct d ON d.invoice_id = i.id LEFT JOIN applied a ON a.invoice_id = i.id LEFT JOIN credited c ON c.invoice_id = i.id
              WHERE i.deleted_at IS NULL ${invScope}
           )
      SELECT id, invoice_no, status, grand_total, paid,
             CASE WHEN paid <= 0 THEN 'OPEN' WHEN paid >= grand_total THEN 'PAID' ELSE 'PARTIALLY_PAID' END AS expected,
             COUNT(*) OVER () AS total_rows
        FROM inv
       WHERE paid > grand_total OR (status <> 'CANCELLED' AND status <> CASE WHEN paid <= 0 THEN 'OPEN' WHEN paid >= grand_total THEN 'PAID' ELSE 'PARTIALLY_PAID' END)
       ORDER BY invoice_no LIMIT ${lim}`),
    prisma.$queryRaw(Prisma.sql`SELECT COUNT(*)::int AS n FROM invoices i WHERE i.deleted_at IS NULL ${invScope}`),
    prisma.$queryRaw(Prisma.sql`
      SELECT c.id, c.receipt_no, c.amount, x.applied FROM collections c
        JOIN (SELECT collection_id, SUM(amount) AS applied FROM collection_allocations WHERE reversed_at IS NULL GROUP BY 1) x ON x.collection_id = c.id
       WHERE c.deleted_at IS NULL AND c.invoice_id IS NULL AND x.applied > c.amount ${colScope} ORDER BY c.receipt_no LIMIT ${lim}`),
    prisma.$queryRaw(Prisma.sql`
      SELECT n.id, n.number, n.total_inc_vat AS total, x.applied FROM credit_notes n
        JOIN (SELECT credit_note_id, SUM(amount) AS applied FROM credit_note_allocations WHERE reversed_at IS NULL GROUP BY 1) x ON x.credit_note_id = n.id
       WHERE n.status = 'Approved' AND x.applied > n.total_inc_vat ${cnScope} ORDER BY n.number LIMIT ${lim}`),
    prisma.$queryRaw(Prisma.sql`
      SELECT n.id, n.number, n.total_inc_vat AS total, x.applied FROM debit_notes n
        JOIN (SELECT debit_note_id, SUM(amount) AS applied FROM collection_allocations WHERE reversed_at IS NULL AND debit_note_id IS NOT NULL GROUP BY 1) x ON x.debit_note_id = n.id
       WHERE n.status = 'Approved' AND x.applied > n.total_inc_vat ${cnScope} ORDER BY n.number LIMIT ${lim}`)
  ]);

  const num = (v) => Number(v);
  const violations = [];
  for (const r of invRows) {
    if (num(r.paid) > num(r.grand_total)) violations.push({ type: 'INVOICE_OVERSETTLED', invoiceId: r.id, invoiceNo: r.invoice_no, total: num(r.grand_total), settled: num(r.paid) });
    if (r.status !== 'CANCELLED' && r.status !== r.expected) violations.push({ type: 'INVOICE_STATUS_MISMATCH', invoiceId: r.id, invoiceNo: r.invoice_no, status: r.status, expected: r.expected });
  }
  for (const r of rcpRows) violations.push({ type: 'RECEIPT_OVERAPPLIED', collectionId: r.id, receiptNo: r.receipt_no, amount: num(r.amount), applied: num(r.applied) });
  for (const r of cnRows) violations.push({ type: 'CREDIT_NOTE_OVERAPPLIED', creditNoteId: r.id, number: r.number, total: num(r.total), applied: num(r.applied) });
  for (const r of dnRows) violations.push({ type: 'DEBIT_NOTE_OVERAPPLIED', debitNoteId: r.id, number: r.number, total: num(r.total), applied: num(r.applied) });
  const invoiceViolationRows = invRows.length ? Number(invRows[0].total_rows) : 0;
  return {
    ok: violations.length === 0,
    checkedInvoices: invCount[0].n,
    violations,
    truncated: invoiceViolationRows > invRows.length || rcpRows.length === lim || cnRows.length === lim || dnRows.length === lim,
    invoiceViolationInvoices: invoiceViolationRows
  };
}

module.exports = {
  ReceivablesError,
  toFils,
  fromFils,
  invoicePaid,
  invoicePaidFils,
  invoiceOutstanding,
  PAID_INCLUDE,
  planAllocation,
  statusFor,
  refreshInvoiceStatus,
  getCustomerBalance,
  getCustomerStatement,
  getOutstandingByCustomer,
  reconcileCustomers,
  reconcileCustomersReference
};
