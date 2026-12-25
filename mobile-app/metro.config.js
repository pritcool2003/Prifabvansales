const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

// Enable web support
config.resolver.platforms = ['ios', 'android', 'native', 'web'];

// Add any missing source extensions if needed (default usually includes ts, tsx, js, jsx, json)
// We add mjs and cjs which are often needed for modern libraries
config.resolver.sourceExts = [...config.resolver.sourceExts, 'mjs', 'cjs'];

// the JSX runtime that shows Arabic texts (see babel.config.js)
config.resolver.extraNodeModules = { ...config.resolver.extraNodeModules, 'vansales-i18n': path.join(__dirname, 'src', 'i18n', 'jsx') };

module.exports = config;
