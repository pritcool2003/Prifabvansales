'use strict';
/**
 * Launch safety (M4.3C).
 *
 * Failure mode this prevents: outside production, server/index.js registers ts-node. ts-node looks for a tsconfig.json
 * starting at the WORKING DIRECTORY. Started from the repository root (`node server/index.js`) it found the Next.js
 * tsconfig.json (target es5, allowJs true) and silently recompiled every server .js file to ES5. In ES5 output
 * `for (const x of aMap)` and `[...aSet]` iterate ZERO times, so reconciliations and settlements were stored without their
 * items: HTTP 201, no error, no log line. 19 server files iterate or spread a Map/Set.
 *
 * Two independent defences:
 *  1. index.js now passes ts-node an explicit `project` (server/tsconfig.json) so the working directory no longer matters.
 *  2. enforce() runs at startup and refuses to start, with a clear message, if the compiler configuration is not the
 *     server's own (file, target >= ES2015, allowJs off) or if a Map/Set iteration canary does not behave (this catches a
 *     wrong configuration however it got selected, e.g. TS_NODE_* environment variables).
 *
 * Supported launches: `npm run server` (runs `cd server && node index.js`), `npm run server:dev` (nodemon, same), and in
 * production `NODE_ENV=production node server/index.js` (compiled side-car JS, ts-node not installed).
 */
const path = require('path');

const SERVER_TSCONFIG = path.join(__dirname, 'tsconfig.json');
const ES2015 = 2; // ts.ScriptTarget.ES2015
const norm = (p) => path.resolve(String(p)).replace(/\\/g, '/').toLowerCase();

const targetName = (t) => { try { return require('typescript').ScriptTarget[t] || String(t); } catch { return String(t); } };

const guardError = (problem, detail) => {
  const e = new Error([
    `LAUNCH GUARD: ${problem}`,
    detail,
    '',
    'The API was started with a TypeScript compiler configuration that can silently break it (for example Map/Set iteration',
    'yielding nothing, so records are saved without their items). Start it with the supported command, from the repository root:',
    '    npm run server',
    '(it runs "cd server && node index.js"; in production use NODE_ENV=production node server/index.js).',
    'Do not set TS_NODE_PROJECT or TS_NODE_COMPILER_OPTIONS for the API.'
  ].join('\n'));
  e.code = 'LAUNCH_GUARD';
  return e;
};

/**
 * Self-contained on purpose (no outer references): the tests recompile its source to ES5 to prove that it detects the
 * original failure.
 */
function mapSetIterationCanary() {
  const m = new Map([['a', 1], ['b', 2], ['c', 3]]);
  const s = new Set([1, 2, 3, 4]);
  let mapForOf = 0;
  for (const [k, v] of m) { if (k && v) mapForOf += 1; }
  let setForOf = 0;
  for (const v of s) { if (v) setForOf += 1; }
  const entries = [];
  for (const e of m.entries()) entries.push(e);
  return { mapForOf, setForOf, spreadKeys: [...m.keys()].length, spreadSet: [...s].length, fromMap: Array.from(m.values()).length, entries: entries.length };
}
const canaryPassed = (r) => !!r && r.mapForOf === 3 && r.setForOf === 4 && r.spreadKeys === 3 && r.spreadSet === 4 && r.fromMap === 3 && r.entries === 3;

function assertCanary() {
  const r = mapSetIterationCanary();
  if (!canaryPassed(r)) {
    throw guardError('Map/Set iteration does not work in this process.', `Canary result ${JSON.stringify(r)}, expected {"mapForOf":3,"setForOf":4,"spreadKeys":3,"spreadSet":4,"fromMap":3,"entries":3} (working directory ${process.cwd()}).`);
  }
  return r;
}

/** `service` is what require('ts-node').register() returns, or null when ts-node is not used. */
function assertCompilerConfig(service) {
  if (!service) return { mode: 'plain-node' };
  const file = service.configFilePath;
  const options = (service.config && service.config.options) || {};
  const where = `working directory ${process.cwd()}; tsconfig used: ${file || 'none'}; target ${targetName(options.target)}; allowJs ${!!options.allowJs}`;
  if (!file || norm(file) !== norm(SERVER_TSCONFIG)) throw guardError(`ts-node is using the wrong TypeScript configuration (expected ${SERVER_TSCONFIG}).`, where);
  if ((options.target === undefined ? 1 : options.target) < ES2015) throw guardError('The compile target is older than ES2015 (ES5 breaks Map/Set iteration).', where);
  if (options.allowJs) throw guardError('allowJs is on, so ts-node would recompile the server JavaScript.', where);
  return { mode: 'ts-node', project: file, target: targetName(options.target), allowJs: false };
}

/** Called once from index.js, right after ts-node registration. Exits the process with a clear message on any problem. */
function enforce(service) {
  let info; let canary;
  try {
    info = assertCompilerConfig(service);
    canary = assertCanary();
  } catch (e) {
    if (e && e.code === 'LAUNCH_GUARD') { console.error(e.message); process.exit(1); }
    throw e;
  }
  const how = info.mode === 'ts-node'
    ? `ts-node project=${path.relative(path.join(__dirname, '..'), info.project).replace(/\\/g, '/')} target=${info.target} allowJs=${info.allowJs}`
    : 'ts-node not used (plain node)';
  console.log(`[launch-guard] ${how}; Map/Set iteration check passed (cwd=${process.cwd()}, NODE_ENV=${process.env.NODE_ENV || 'unset'})`);
  return { ...info, canary };
}

module.exports = { enforce, assertCompilerConfig, assertCanary, mapSetIterationCanary, canaryPassed, SERVER_TSCONFIG };
