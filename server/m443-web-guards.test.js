/**
 * M4.4.3 static guards for the web return / credit-note screens. STATIC: they read the source (like m421/m442) and prove what
 * the code contains, not what a browser shows (the Playwright specs in e2e/ do that). No database is needed.
 */
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const matrix = require('./services/permissionMatrix');

const ROOT = path.join(__dirname, '..');
const src = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const pages = {
  returnsList: strip(src('app', 'dashboard', 'returns', 'page.tsx')),
  returnDetail: strip(src('app', 'dashboard', 'returns', '[id]', 'page.tsx')),
  returnAdd: strip(src('app', 'dashboard', 'returns', 'add', 'page.tsx')),
  notesList: strip(src('app', 'dashboard', 'credit-notes', 'page.tsx')),
  noteDetail: strip(src('app', 'dashboard', 'credit-notes', '[id]', 'page.tsx')),
  actions: strip(src('components', 'credit-note-actions.tsx'))
};

test('role hints in lib/workflow-permissions.ts match the server (permission matrix and requireRole lists)', () => {
  const text = src('lib', 'workflow-permissions.ts');
  const list = (name) => JSON.parse(text.match(new RegExp(`${name} = (\\[[^\\]]*\\])`))[1].replace(/'/g, '"'));
  const P = matrix.PERMISSIONS;
  const rolesWith = (perm) => Object.values(matrix.ROLES).filter((r) => matrix.getPermissionsForRole(r).includes(perm)).sort();
  assert.deepEqual(list('RETURN_APPROVER_ROLES').sort(), rolesWith(P.RETURN_APPROVE), 'return:approve');
  // inspection needs stock:adjust AND the ability to open the return (return:view); WAREHOUSE has the first but not the second
  const inspectors = rolesWith(P.STOCK_ADJUST).filter((r) => matrix.getPermissionsForRole(r).includes(P.RETURN_VIEW)).sort();
  assert.deepEqual(list('RETURN_INSPECTOR_ROLES').sort(), inspectors, 'stock:adjust + return:view (decision B4: WAREHOUSE gains nothing)');
  const noteRoute = src('server', 'routes', 'creditNotes.js').replace(/\r/g, '');
  const m = noteRoute.match(/router\.put\('\/:id\/status', requireRole\((\[[^\]]*\])\)/) || src('routes', 'creditNotes.js').match(/router\.put\('\/:id\/status', requireRole\((\[[^\]]*\])\)/);
  assert.ok(m, 'status route found');
  assert.deepEqual(list('CREDIT_NOTE_MANAGER_ROLES').sort(), JSON.parse(m[1].replace(/'/g, '"')).sort(), 'PUT /credit-notes/:id/status roles');
});

test('the permission matrix itself is unchanged by M4.4.3 (WAREHOUSE has no return:view; inspection roles stay ADMIN/ACCOUNTANT)', () => {
  const P = matrix.PERMISSIONS; const has = (role, p) => matrix.getPermissionsForRole(role).includes(p);
  assert.equal(has('WAREHOUSE', P.RETURN_VIEW), false); assert.equal(has('WAREHOUSE', P.RETURN_APPROVE), false);
  assert.equal(has('SUPERVISOR', P.RETURN_APPROVE), false); assert.equal(has('AUDITOR', P.RETURN_APPROVE), false); assert.equal(has('SALESMAN', P.RETURN_APPROVE), false);
});

test('credit-note screens use the real server statuses and have no fake actions or dead links', () => {
  const all = pages.notesList + pages.noteDetail + pages.actions;
  for (const fake of ["'Issued'", "'Applied'", 'Apply Credit', 'applied to customer account', 'credit-notes/edit/', 'toast.success(`Credit ${', 'toast.success(`Credit note ${note.credit_note_number} cancelled']) assert.equal(all.includes(fake), false, `must not contain ${fake}`);
  const wf = src('lib', 'workflow-permissions.ts');
  assert.match(wf, /CREDIT_NOTE_STATUSES = \['Draft', 'Pending Approval', 'Approved', 'Rejected', 'Cancelled'\]/);
  // every router.push / href in the credit-note screens points at a page that exists
  const exists = (rel) => fs.existsSync(path.join(ROOT, 'app', ...rel.split('/'), 'page.tsx'));
  assert.ok(exists('dashboard/credit-notes') && exists('dashboard/credit-notes/[id]') && exists('dashboard/credit-notes/add') && exists('dashboard/returns/[id]') && exists('dashboard/receivables'));
  assert.equal(exists('dashboard/credit-notes/edit/[id]'), false, 'no edit page was ever added');
});

test('the only status-changing call for credit notes is in the shared actions component, and it goes through the API client', () => {
  assert.match(pages.actions, /apiClient\.updateCreditNoteStatus\(note\.id, status\)/);
  for (const [name, text] of Object.entries(pages)) if (name !== 'actions') assert.doesNotMatch(text, /updateCreditNoteStatus|credit-notes\/\$\{[^}]*\}\/status/, `${name} must not change a status itself`);
  assert.match(pages.actions, /busy\.current/, 'double-click guard');
  assert.match(pages.actions, /await onChanged\(\)/, 'always refreshes after an attempt');
  assert.match(pages.actions, /canManageCreditNotes/);
});

test('no second credit-note creation path: the web creates notes only on the existing /add page; return approval stays the only automatic path', () => {
  const callers = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => { const f = path.join(d, e.name); if (e.isDirectory()) { if (!['node_modules', '.next'].includes(e.name)) walk(f); } else if (/\.(ts|tsx)$/.test(e.name) && /createCreditNote\(/.test(fs.readFileSync(f, 'utf8'))) callers.push(path.relative(ROOT, f).replace(/\\/g, '/')); });
  walk(path.join(ROOT, 'app')); walk(path.join(ROOT, 'components'));
  assert.deepEqual(callers, ['app/dashboard/credit-notes/add/page.tsx']);
});

test('return screens: invoice reference uses invoiceNo, COMPLETED is filterable, role-aware actions, server errors surfaced, double-click guarded', () => {
  for (const t of [pages.returnsList, pages.returnDetail, pages.returnAdd]) assert.doesNotMatch(t, /invoiceNumber/);
  assert.match(pages.returnsList, /value="COMPLETED"/);
  assert.match(pages.returnDetail, /canApproveReturn\(user\?\.role\)/); assert.match(pages.returnDetail, /status === 'PENDING' && mayApprove/);
  assert.match(pages.returnDetail, /mayInspect/); assert.match(pages.returnDetail, /busy\.current/);
  assert.equal((pages.returnDetail.match(/describeApiError/g) || []).length >= 4, true);
  assert.doesNotMatch(pages.returnDetail, /toast\.error\('Failed to update return status'\)/, 'the generic message may not replace the server reason');
  assert.match(pages.returnAdd, /describeApiError\(error, 'Failed to create return'\)/); assert.match(pages.returnAdd, /if \(submitting\) return/);
  assert.match(pages.returnDetail, /credit-notes\/\$\{salesReturn\.creditNote\.id\}/, 'link to the credit-note detail page');
  assert.match(pages.returnDetail, /credit-note-warning/); assert.match(pages.returnDetail, /isCreditNoteVoided/);
});

test('the inspection panel stays independent of the credit note (it depends on return status and inspection status only)', () => {
  const m = pages.returnDetail.match(/\{salesReturn\.status === 'APPROVED' && salesReturn\.inspectionStatus !== 'INSPECTED' && mayInspect && \(/);
  assert.ok(m, 'panel condition');
  const panel = pages.returnDetail.slice(pages.returnDetail.indexOf(m[0]), pages.returnDetail.indexOf('inspection-submit'));
  assert.doesNotMatch(panel, /creditNote/, 'the panel never looks at the credit note');
});

test('no financial arithmetic in the new credit-note screens (amounts and fils come from the server)', () => {
  for (const [name, t] of Object.entries({ notesList: pages.notesList, noteDetail: pages.noteDetail, actions: pages.actions })) {
    assert.doesNotMatch(t, /\.reduce\(|\*\s*0\.05|\/\s*100\b|\+\s*Number\(/, `${name}: no summing or VAT maths`);
    assert.doesNotMatch(t, /useCurrency|formatAmount|convertAmount/, `${name}: no currency conversion of financial amounts`);
  }
});
