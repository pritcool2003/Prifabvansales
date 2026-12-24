/**
 * ERP inbound import (essential gap, 2026-12-24; SalesWorx lists ERP connectors for SAP, NetSuite, Dynamics 365 and Tally).
 * One generic, connector-neutral API: the ERP side (or a middleware job) posts customers, products and customer prices as JSON.
 * Records are matched by the ERP code first, then by VanSales' own code (customer code / item code):
 *   - match found      -> the listed fields are updated (UPDATE), or nothing changes (UNCHANGED)
 *   - no match         -> a new record is created (CREATE)
 *   - invalid record   -> ERROR with the reason; the other records are still processed
 * Only the fields named below are written; nothing else in VanSales is touched. dryRun=true validates and reports without writing.
 * Imports never raise outbox events, so data that came from the ERP is not sent back to it.
 */
const db = require('../database');
const auditService = require('./auditService');

class ErpImportError extends Error {
  constructor(message, statusCode = 400, code = 'ERP_IMPORT_ERROR') { super(message); this.statusCode = statusCode; this.code = code; }
}

const MAX_RECORDS = 5000;
const VAT_CLASSES = ['STANDARD5', 'ZERO', 'EXEMPT'];
const str = (v, max = 200) => (v === undefined ? undefined : v === null ? null : String(v).trim().slice(0, max) || null);
const money = (v) => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (v === null || v === '' || !Number.isFinite(n) || n < 0 || n > 1e8) throw new Error('must be an amount of 0 or more');
  return Math.round(n * 100) / 100;
};
const coord = (v, lim) => {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || Math.abs(n) > lim) throw new Error('is not a valid coordinate');
  return n;
};
const dateOf = (v, label) => {
  if (v === undefined || v === null || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new Error(`${label} is not a valid date`);
  return d;
};
const same = (a, b) => {
  if (a === null || a === undefined) return b === null || b === undefined;
  if (typeof a === 'object' && typeof a.toString === 'function' && !(a instanceof Date)) return Number(a.toString()) === Number(b);
  if (a instanceof Date) return b instanceof Date && a.getTime() === b.getTime();
  return typeof b === 'number' ? Number(a) === b : a === b;
};

function customerFields(r) {
  const out = {};
  const set = (k, v) => { if (v !== undefined) out[k] = v; };
  set('name', str(r.name)); set('phone', str(r.phone, 40)); set('email', str(r.email, 200)); set('address', str(r.address, 500));
  set('city', str(r.city, 100)); set('emirate', str(r.emirate, 50) || undefined); set('trn', str(r.trn, 20)); set('customerGroup', str(r.customerGroup, 100));
  set('customerType', str(r.customerType, 50)); set('grandChannel', str(r.channel, 100));
  try { set('creditLimit', money(r.creditLimit)); } catch (e) { throw new Error(`creditLimit ${e.message}`); }
  if (r.creditDays !== undefined) {
    const n = Number(r.creditDays);
    if (!Number.isInteger(n) || n < 0 || n > 365) throw new Error('creditDays must be a whole number from 0 to 365');
    out.creditDays = n;
  }
  try { set('latitude', coord(r.latitude, 90)); set('longitude', coord(r.longitude, 180)); } catch (e) { throw new Error(`latitude/longitude ${e.message}`); }
  if (r.status !== undefined) {
    const s = String(r.status).toLowerCase();
    if (!['active', 'inactive'].includes(s)) throw new Error('status must be active or inactive');
    out.status = s;
  }
  return out;
}

function productFields(r, categoriesByName) {
  const out = {};
  const set = (k, v) => { if (v !== undefined) out[k] = v; };
  set('name', str(r.name)); set('description', str(r.description, 1000)); set('barcode', str(r.barcode, 64)); set('sku', str(r.sku, 64));
  set('itemGroup', str(r.itemGroup, 100));
  try { set('price', money(r.price)); set('cost', money(r.cost)); } catch (e) { throw new Error(`price/cost ${e.message}`); }
  if (r.vatClass !== undefined) {
    const v = String(r.vatClass).toUpperCase();
    if (!VAT_CLASSES.includes(v)) throw new Error(`vatClass must be one of ${VAT_CLASSES.join(', ')}`);
    out.vatClass = v; out.vatPercentage = v === 'STANDARD5' ? 5 : 0;
  }
  if (r.categoryName !== undefined && r.categoryName !== null && r.categoryName !== '') {
    const c = categoriesByName.get(String(r.categoryName).trim().toLowerCase());
    if (!c) throw new Error(`category "${r.categoryName}" does not exist in VanSales`);
    out.categoryId = c;
  }
  if (r.status !== undefined) {
    const s = String(r.status).toLowerCase();
    if (!['active', 'inactive'].includes(s)) throw new Error('status must be active or inactive');
    out.status = s;
  }
  return out;
}

async function findBy(model, erpCode, ownCodeField, ownCode, tx) {
  if (erpCode) {
    const hits = await tx[model].findMany({ where: { erpCode, deletedAt: null }, take: 2 });
    if (hits.length > 1) throw new Error(`ERP code ${erpCode} matches more than one ${model}`);
    if (hits.length) return hits[0];
  }
  if (ownCode) return tx[model].findFirst({ where: { [ownCodeField]: ownCode } });
  return null;
}

async function importCustomer(r, tx, dryRun) {
  const erpCode = str(r.erpCode, 64); const customerCode = str(r.customerCode, 64);
  if (!erpCode && !customerCode) throw new Error('erpCode or customerCode is required');
  const fields = customerFields(r);
  const existing = await findBy('customer', erpCode, 'customerCode', customerCode, tx);
  if (existing && existing.deletedAt) throw new Error('the matching customer is deleted in VanSales');
  if (!existing) {
    if (!fields.name) throw new Error('name is required for a new customer');
    if (customerCode && (await tx.customer.findFirst({ where: { customerCode }, select: { id: true } }))) throw new Error(`customerCode ${customerCode} is already used`);
    const data = { ...fields, erpCode, customerCode: customerCode || erpCode };
    if (!dryRun) {
      if (await tx.customer.findFirst({ where: { customerCode: data.customerCode }, select: { id: true } })) throw new Error(`customerCode ${data.customerCode} is already used`);
      const row = await tx.customer.create({ data });
      return { action: 'CREATE', id: row.id };
    }
    return { action: 'CREATE' };
  }
  const changes = Object.fromEntries(Object.entries({ ...fields, ...(erpCode && !existing.erpCode ? { erpCode } : {}) }).filter(([k, v]) => !same(existing[k], v)));
  if (!Object.keys(changes).length) return { action: 'UNCHANGED', id: existing.id };
  if (!dryRun) await tx.customer.update({ where: { id: existing.id }, data: changes });
  return { action: 'UPDATE', id: existing.id, fields: Object.keys(changes) };
}

async function importProduct(r, tx, dryRun, categoriesByName) {
  const erpCode = str(r.erpCode, 64); const itemCode = str(r.itemCode, 64);
  if (!erpCode && !itemCode) throw new Error('erpCode or itemCode is required');
  const fields = productFields(r, categoriesByName);
  const existing = await findBy('product', erpCode, 'itemCode', itemCode, tx);
  if (existing && existing.deletedAt) throw new Error('the matching product is deleted in VanSales');
  if (!existing) {
    if (!fields.name) throw new Error('name is required for a new product');
    if (fields.price === undefined) throw new Error('price is required for a new product');
    const code = itemCode || erpCode;
    if (await tx.product.findFirst({ where: { itemCode: code }, select: { id: true } })) throw new Error(`itemCode ${code} is already used`);
    if (!dryRun) { const row = await tx.product.create({ data: { ...fields, erpCode, itemCode: code } }); return { action: 'CREATE', id: row.id }; }
    return { action: 'CREATE' };
  }
  const changes = Object.fromEntries(Object.entries({ ...fields, ...(erpCode && !existing.erpCode ? { erpCode } : {}) }).filter(([k, v]) => !same(existing[k], v)));
  if (!Object.keys(changes).length) return { action: 'UNCHANGED', id: existing.id };
  if (!dryRun) await tx.product.update({ where: { id: existing.id }, data: changes });
  return { action: 'UPDATE', id: existing.id, fields: Object.keys(changes) };
}

async function importPrice(r, tx, dryRun) {
  const customer = await findBy('customer', str(r.customerErpCode, 64), 'customerCode', str(r.customerCode, 64), tx);
  if (!customer || customer.deletedAt) throw new Error('customer not found (customerErpCode / customerCode)');
  const product = await findBy('product', str(r.productErpCode, 64), 'itemCode', str(r.itemCode, 64), tx);
  if (!product || product.deletedAt) throw new Error('product not found (productErpCode / itemCode)');
  let price;
  try { price = money(r.price); } catch (e) { throw new Error(`price ${e.message}`); }
  if (price === undefined || !(price > 0)) throw new Error('price must be more than 0');
  const today = new Date(new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10) + 'T00:00:00+04:00');
  const effectiveDate = dateOf(r.effectiveDate, 'effectiveDate') || today;
  const expiryDate = dateOf(r.expiryDate, 'expiryDate');
  if (expiryDate && expiryDate < effectiveDate) throw new Error('expiryDate is before effectiveDate');
  const existing = await tx.customerPricing.findFirst({ where: { customerId: customer.id, productId: product.id, effectiveDate, isActive: true } });
  if (existing) {
    if (Number(existing.specialPrice) === price && same(existing.expiryDate, expiryDate)) return { action: 'UNCHANGED', id: existing.id };
    if (!dryRun) await tx.customerPricing.update({ where: { id: existing.id }, data: { specialPrice: price, expiryDate } });
    return { action: 'UPDATE', id: existing.id, fields: ['specialPrice', 'expiryDate'] };
  }
  if (!dryRun) {
    const row = await tx.customerPricing.create({ data: { customerId: customer.id, productId: product.id, specialPrice: price, effectiveDate, expiryDate, isActive: true } });
    return { action: 'CREATE', id: row.id };
  }
  return { action: 'CREATE' };
}

