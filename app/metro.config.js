const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Modules are loaded the first time they are used, not all at start-up: the app opens sooner, which matters most on slow phones.
config.transformer = {
  ...config.transformer,
  getTransformOptions: async () => ({ transform: { experimentalImportSupport: false, inlineRequires: true } }),
};

module.exports = config;
