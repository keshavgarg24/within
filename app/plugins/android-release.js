// Release signing and a smaller APK for Android. The keystore lives outside the repo (~/.within-keys, or the
// WITHIN_KEYSTORE_PROPERTIES path in CI), so the signing key is never committed.
const { withAppBuildGradle, withGradleProperties } = require('expo/config-plugins');

module.exports = (config) => {
  config = withGradleProperties(config, (c) => {
    const set = (key, value) => {
      c.modResults = c.modResults.filter((i) => i.key !== key);
      c.modResults.push({ type: 'property', key, value });
    };
    set('reactNativeArchitectures', 'arm64-v8a');
    set('android.enableMinifyInReleaseBuilds', 'false');
    set('android.enableShrinkResourcesInReleaseBuilds', 'false');
    return c;
  });
  return withAppBuildGradle(config, (c) => {
    let g = c.modResults.contents;
    if (g.includes('within-release-signing')) return c;
    g = g.replace(
      /android \{/,
      `// within-release-signing
def keystoreProps = new Properties()
def keystoreFile = new File(System.getenv('WITHIN_KEYSTORE_PROPERTIES') ?: (System.getProperty('user.home') + '/.within-keys/keystore.properties'))
if (keystoreFile.exists()) { keystoreFile.withInputStream { keystoreProps.load(it) } }

android {`,
    );
    g = g.replace(
      /signingConfigs \{/,
      `signingConfigs {
        release {
            if (keystoreProps['storeFile']) {
                storeFile file(keystoreProps['storeFile'])
                storePassword keystoreProps['storePassword']
                keyAlias keystoreProps['keyAlias']
                keyPassword keystoreProps['keyPassword']
            }
        }`,
    );
    g = g.replace(/(release \{\s*\n\s*\/\/ Caution[^\n]*\n[^\n]*\n\s*)signingConfig signingConfigs\.debug/, '$1signingConfig keystoreProps[\'storeFile\'] ? signingConfigs.release : signingConfigs.debug');
    c.modResults.contents = g;
    return c;
  });
};
