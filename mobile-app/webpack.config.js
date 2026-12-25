const createExpoWebpackConfigAsync = require('@expo/webpack-config');

module.exports = async function (env, argv) {
  const config = await createExpoWebpackConfigAsync(env, argv);

  // Customize the config before returning it.
  config.resolve.alias = {
    ...config.resolve.alias,
    'react-native$': 'react-native-web',
    'react-native-maps': require('path').resolve(__dirname, 'web-stubs/react-native-maps.js'),
  };

  // Add platform-specific extensions
  config.resolve.extensions = [
    '.web.tsx',
    '.web.ts',
    '.web.js',
    '.tsx',
    '.ts',
    '.js',
    '.json',
  ];

  return config;
};