// Cross-checks the SQL receivables reconciliation against the original in-memory algorithm. Scratch DBs only.
const db = require('../database');
const r = require('../services/receivables');
const key = (v) => `${v.type}|${v.invoiceId || v.collectionId || v.creditNoteId || v.debitNoteId}`;
(async () => {
  let t = Date.now(); const sql = await r.reconcileCustomers(undefined, db.prisma, { limit: 5000 }); const msSql = Date.now() - t;
  t = Date.now(); const ref = await r.reconcileCustomersReference(); const msRef = Date.now() - t;
  const a = new Set(sql.violations.map(key)); const b = new Set(ref.violations.map(key));
  console.log(JSON.stringify({ sqlViolations: sql.violations.length, refViolations: ref.violations.length, identical: a.size === b.size && [...a].every((k) => b.has(k)), sqlSubsetOfRef: [...a].every((k) => b.has(k)), sqlInvoiceRowsTotal: sql.invoiceViolationInvoices, refInvoiceRows: new Set(ref.violations.filter((v) => v.invoiceId).map((v) => v.invoiceId)).size, truncated: sql.truncated, checked: [sql.checkedInvoices, ref.checkedInvoices], msSql, msRef }));
  process.exit(0);
})();
