// Fails fast with a readable message when the shell is running an unsupported Node version.
// React Native 0.83 / Expo SDK 55 need Node >= 20.19.4 (older Node crashes Metro with
// "configs.toReversed is not a function").
const REQUIRED = [20, 19, 4];
const current = process.versions.node.split('.').map(Number);
const ok =
  current[0] > REQUIRED[0] ||
  (current[0] === REQUIRED[0] &&
    (current[1] > REQUIRED[1] || (current[1] === REQUIRED[1] && current[2] >= REQUIRED[2])));

if (!ok) {
  console.error(
    `\nNode ${process.versions.node} is too old for this project (needs >= ${REQUIRED.join('.')}).\n` +
      'Fix:\n' +
      '  nvm install 20.19.4\n' +
      '  nvm alias default 20.19.4   # so new terminals (and Xcode) use it\n' +
      '  nvm use 20.19.4\n',
  );
  process.exit(1);
}
