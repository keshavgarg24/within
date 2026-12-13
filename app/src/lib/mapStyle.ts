// Loads and caches the Android map style. The pure building steps live in ./map/style; this file does the fetching.
import { getKv, setKv } from './chat/db';
import { MAP_STYLE } from './config';
import { cleanPlacesUrl, KNOWN_RELEASE, placesFileFor, STAC, validRelease } from './map/places.ts';
import { buildStyle, styleKey, type Look, type Style, type StyleOptions } from './map/style.ts';

export type { Look, StyleOptions };

const base = new Map<string, Promise<Style>>();
const built = new Map<string, Promise<Style | string>>();

function getJson<T>(url: string, ms = 8000): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  return fetch(url, { signal: ctl.signal })
    .then((r) => (r.ok ? (r.json() as Promise<T>) : Promise.reject(new Error(String(r.status)))))
    .finally(() => clearTimeout(timer));
}

/**
 * What was fetched last time is used at once, and refreshed quietly in the background when it is old: the map no longer waits for
 * the network before it can draw (that wait was the slow start). Only the very first launch ever fetches before drawing.
 */
async function remembered<T>(key: string, fetcher: () => Promise<T>, maxAgeMs: number): Promise<T> {
  const hit = await getKv<{ t: number; v: T }>(`map:${key}`).catch(() => null);
  const refresh = () => fetcher().then((v) => { setKv(`map:${key}`, { t: Date.now(), v }).catch(() => {}); return v; });
  if (hit?.v) {
    if (Date.now() - hit.t > maxAgeMs) refresh().catch(() => {});
    return hit.v;
  }
  return refresh();
}

/** Called a moment after sign-in, so the style is ready before anyone opens the map. */
export function prepareMap() {
  void baseStyle().catch(() => {});
  void latestPlacesUrl().catch(() => {});
}

function baseStyle(): Promise<Style> {
  let hit = base.get('liberty');
  if (!hit) {
    hit = remembered<Style>('liberty', () => getJson<Style>(MAP_STYLE.light), 3 * 24 * 3600_000);
    base.set('liberty', hit);
    hit.catch(() => base.delete('liberty'));
  }
  return hit;
}

// ---- Overture places file ----
// Overture publishes a new release every month and its public map files carry the release date in the address.
// Asking its release list for the newest one keeps the map current without shipping a new app. If that fails, the
// last release this app was built against is used.
let latest: Promise<string> | null = null;

export async function latestPlacesUrl(override?: string): Promise<string> {
  const set = cleanPlacesUrl(override);
  if (set) return set;
  if (!latest) {
    latest = remembered<string>('places', () => getJson<{ latest?: string }>(STAC, 5000).then((c) => placesFileFor(validRelease(c.latest) ? c.latest : KNOWN_RELEASE)), 24 * 3600_000)
      .catch(() => placesFileFor(KNOWN_RELEASE));
  }
  return latest;
}

/** The style for the options. If the first fetch fails the plain street address is returned, so the map is never blank. */
export function mapStyle(o: StyleOptions): Promise<Style | string> {
  const key = styleKey(o);
  let hit = built.get(key);
  if (!hit) {
    hit = baseStyle()
      .then((s) => buildStyle(s, o))
      .catch(() => {
        built.delete(key);
        return MAP_STYLE.light;
      });
    built.set(key, hit);
  }
  return hit;
}
