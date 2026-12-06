// Makes the generated iOS project build with Xcode 16.2 (Swift 6.0), the version installed on this Mac.
// Mirrors the fixes in the existing Beat22 app. Applied by `expo prebuild`, so it survives `--clean`.
const { withPodfile } = require('expo/config-plugins');

module.exports = function withXcode16(config) {
  return withPodfile(config, (cfg) => {
    let s = cfg.modResults.contents;

    if (!s.includes("build_settings['SWIFT_VERSION'] = '5.0'")) {
      s = s.replace(
        '  post_install do |installer|\n',
        `  post_install do |installer|
    installer.pods_project.targets.each do |target|
      target.build_configurations.each do |build_config|
        build_config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '15.1'
        # Xcode 16 (Swift 6.0) cannot enforce Expo's Swift 6.2 concurrency rules; compile Expo pods in Swift 5 mode.
        build_config.build_settings['SWIFT_VERSION'] = '5.0' if target.name.start_with?('Expo')
      end
    end
`,
      );
    }

    if (!s.includes('post_integrate')) {
      // With the prebuilt React Native core, RCTSwiftUI classes are already inside React.framework; linking the
      // pods again causes duplicate-class errors. CocoaPods writes the final linker flags after post_install.
      s += `
post_integrate do |installer|
  if ENV['RCT_USE_PREBUILT_RNCORE'] == '1'
    Dir.glob("#{installer.sandbox.root}/Target Support Files/Pods-*/*.xcconfig").each do |xcconfig|
      contents = File.read(xcconfig)
      stripped = contents.gsub(/ -l"RCTSwiftUI(Wrapper)?"/, '')
      File.write(xcconfig, stripped) if stripped != contents
    end
  end
end
`;
    }

    cfg.modResults.contents = s;
    return cfg;
  });
};
