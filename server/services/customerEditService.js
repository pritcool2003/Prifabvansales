/**
 * Who may change what on an existing customer (security review 2026-12-25).
 *   Office (ADMIN, ACCOUNTANT): every descriptive, tax and credit field.
 *   SALESMAN: contact details and addresses only. Credit terms, status, territory, tax identity and the shop's GPS position
 *   are controls on the salesman himself (credit limit, geofence), so he may only fill in a TRN or a position that is still empty.
 * Never here: currentBalance (ledger), notifyOptIn (consent route), deletedAt, ids.
 */
const { pickFields } = require('../middleware/pickFields');

const CONTACT = ['firstName', 'lastName', 'name', 'email', 'phone', 'profileImageUrl', 'officeAddress', 'homeAddress', 'address', 'city', 'state', 'postalCode', 'bilingualNameAr'];
const FILL_IF_EMPTY = ['trn', 'trnName', 'latitude', 'longitude'];
const OFFICE = [...CONTACT, ...FILL_IF_EMPTY, 'country', 'region', 'emirate', 'geofenceRadius', 'erpCode', 'customerGroup', 'customerCategory', 'customerType',
  'grandChannel', 'parentChannel', 'salesOrganization', 'vatTreatment', 'withVat', 'rebate', 'creditLimit', 'creditDays', 'shipToParty', 'soldToParty',
  'payer', 'billToParty', 'status', 'isBlocked', 'expiryDate', 'territoryId'];
const NUMERIC = { creditLimit: [0, 99999999], creditDays: [0, 3650], rebate: [0, 99999999], geofenceRadius: [10, 100000], latitude: [-90, 90], longitude: [-180, 180] };

class CustomerEditError extends Error {
  constructor(message, statusCode, code, details) { super(message); this.statusCode = statusCode; this.code = code; this.details = details; }
}
const empty = (v) => v === null || v === undefined || v === '';
const same = (a, b) => {
  if (empty(a) && empty(b)) return true;
  if (empty(a) || empty(b)) return false;
  if (b instanceof Date) return new Date(a).getTime() === b.getTime();
  if (typeof b === 'boolean') return a === b;
  if (typeof b === 'number' || typeof b === 'object') return Number(a) === Number(b);
  return String(a) === String(b);
};

/** Returns the data to write. Throws 400 for bad values and 403 when a salesman changes a field that is not his. */
function customerChanges(existing, body, role) {
  const data = pickFields(body, OFFICE);
  for (const [k, [min, max]] of Object.entries(NUMERIC)) {
    if (data[k] === undefined) continue;
    if (empty(data[k])) { if (k === 'latitude' || k === 'longitude') { data[k] = null; continue; } delete data[k]; continue; }
    const n = Number(data[k]);
    if (!Number.isFinite(n) || n < min || n > max) throw new CustomerEditError(`${k} must be a number from ${min} to ${max}`, 400, 'INVALID_FIELD');
    data[k] = k === 'creditDays' || k === 'geofenceRadius' ? Math.round(n) : n;
  }
  if (data.name !== undefined && !String(data.name || '').trim()) throw new CustomerEditError('Customer name is required', 400, 'INVALID_FIELD');
  // Printed on tax invoices. An old value that is wrong does not block other changes, but a new one must be valid.
  if (!empty(data.trn)) data.trn = String(data.trn).trim();
  if (!empty(data.trn) && !same(data.trn, existing.trn) && !/^1\d{14}$/.test(data.trn)) throw new CustomerEditError('TRN must be 15 digits starting with 1', 400, 'INVALID_TRN');
  for (const k of ['isBlocked', 'withVat']) if (data[k] !== undefined && typeof data[k] !== 'boolean') throw new CustomerEditError(`${k} must be true or false`, 400, 'INVALID_FIELD');
  if (data.expiryDate) { const d = new Date(data.expiryDate); if (Number.isNaN(d.getTime())) throw new CustomerEditError('expiryDate is not a date', 400, 'INVALID_FIELD'); data.expiryDate = d; }
  if (data.territoryId === '') data.territoryId = null;
  if (role !== 'SALESMAN') return data;

  const refused = [];
  for (const k of Object.keys(data)) {
    if (CONTACT.includes(k)) continue;
    if (same(data[k], existing[k])) { delete data[k]; continue; } // an unchanged value sent back by a form is fine
    if (FILL_IF_EMPTY.includes(k) && empty(existing[k])) continue;
    refused.push(k);
  }
  if (refused.length) throw new CustomerEditError(`Only the office can change: ${refused.join(', ')}`, 403, 'OFFICE_FIELDS', { fields: refused });
  return data;
}
module.exports = { customerChanges, CustomerEditError };
