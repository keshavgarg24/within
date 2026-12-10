import { Directory, File, Paths } from 'expo-file-system';

// The last answer for the screens people open most, so the app is useful without a network. Cleared on sign-out.

const folder = () => {
  const d = new Directory(Paths.document, 'offline');
  if (!d.exists) d.create({ intermediates: true });
  return d;
};
const file = (key: string) => new File(folder(), `${key.replace(/[^a-z0-9_-]/gi, '_')}.json`);

export function readCache<T>(key: string): T | undefined {
  try {
    const f = file(key);
    return f.exists ? (JSON.parse(f.textSync()) as T) : undefined;
  } catch {
    return undefined;
  }
}

export function writeCache(key: string, value: unknown) {
  try {
    file(key).write(JSON.stringify(value));
  } catch {
    /* offline convenience only */
  }
}

export function clearCache() {
  try {
    const d = new Directory(Paths.document, 'offline');
    if (d.exists) d.delete();
  } catch {
    /* nothing there */
  }
}
