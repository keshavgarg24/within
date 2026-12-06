// Runs a command with full Xcode selected, so `npm run ios*` works even when `xcode-select`
// points at the Command Line Tools (which have no xcodebuild / simulators). An explicit
// DEVELOPER_DIR is left alone. Does not change the system-wide xcode-select setting.
const fs = require('fs');
const {spawnSync} = require('child_process');

const env = {...process.env};
if (!env.DEVELOPER_DIR) {
  const selected = spawnSync('xcode-select', ['-p'], {encoding: 'utf8'}).stdout.trim();
  const found = (spawnSync('mdfind', ["kMDItemCFBundleIdentifier == 'com.apple.dt.Xcode'"], {encoding: 'utf8'}).stdout || '')
    .split('\n')
    .filter(Boolean);
  const xcodes = [...found, '/Applications/Xcode.app', '/Applications/Xcode-beta.app'].filter(p => fs.existsSync(p));
  if (selected.includes('CommandLineTools') && xcodes.length) {
    env.DEVELOPER_DIR = `${xcodes[0]}/Contents/Developer`;
    console.log(`Using ${xcodes[0]} (xcode-select points at the Command Line Tools).`);
  }
}

const [cmd, ...args] = process.argv.slice(2);


const result = spawnSync(cmd, args, {stdio: 'inherit', env});
process.exit(result.status === null ? 1 : result.status);
