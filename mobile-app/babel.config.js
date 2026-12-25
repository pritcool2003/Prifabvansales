// ROOT CAUSE of the Android startup crash "Cannot assign to read-only property 'NONE'" (diagnosed in M4):
// plugins listed at the top level of a Babel config run on EVERY file Metro transforms, including React Native's own
// Flow source (node_modules/react-native/src/private/webapis/dom/events/Event.js). That file declares type-only class
// fields such as `+NONE: 0;`. With `@babel/plugin-proposal-class-properties` in loose mode running before Flow types are
// stripped, each declaration became an assignment (`this.NONE = void 0` in the Event constructor), which throws under
// strict mode because the same file defines `Event.prototype.NONE` as a read-only property.
// The decorator + class-property plugins are only needed for WatermelonDB models in our own source, so they are
// scoped to non-node_modules files with `overrides`.
module.exports = function (api) {
  api.cache(true);

  return {
    presets: ['babel-preset-expo'],
    overrides: [
      {
        test: (filename) => !!filename && !/[\\/]node_modules[\\/]/.test(filename),
        // Arabic (2026-12-25): elements of our own screens go through src/i18n/jsx (metro.config.js knows the name).
        presets: [['babel-preset-expo', { jsxImportSource: 'vansales-i18n' }]],
        plugins: [
          // Decorators must come before class-properties for WatermelonDB models.
          ['@babel/plugin-proposal-decorators', { legacy: true }],
          ['@babel/plugin-proposal-class-properties', { loose: true }],
        ],
      },
    ],
  };
};
