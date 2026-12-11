// Map looks for Android, all free and keyless. They start from OpenFreeMap's "Liberty" street style and change it a
// little: places show a zoom level earlier, satellite photos can sit under the street names (Hybrid), and shaded
// relief from open elevation data can sit under the roads (Terrain).
import { MAP_STYLE } from './config';

type Layer = { id: string; type: string; minzoom?: number; paint?: Record<string, unknown>; layout?: Record<string, unknown> };
type Style = { sources: Record<string, unknown>; layers: Layer[]; [k: string]: unknown };

export type Look = 'street' | 'hybrid' | 'terrain';

const cache = new Map<Look, Promise<Style | string>>();

const IMAGERY = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const RELIEF = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

function build(base: Style, look: Look): Style {
  const style: Style = JSON.parse(JSON.stringify(base));
  // places one zoom level earlier than the original, so a street shows its shops sooner
  for (const l of style.layers) if (l.id.startsWith('poi_') && typeof l.minzoom === 'number') l.minzoom = Math.max(l.minzoom - 1, 13);
  if (look === 'terrain') {
    style.sources.relief = { type: 'raster-dem', tiles: [RELIEF], tileSize: 256, maxzoom: 14, encoding: 'terrarium', attribution: 'Terrain: Mapzen, USGS, NASA' };
    const at = style.layers.findIndex((l) => l.id.startsWith('road_') || l.id.startsWith('tunnel_') || l.id.startsWith('bridge_'));
    style.layers.splice(at < 0 ? 1 : at, 0, {
      id: 'relief', type: 'hillshade', source: 'relief',
      paint: { 'hillshade-exaggeration': 0.55, 'hillshade-shadow-color': '#4b3f36', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#8a7968' },
    } as Layer);
  }
  if (look === 'hybrid') {
    style.sources.imagery = { type: 'raster', tiles: [IMAGERY], tileSize: 256, maxzoom: 19, attribution: 'Imagery: Esri, Maxar, Earthstar Geographics' };
    // photos replace the drawn ground; roads stay as thin light lines and every name stays on top
    style.layers = [
      { id: 'photo', type: 'raster', source: 'imagery' } as Layer,
      ...style.layers
        .filter((l) => l.type === 'symbol' || (l.type === 'line' && /^(road|bridge|tunnel)_/.test(l.id) && !l.id.includes('casing')))
        .map((l) => (l.type === 'line' ? { ...l, paint: { ...l.paint, 'line-color': '#ffffff', 'line-opacity': 0.55 } } : { ...l, paint: { ...l.paint, 'text-color': '#ffffff', 'text-halo-color': 'rgba(0,0,0,0.75)', 'text-halo-width': 1.4 } })),
    ];
  }
  return style;
}

/** The style for a look. The plain street URL is returned at once if the first fetch fails, so the map never stays blank. */
export function mapStyle(look: Look): Promise<Style | string> {
  let hit = cache.get(look);
  if (!hit) {
    hit = fetch(MAP_STYLE.light)
      .then((r) => (r.ok ? (r.json() as Promise<Style>) : Promise.reject(new Error('style'))))
      .then((base) => build(base, look))
      .catch(() => {
        cache.delete(look);
        return MAP_STYLE.light;
      });
    cache.set(look, hit);
  }
  return hit;
}
