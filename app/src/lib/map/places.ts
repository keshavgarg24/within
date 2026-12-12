// Where the Overture Maps places file lives, and how a remote setting for it is accepted. Pure, so it is unit tested.

const FILES = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles';
/** The newest release this app was built against; used when Overture's release list cannot be reached. */
export const KNOWN_RELEASE = '2026-11-18.0';
export const STAC = 'https://stac.overturemaps.org/catalog.json';

export const placesFileFor = (release: string) => `pmtiles://${FILES}/${release}/places.pmtiles`;

/** True for a release name such as "2026-11-18.0". */
export const validRelease = (r: unknown): r is string => typeof r === 'string' && /^\d{4}-\d{2}-\d{2}(\.\d+)?$/.test(r);

/** Only https addresses are accepted from remote settings; a bare .pmtiles address gets the reading prefix. */
export function cleanPlacesUrl(raw: string | undefined): string | undefined {
  const v = raw?.trim();
  if (!v) return undefined;
  const plain = v.replace(/^pmtiles:\/\//, '');
  if (!/^https:\/\/[^\s]+\.pmtiles$/i.test(plain)) return undefined;
  return `pmtiles://${plain}`;
}
