// Cleans the stream of GPS fixes before they are drawn or sent. A phone's raw fixes wander (indoors, between tall
// buildings) and now and then land far away for a second. Without cleaning, a person standing still drifts around the map,
// trips and speeds get invented, and the circle sees jumps. Pure code with no React Native imports, so it is unit tested.
//
// What it does, in order:
//  1. drops duplicates and fixes that arrive out of order
//  2. drops very vague fixes while a good recent one exists, and impossible jumps (with a guard so a real fast move
//     is never ignored for long)
//  3. for someone standing or creeping, averages the wander away with a small Kalman filter (a precise fix counts more
//     than a vague one) and holds the phone at one spot, so it does not crawl across the map
//  Someone who is really moving is never smoothed: their fixes pass straight through, so there is no lag.

export type Fix = {
  /** milliseconds since 1970 */
  ts: number;
  lat: number;
  lng: number;
  /** metres of doubt around the position; 0 or missing means unknown */
  accuracy: number;
  /** metres per second, when the phone reports it */
  speed?: number | null;
  heading?: number | null;
};

export type FilterOptions = {
  /** a fix vaguer than this is dropped while a good one is recent (metres) */
  maxAccuracy: number;
  /** how long a good fix counts as recent (ms) */
  recentMs: number;
  /** faster than this between two fixes is treated as a glitch (m/s, 70 is about 250 km/h) */
  maxSpeed: number;
  /** after this many glitches in a row the phone really did move, so the next fix is accepted */
  maxGlitches: number;
};

export const DEFAULTS: FilterOptions = { maxAccuracy: 120, recentMs: 90_000, maxSpeed: 70, maxGlitches: 3 };

/** metres per second: from here a person counts as travelling and fixes pass through unsmoothed */
const MOVING = 1.0;
/** below this a phone that reports its speed is treated as standing still */
const SLOW = 0.8;
/** how quickly a standing phone's spot follows the average position (0..1 per fix) */
const EASE = 0.08;
const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const valid = (f: Fix) => Number.isFinite(f.lat) && Number.isFinite(f.lng) && Math.abs(f.lat) <= 90 && Math.abs(f.lng) <= 180 && Number.isFinite(f.ts);

export type LocationFilter = {
  /** The cleaned fix, or null when this one should be ignored. */
  accept(fix: Fix): Fix | null;
  reset(): void;
};

export function createLocationFilter(options: Partial<FilterOptions> = {}): LocationFilter {
  const o = { ...DEFAULTS, ...options };
  let last: Fix | null = null; // the last raw fix that was accepted
  let lat = 0; // smoothed position
  let lng = 0;
  let variance = 0; // square metres
  let anchor: { lat: number; lng: number } | null = null;
  let glitches = 0;

  const reset = () => {
    last = null;
    anchor = null;
    glitches = 0;
  };

  function accept(fix: Fix): Fix | null {
    if (!valid(fix)) return null;
    const acc = fix.accuracy > 0 ? fix.accuracy : 100;

    if (last) {
      if (fix.ts <= last.ts) return null; // duplicate or late
      const dt = (fix.ts - last.ts) / 1000;
      const recent = fix.ts - last.ts < o.recentMs;
      if (acc > o.maxAccuracy && recent) return null; // too vague to add anything

      const d = metres(last, fix);
      const implied = d / Math.max(dt, 0.5);
      // a jump no vehicle makes, from a fix that is not precise: ignore it, unless it keeps happening
      if (recent && implied > o.maxSpeed && acc > 25 && glitches < o.maxGlitches) {
        glitches++;
        return null;
      }
    }
    glitches = 0;

    const dt = last ? (fix.ts - last.ts) / 1000 : 0;
    const reported = fix.speed != null && fix.speed >= 0 ? fix.speed : null;
    const implied = last ? metres(last, fix) / Math.max(dt, 0.5) : 0;
    // how fast the person is going: the phone's own reading, else worked out from the last two fixes
    const speed = reported ?? implied;
    const moving = speed >= MOVING;
    const far = last !== null && metres({ lat, lng }, fix) > Math.max(3 * acc, 40);

    if (!last || dt > 120 || moving || far) {
      // first fix, a long silence, real movement, or a jump the smoother could not explain: believe what was measured
      lat = fix.lat;
      lng = fix.lng;
      variance = acc * acc;
      if (moving || far) anchor = null;
    } else {
      // standing or creeping: average the wander away, trusting a precise fix more than a vague one
      variance += dt * 0.25;
      const k = variance / (variance + Math.max(acc, 5) ** 2);
      lat += k * (fix.lat - lat);
      lng += k * (fix.lng - lng);
      variance = (1 - k) * variance;
    }
    last = fix;

    let outLat = lat;
    let outLng = lng;
    // holding still: a phone that says it is not travelling stays at one spot while the smoothed position wanders
    // within the doubt around it. The spot eases toward the average, so it settles on the real place without jitter.
    const slow = reported !== null && reported < SLOW;
    if (slow) {
      if (!anchor) anchor = { lat, lng };
      const radius = Math.min(60, Math.max(12, 0.6 * acc));
      if (metres(anchor, { lat, lng }) <= radius) {
        anchor = { lat: anchor.lat + EASE * (lat - anchor.lat), lng: anchor.lng + EASE * (lng - anchor.lng) };
        outLat = anchor.lat;
        outLng = anchor.lng;
      } else {
        anchor = { lat, lng }; // really moved: stand somewhere new
      }
    } else {
      anchor = null;
    }
    return { ...fix, lat: outLat, lng: outLng, accuracy: fix.accuracy > 0 ? Math.min(fix.accuracy, Math.max(5, Math.sqrt(variance))) : fix.accuracy };
  }

  return { accept, reset };
}
