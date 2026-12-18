#!/usr/bin/env node
/**
 * READ-ONLY inspection of orphaned stock_reconciliation_items (M4.2.2). Never writes.
 *
 *   INSPECT_DATABASE_URL=postgresql://reader@host:port/db  node scripts/inspect-reconciliation-orphans.js [--allow-writable-role]
 *   (password via PGPASSFILE / pgpass.conf / PGPASSWORD; nothing is printed that contains a credential or a connection string)
 *
 * Guards:
 *   - the session is forced read-only (default_transaction_read_only=on) and everything runs inside BEGIN READ ONLY;
 *   - the script verifies `transaction_read_only = on` and refuses to continue otherwise;
 *   - it reports whether the ROLE itself could write (table privileges, superuser). A role that can write is refused unless
 *     --allow-writable-role is given deliberately; the read-only session still prevents any change.
 * Output: JSON (database identity without credentials, counts, parent state evidence, dependencies).
 */
const { Client } = require('pg');
const raw = process.env.INSPECT_DATABASE_URL;
if (!raw) { console.error('INSPECT_DATABASE_URL is required'); process.exit(2); }
const u = new URL(raw);
const cfg = { host: u.hostname, port: Number(u.port || 5432), database: decodeURIComponent(u.pathname.replace(/^\//, '')), user: decodeURIComponent(u.username), options: '-c default_transaction_read_only=on -c statement_timeout=60000' };
if (u.password) cfg.password = decodeURIComponent(u.password);
if (u.searchParams.get('sslmode') && u.searchParams.get('sslmode') !== 'disable') cfg.ssl = { rejectUnauthorized: false };

(async () => {
  const c = new Client(cfg);
  await c.connect();
  const q = async (sql, p) => (await c.query(sql, p)).rows;
  const out = {};
  try {
    await c.query('BEGIN READ ONLY');
    const ro = (await q('show transaction_read_only'))[0].transaction_read_only;
    if (ro !== 'on') throw new Error('session is not read-only; aborting');
    out.readOnlySession = true;

    const id = (await q(`select current_database() as database, current_user as role, inet_server_addr()::text as server_addr, inet_server_port() as port,
                         current_setting('server_version') as server_version, (select system_identifier::text from pg_control_system()) as system_identifier,
                         (select pg_postmaster_start_time()) as postmaster_started, (select pg_database_size(current_database())) as db_size_bytes`))[0];
    out.identity = { ...id, requestedHost: cfg.host, requestedPort: cfg.port };

    const priv = (await q(`select rolsuper, rolcreatedb, rolcreaterole,
        has_table_privilege(current_user,'public.stock_reconciliation_items','INSERT,UPDATE,DELETE') as can_write_items,
        has_table_privilege(current_user,'public.stock_reconciliations','INSERT,UPDATE,DELETE') as can_write_reconciliations,
        has_table_privilege(current_user,'public.orders','INSERT,UPDATE,DELETE') as can_write_orders from pg_roles where rolname = current_user`))[0];
    out.roleCanWrite = !!(priv.rolsuper || priv.can_write_items || priv.can_write_reconciliations || priv.can_write_orders);
    out.rolePrivileges = priv;
    if (out.roleCanWrite && !process.argv.includes('--allow-writable-role')) throw new Error('the connecting role has write privileges; use a read-only role (or pass --allow-writable-role knowing the session itself is read-only)');

    out.tables = (await q(`select (select count(*)::int from stock_reconciliations) as reconciliations, (select count(*)::int from stock_reconciliation_items) as items`))[0];
    out.parentStates = await q(`select r.status, count(*)::int as reconciliations, coalesce(sum(x.n),0)::int as items
                                from stock_reconciliations r left join lateral (select count(*) n from stock_reconciliation_items i where i.reconciliation_id = r.id) x on true group by 1 order by 1`);
    out.parentsWithoutItems = (await q(`select count(*)::int as n from stock_reconciliations r where not exists (select 1 from stock_reconciliation_items i where i.reconciliation_id = r.id)`))[0].n;

    out.constraint = await q(`select conname, confdeltype::text as on_delete, confupdtype::text as on_update, convalidated as validated from pg_constraint
                              where conrelid = 'public.stock_reconciliation_items'::regclass and contype = 'f'`);
    out.migrationApplied = (await q(`select count(*)::int as n from _prisma_migrations where migration_name = '20261107140000_reconciliation_items_fk' and finished_at is not null`))[0].n === 1;

    const has = async (t, col) => (await q(`select count(*)::int n from information_schema.columns where table_schema='public' and table_name=$1 and column_name=$2`, [t, col]))[0].n === 1;
    const settlementLink = await has('end_of_day_settlements', 'stock_reconciliation_id');
    const ledgerOk = (await q(`select to_regclass('public.stock_ledger') is not null as ok`))[0].ok;
    const auditOk = (await q(`select to_regclass('public.audit_log') is not null as ok`))[0].ok;
    out.schemaGaps = { settlementsHaveStockReconciliationId: settlementLink, stockLedgerTable: ledgerOk, auditLogTable: auditOk };
    const orphanBase = `from stock_reconciliation_items i left join stock_reconciliations r on r.id = i.reconciliation_id where r.id is null`;
    out.orphans = (await q(`select count(*)::int as items, count(distinct i.reconciliation_id)::int as missing_parents, count(distinct i.product_id)::int as products,
                            coalesce(sum(abs(i.variance)),0)::int as abs_variance_units ${orphanBase}`))[0];
    out.orphanRowsByMissingParent = await q(`select i.reconciliation_id as missing_parent_id, count(*)::int as items, sum(i.variance)::int as net_variance_units, sum(abs(i.variance))::int as abs_variance_units
                                             ${orphanBase} group by 1 order by 2 desc limit 200`);

    // The parent row is gone, so "pending or approved" must be inferred from what the parent left behind.
    out.evidencePerMissingParent = await q(`
      with m as (select distinct i.reconciliation_id id ${orphanBase})
      select m.id as missing_parent_id,
        ${auditOk ? `(select string_agg(a.action, ' > ' order by a.ts) from audit_log a where a.entity = 'StockReconciliation' and a.entity_id = m.id)` : 'null::text'} as audit_trail,
        ${ledgerOk ? `(select count(*)::int from stock_ledger l where l.reference_type = 'RECONCILIATION' and l.reference_id = m.id)` : '0'} as ledger_adjustments_posted,
        ${settlementLink ? `(select count(*)::int from end_of_day_settlements s where s.stock_reconciliation_id = m.id)` : '0'} as settlements_pointing_at_it
      from m order by 1 limit 200`);
    out.inferredState = { approvedBeforeLoss: 0, pendingOrRejectedOrUnknown: 0 };
    for (const e of out.evidencePerMissingParent) {
      if (e.ledger_adjustments_posted > 0 || /APPROVED/.test(e.audit_trail || '')) out.inferredState.approvedBeforeLoss++; else out.inferredState.pendingOrRejectedOrUnknown++;
    }

    out.otherDependencies = {
      foreignKeysReferencingReconciliationTables: await q(`select conrelid::regclass::text as table_name, conname, confrelid::regclass::text as references_table from pg_constraint
        where contype='f' and confrelid in ('public.stock_reconciliations'::regclass,'public.stock_reconciliation_items'::regclass) order by 1`),
      triggersOnTheseTables: (await q(`select count(*)::int as n from pg_trigger where tgrelid in ('public.stock_reconciliations'::regclass,'public.stock_reconciliation_items'::regclass) and not tgisinternal`))[0].n,
      orphanProductsMissingFromCatalogue: (await q(`select count(*)::int as n ${orphanBase} and not exists (select 1 from products p where p.id = i.product_id)`))[0].n,
      settlementsWithMissingReconciliation: settlementLink ? (await q(`select count(*)::int as n from end_of_day_settlements s where s.stock_reconciliation_id is not null and not exists (select 1 from stock_reconciliations r where r.id = s.stock_reconciliation_id)`))[0].n : 'n/a (column missing)',
    };
    out.lockActivityNow = (await q(`select count(*)::int as n from pg_stat_activity where datname = current_database() and state <> 'idle' and pid <> pg_backend_pid()`))[0].n;
    await c.query('ROLLBACK');
  } catch (e) {
    out.error = e.message;
    try { await c.query('ROLLBACK'); } catch { /* ignore */ }
    process.exitCode = 1;
  } finally { await c.end(); }
  console.log(JSON.stringify(out, null, 2));
})();
