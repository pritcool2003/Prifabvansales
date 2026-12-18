const fs = require('fs');
const path = require('path');

const eventFile = path.join(
  __dirname,
  '..',
  'node_modules',
  'react-native',
  'src',
  'private',
  'webapis',
  'dom',
  'events',
  'Event.js'
);

if (!fs.existsSync(eventFile)) {
  process.exit(0);
}

const source = fs.readFileSync(eventFile, 'utf8');
const next = source
  .replace(/\n\s*NONE: 0,\s*\n\s*CAPTURING_PHASE: 1,\s*\n\s*AT_TARGET: 2,\s*\n\s*BUBBLING_PHASE: 3,\s*\n/, '\n')
  .replace(/\n\s*Event\.NONE = 0;\s*\n\s*Event\.CAPTURING_PHASE = 1;\s*\n\s*Event\.AT_TARGET = 2;\s*\n\s*Event\.BUBBLING_PHASE = 3;\s*\n/, '\n');

if (next !== source) {
  fs.writeFileSync(eventFile, next);
  console.log('Patched react-native Event constants for Expo web/Hermes preview.');
}