const ENTITIES = { customers: importCustomer, products: importProduct, prices: importPrice };

async function importRecords(entity, records, { dryRun = false, user, source } = {}) {
  const fn = ENTITIES[entity];
  if (!fn) throw new ErpImportError(`entity must be one of ${Object.keys(ENTITIES).join(', ')}`, 400, 'INVALID_ENTITY');
  if (!Array.isArray(records) || !records.length) throw new ErpImportError('records must be a non-empty array', 400, 'INVALID_RECORDS');
  if (records.length > MAX_RECORDS) throw new ErpImportError(`At most ${MAX_RECORDS} records per call`, 413, 'TOO_MANY_RECORDS');
  const categoriesByName = entity === 'products'
    ? new Map((await db.prisma.category.findMany({ select: { id: true, name: true } })).map((c) => [c.name.trim().toLowerCase(), c.id])) : null;
  const results = [];
  for (let i = 0; i < records.length; i += 1) {
    const r = records[i];
    const key = r && (r.erpCode || r.customerCode || r.itemCode || [r.customerErpCode || r.customerCode, r.productErpCode || r.itemCode].filter(Boolean).join('/')) || null;
    if (!r || typeof r !== 'object' || Array.isArray(r)) { results.push({ index: i, key, action: 'ERROR', error: 'record must be an object' }); continue; }
    try {
      // each record in its own transaction: one bad record never undoes the others
      const out = await db.prisma.$transaction((tx) => fn(r, tx, dryRun, categoriesByName));
      results.push({ index: i, key, ...out });
    } catch (e) {
      results.push({ index: i, key, action: 'ERROR', error: e.code === 'P2002' ? 'a unique code is already used' : e.message });
    }
  }
  const summary = { entity, dryRun: Boolean(dryRun), total: records.length };
  for (const a of ['CREATE', 'UPDATE', 'UNCHANGED', 'ERROR']) summary[a.toLowerCase()] = results.filter((x) => x.action === a).length;
  if (!dryRun) {
    await auditService.record({ actor: user, entity: 'ErpImport', entityId: entity, action: 'ERP_IMPORT', details: { ...summary, source: source || null } }).catch(() => undefined);
  }
  return { summary, results };
}

module.exports = { ErpImportError, MAX_RECORDS, importRecords };
