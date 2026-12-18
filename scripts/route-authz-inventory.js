#!/usr/bin/env node
/**
 * Route authorization inventory (read-only, no database writes, no listener).
 * Loads the Express app and lists every registered route with the guards in its middleware chain
 * (mount-level and route-level): AUTH (authenticateToken), ROLE[...] (requireRole), PERM[...] (requirePermission).
 * Routes whose handler performs its own role check in code are marked INLINE when the handler source references req.user.role
 * or a scope helper; those still need human review.
 *
 *   DATABASE_URL=... JWT_SECRET=... node scripts/route-authz-inventory.js [--json] [--unguarded]
 */
process.env.NODE_ENV = process.env.NODE_ENV || 'test';
const path = require('path');
const Module = require('module');
const tag = (fn, label) => { Object.defineProperty(fn, '__guard', { value: label }); return fn; };
const roleMod = path.join(__dirname, '..', 'server', 'middleware', 'requireRole.js');
const permMod = path.join(__dirname, '..', 'server', 'middleware', 'requirePermission.js');
const realRole = require(roleMod);
const realPerm = require(permMod);
require.cache[roleMod].exports = (roles = []) => tag(realRole(roles), `ROLE[${roles.join('|') || 'ANY'}]`);
require.cache[permMod].exports = (perm) => tag(realPerm(perm), `PERM[${perm}]`);

const app = require(path.join(__dirname, '..', 'server', 'index.js'));

const guardOf = (fn) => {
  if (fn.__guard) return fn.__guard;
  if (fn.name === 'authenticateToken') return 'AUTH';
  const src = Function.prototype.toString.call(fn);
  if (/authenticateToken/.test(fn.name)) return 'AUTH';
  if (/req\.user\.role|requireAnyRole|ensureRole|isOfficeRole|OFFICE_ROLES|hasPermission\(|forbid|403/.test(src) && src.length < 400) return 'INLINE-GUARD';
  return null;
};
const inlineCheck = (fn) => /req\.user\.role|hasPermission\(|scopeFor|customerScope|assert\w*Access|403/.test(Function.prototype.toString.call(fn));

const rows = [];
const mountPath = (layer) => {
  if (layer.path) return layer.path;
  const src = layer.regexp && layer.regexp.source;
  if (!src || src === '^\\/?(?=\\/|$)') return '';
  return src.replace('^\\', '').replace('\\/?(?=\\/|$)', '').replace(/\\\//g, '/').replace(/\(\?:\(\[\^\\\/]\+\?\)\)/g, ':param');
};
function walk(stack, prefix, inherited) {
  // middleware registered with app.use(fn) before a route applies to it (e.g. csrf), only guards matter here
  let ambient = [...inherited];
  for (const layer of stack) {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods).filter((m) => layer.route.methods[m]).map((m) => m.toUpperCase());
      const chain = layer.route.stack.map((l) => l.handle);
      const guards = [...ambient, ...chain.map(guardOf).filter(Boolean)];
      const handler = chain[chain.length - 1];
      rows.push({ methods: methods.join(','), path: prefix + layer.route.path, guards, inline: inlineCheck(handler) });
    } else if (layer.name === 'router' && layer.handle && layer.handle.stack) {
      walk(layer.handle.stack, prefix + mountPath(layer), ambient);
    } else if (layer.handle) {
      const g = guardOf(layer.handle);
      if (g && (!layer.regexp || layer.regexp.source === '^\\/?(?=\\/|$)')) ambient.push(g); // global guard
    }
  }
}
// Mount-level guards: app.use('/api/x', authenticateToken, router) registers authenticateToken as its own layer with the same path.
function walkTop(stack) {
  const pending = new Map();
  for (const layer of stack) {
    const p = mountPath(layer);
    if (layer.route) { walk([layer], '', []); continue; }
    if (layer.name === 'router') { walk(layer.handle.stack, p, pending.get(p) || []); continue; }
    const g = layer.handle && guardOf(layer.handle);
    if (g && p) pending.set(p, [...(pending.get(p) || []), g]);
  }
}
walkTop((app._router || app.router).stack);

const isAuth = (r) => r.guards.includes('AUTH');
const isAuthz = (r) => r.guards.some((g) => g.startsWith('ROLE') || g.startsWith('PERM') || g === 'INLINE-GUARD') || r.inline;
if (process.argv.includes('--json')) console.log(JSON.stringify(rows, null, 2));
else {
  const show = process.argv.includes('--unguarded') ? rows.filter((r) => !isAuthz(r)) : rows;
  for (const r of show) console.log(`${r.methods.padEnd(7)} ${r.path.padEnd(60)} ${r.guards.join(' ') || '-'}${r.inline ? ' +inline' : ''}`);
  console.log(`\n${rows.length} routes; unauthenticated: ${rows.filter((r) => !isAuth(r)).length}; authenticated without role/permission/inline check: ${rows.filter((r) => isAuth(r) && !isAuthz(r)).length}`);
}
process.exit(0);
