#!/usr/bin/env node
/** The phone app is built from its own folder, so it carries a copy of the Arabic texts and the lookup (2026-12-25).
 *  Edit lib/i18n/ar.json or lib/i18n/translate.ts, then run: node scripts/i18n/copy-to-phone.js   (a test checks that the copies match) */
const fs = require('fs'); const path = require('path'); const R = path.join(__dirname, '..', '..');
const PAIRS = [['lib/i18n/ar.json', 'mobile-app/src/i18n/ar.texts.json'], ['lib/i18n/translate.ts', 'mobile-app/src/i18n/translate.ts']];
if (require.main === module) for (const [a, b] of PAIRS) fs.copyFileSync(path.join(R, a), path.join(R, b));
module.exports = { PAIRS };
