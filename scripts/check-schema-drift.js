#!/usr/bin/env node
/**
 * Schema drift check: compares the Prisma data model (schema.prisma, via the generated client's DMMF) with the live
 * PostgreSQL catalog of DATABASE_URL. Read-only. Reports:
 *   - models whose table is missing, columns missing / extra, nullability mismatches
 *   - enums missing or with different values
 *   - @@unique / @unique constraints with no matching unique index
 *   - @@index definitions with no matching index
 *   - relations (@relation fields) with no matching foreign key
 *
 *   DATABASE_URL=postgresql://... node scripts/check-schema-drift.js [--json]
 *
 * Exit code 0 = no drift, 1 = drift found, 2 = usage / connection error.
 * Complements `prisma migrate status` (history) and `prisma migrate diff` (needs the schema engine).
 */
const { Client } = require('pg');

async function main() {
  if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is required'); process.exit(2); }
  // Full DMMF from the schema itself (the generated client only carries a reduced runtime model).
  const fs = require('fs');
  const path = require('path');
  const schemaPath = process.env.PRISMA_SCHEMA || path.join(__dirname, '..', 'prisma', 'schema.prisma');
  const wasm = require('@prisma/prisma-schema-wasm');
  const dm = JSON.parse(wasm.get_dmmf(JSON.stringify({ prismaSchema: [['schema.prisma', fs.readFileSync(schemaPath, 'utf8')]], noColor: true }))).datamodel;
  const u = new URL(process.env.DATABASE_URL);
  const schema = u.searchParams.get('schema') || 'public';
  ['schema', 'pgbouncer', 'connection_limit', 'pool_timeout'].forEach((k) => u.searchParams.delete(k));
  const db = new Client({ connectionString: u.toString() });
  await db.connect();
  const q = async (sql, p = []) => (await db.query(sql, p)).rows;

  const cols = await q(`select table_name, column_name, is_nullable from information_schema.columns where table_schema=$1`, [schema]);
  const tables = new Map();
  for (const c of cols) {
    if (!tables.has(c.table_name)) tables.set(c.table_name, new Map());
    tables.get(c.table_name).set(c.column_name, c.is_nullable === 'YES');
  }
  const enumRows = await q(`select t.typname, e.enumlabel from pg_type t join pg_enum e on e.enumtypid=t.oid join pg_namespace n on n.oid=t.typnamespace where n.nspname=$1 order by e.enumsortorder`, [schema]);
  const enums = new Map();
  for (const r of enumRows) { if (!enums.has(r.typname)) enums.set(r.typname, []); enums.get(r.typname).push(r.enumlabel); }
  const idxRows = await q(`select t.relname tbl, i.relname idx, ix.indisunique uniq, array(select a.attname from unnest(ix.indkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid=t.oid and a.attnum=k.attnum order by k.ord)::text[] cols
    from pg_index ix join pg_class t on t.oid=ix.indrelid join pg_class i on i.oid=ix.indexrelid join pg_namespace n on n.oid=t.relnamespace where n.nspname=$1`, [schema]);
  const fkRows = await q(`select c.conrelid::regclass::text tbl, array(select a.attname from unnest(c.conkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid=c.conrelid and a.attnum=k.attnum order by k.ord)::text[] cols, c.confrelid::regclass::text ref, c.convalidated validated, c.conname
    from pg_constraint c join pg_namespace n on n.oid=c.connamespace where c.contype='f' and n.nspname=$1`, [schema]);
  await db.end();

  const strip = (t) => t.replace(/^"?public"?\./, '').replace(/"/g, '');
  const issues = [];
  const add = (kind, model, detail) => issues.push({ kind, model, detail });
  const modelTables = new Set();

  for (const e of dm.enums) {
    const name = e.dbName || e.name;
    const have = enums.get(name);
    const want = e.values.map((v) => v.dbName || v.name);
    if (!have) add('enum-missing', e.name, name);
    else {
      const miss = want.filter((v) => !have.includes(v));
      const extra = have.filter((v) => !want.includes(v));
      if (miss.length) add('enum-values-missing', e.name, miss.join(','));
      if (extra.length) add('enum-values-extra', e.name, extra.join(','));
    }
  }

  const byName = new Map(dm.models.map((m) => [m.name, m]));
  const colOf = (m, f) => { const fld = m.fields.find((x) => x.name === f); return fld ? (fld.dbName || fld.name) : f; };
  for (const m of dm.models) {
    const table = m.dbName || m.name;
    modelTables.add(table);
    const t = tables.get(table);
    if (!t) { add('table-missing', m.name, table); continue; }
    const wantCols = new Set();
    for (const f of m.fields) {
      if (f.kind === 'object') continue;
      const col = f.dbName || f.name;
      wantCols.add(col);
      if (!t.has(col)) { add('column-missing', m.name, `${table}.${col}`); continue; }
      const nullable = t.get(col);
      const wantNullable = !f.isRequired || f.isList;
      if (!f.isList && nullable !== wantNullable) add('nullability', m.name, `${table}.${col} db=${nullable ? 'NULL' : 'NOT NULL'} schema=${wantNullable ? 'NULL' : 'NOT NULL'}`);
    }
    for (const c of t.keys()) if (!wantCols.has(c)) add('column-extra', m.name, `${table}.${c}`);

    const idx = idxRows.filter((r) => r.tbl === table);
    const hasIdx = (columns, unique) => idx.some((r) => (!unique || r.uniq) && r.cols.length === columns.length && r.cols.every((c, i) => c === columns[i]));
    for (const ix of dm.indexes.filter((x) => x.model === m.name && (x.type === 'unique' || x.type === 'id'))) {
      const cs = ix.fields.map((f) => colOf(m, f.name));
      if (!hasIdx(cs, true)) add(ix.type === 'id' ? 'pk-missing' : 'unique-missing', m.name, `${table}(${cs.join(',')})`);
    }

    for (const f of m.fields) {
      if (f.kind !== 'object' || !f.relationFromFields || !f.relationFromFields.length) continue;
      const cs = f.relationFromFields.map((x) => colOf(m, x));
      const target = byName.get(f.type);
      const refTable = target ? (target.dbName || target.name) : f.type;
      const fk = fkRows.find((r) => strip(r.tbl) === table && strip(r.ref) === refTable && r.cols.length === cs.length && r.cols.every((c, i) => c === cs[i]));
      if (!fk) add('foreign-key-missing', m.name, `${table}(${cs.join(',')}) -> ${refTable}`);
      else if (!fk.validated) add('foreign-key-not-validated', m.name, `${fk.conname}`);
    }
  }
  // @@index lives in DMMF only as "indexes" (Prisma >= 5); compare when present.
  for (const ix of (dm.indexes || [])) {
    if (ix.type !== 'normal') continue;
    const m = byName.get(ix.model);
    if (!m) continue;
    const table = m.dbName || m.name;
    const cs = ix.fields.map((f) => colOf(m, f.name));
    if (!idxRows.some((r) => r.tbl === table && r.cols.length === cs.length && r.cols.every((c, i) => c === cs[i]))) add('index-missing', m.name, `${table}(${cs.join(',')})`);
  }
  for (const t of tables.keys()) if (!modelTables.has(t) && t !== '_prisma_migrations') add('table-unmodelled', '-', t);

  if (process.argv.includes('--json')) console.log(JSON.stringify(issues, null, 2));
  else {
    const counts = issues.reduce((a, i) => ((a[i.kind] = (a[i.kind] || 0) + 1), a), {});
    for (const i of issues) console.log(`${i.kind.padEnd(26)} ${i.model.padEnd(28)} ${i.detail}`);
    console.log(`\n${issues.length} drift item(s)`, counts);
  }
  process.exit(issues.length ? 1 : 0);
}
main().catch((e) => { console.error(e.message); process.exit(2); });
