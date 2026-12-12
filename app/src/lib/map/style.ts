// Builds the Android map style from OpenFreeMap's "Liberty" basemap, all free and keyless. Pure functions: given the base
// style and a set of options they return a new style, so the result can be checked by tests without a phone.
//
// What it adds on top of Liberty:
//  - the places already inside the map tiles are shown from much earlier zooms (Liberty hides most shops until you are
//    almost at street level), grouped into tiers so a street fills up gradually as you zoom, never all at once
//  - optional Overture Maps businesses (shops, clinics, schools with phone, website and address) from street zoom
//  - house numbers, mountain peaks, live traffic (when a key is set on the server), shaded relief and satellite photos
import { GROUPS, osmClasses, osmIcons, overtureCategories, overtureLists, type Tier } from './categories.ts';

type Json = Record<string, unknown>;
export type Layer = { id: string; type: string; source?: string; 'source-layer'?: string; minzoom?: number; maxzoom?: number; filter?: unknown; paint?: Json; layout?: Json; [k: string]: unknown };
export type Style = { version: number; sources: Record<string, unknown>; layers: Layer[]; sprite?: string; glyphs?: string; [k: string]: unknown };

export type Look = 'street' | 'hybrid' | 'terrain';

export type StyleOptions = {
  look: Look;
  /** Shops, food, clinics and other places from OpenStreetMap. */
  pois: boolean;
  /** Raised 3D buildings in cities. */
  buildings: boolean;
  /** Overture Maps businesses (needs `placesUrl`). */
  businesses: boolean;
  placesUrl?: string;
  /** Tile address with {z}/{x}/{y}; null when the server has no traffic key. */
  trafficUrl?: string | null;
};

export const IMAGERY = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{x}/{y}';
export const RELIEF = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

/** Every layer this file adds starts with this, so the hybrid look can keep them and tests can find them. */
export const OURS = 'w-';
/** Layers a tap can land on to open a place card. */
export const PLACE_LAYERS = ['w-biz-dot', 'w-biz-label', 'w-poi-a1', 'w-poi-a2', 'w-poi-b1', 'w-poi-b2', 'w-poi-b3', 'w-poi-c1', 'w-poi-c2', 'w-poi-d'];

const FONT = ['Noto Sans Regular'];
const NAME = ['case', ['has', 'name:nonlatin'], ['concat', ['get', 'name:latin'], '\n', ['get', 'name:nonlatin']], ['coalesce', ['get', 'name_en'], ['get', 'name']]];
const POINT = ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false];
// a place the map has not ranked counts as the least important, instead of being dropped
const RANK = ['coalesce', ['get', 'rank'], 999];

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

// ---- places from the OpenStreetMap tiles ----

type Tiering = { id: string; tier: Tier; minzoom: number; lo: number; hi: number };
// `rank` orders places inside a tile, 1 being the most important. Each tier shows its best places first and the rest later.
const TIERS: Tiering[] = [
  { id: 'a1', tier: 'a', minzoom: 12.5, lo: 0, hi: 12 },
  { id: 'a2', tier: 'a', minzoom: 14, lo: 12, hi: 1e6 },
  { id: 'b1', tier: 'b', minzoom: 14, lo: 0, hi: 8 },
  { id: 'b2', tier: 'b', minzoom: 15, lo: 8, hi: 25 },
  { id: 'b3', tier: 'b', minzoom: 16, lo: 25, hi: 1e6 },
  { id: 'c1', tier: 'c', minzoom: 15.5, lo: 0, hi: 15 },
  { id: 'c2', tier: 'c', minzoom: 16.5, lo: 15, hi: 1e6 },
  { id: 'd', tier: 'd', minzoom: 17.5, lo: 0, hi: 1e6 },
];

function icon(): unknown {
  const pairs = osmIcons().flat();
  return ['match', ['get', 'class'], ...pairs, 'dot_11'];
}

function poiLayer(t: Tiering): Layer {
  return {
    id: `${OURS}poi-${t.id}`,
    type: 'symbol',
    source: 'openmaptiles',
    'source-layer': 'poi',
    minzoom: t.minzoom,
    filter: ['all', POINT, ['in', ['get', 'class'], ['literal', osmClasses(t.tier)]], ['>=', RANK, t.lo], ['<', RANK, t.hi]],
    layout: {
      'icon-image': icon(),
      'icon-size': ['interpolate', ['linear'], ['zoom'], 12.5, 0.55, 15, 0.75, 17.5, 1],
      'icon-padding': 2,
      // a crowded label gives way but the icon stays, so a street still shows what is on it
      'text-optional': true,
      'text-field': ['step', ['zoom'], '', 15, NAME],
      'text-font': FONT,
      'text-size': ['interpolate', ['linear'], ['zoom'], 15, 10, 18, 12.5],
      'text-anchor': 'top',
      'text-offset': [0, 0.7],
      'text-max-width': 8,
      'symbol-sort-key': RANK,
    },
    paint: { 'text-color': '#5b4b52', 'text-halo-color': '#ffffff', 'text-halo-width': 1.3, 'text-halo-blur': 0.4 },
  };
}

// ---- Overture Maps businesses ----

function businessLayers(): Layer[] {
  const known = ['in', ['get', 'basic_category'], ['literal', overtureCategories()]];
  const filter = ['all', ['>=', ['get', 'confidence'], 0.6], known, ['!=', ['get', 'operating_status'], 'closed']];
  const color = ['match', ['get', 'basic_category'], ...overtureLists().flatMap(([g, cats]) => [cats, GROUPS[g].color]), '#7B8794'];
  return [
    {
      id: `${OURS}biz-dot`,
      type: 'circle',
      source: 'overture',
      'source-layer': 'place',
      minzoom: 15.5,
      filter,
      paint: {
        'circle-color': color,
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 15.5, 3, 18, 6.5],
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 1.2,
      },
    },
    {
      id: `${OURS}biz-label`,
      type: 'symbol',
      source: 'overture',
      'source-layer': 'place',
      minzoom: 16.5,
      filter,
      layout: {
        'text-field': ['get', '@name'],
        'text-font': FONT,
        'text-size': ['interpolate', ['linear'], ['zoom'], 16.5, 10, 19, 12],
        'text-anchor': 'top',
        'text-offset': [0, 0.6],
        'text-max-width': 8,
        'symbol-sort-key': ['-', 1, ['get', 'confidence']],
      },
      paint: { 'text-color': '#4a3d44', 'text-halo-color': '#ffffff', 'text-halo-width': 1.3, 'text-halo-blur': 0.4 },
    },
  ];
}

// ---- small extras ----

const houseNumbers = (): Layer => ({
  id: `${OURS}housenumber`,
  type: 'symbol',
  source: 'openmaptiles',
  'source-layer': 'housenumber',
  minzoom: 18,
  layout: { 'text-field': ['get', 'housenumber'], 'text-font': FONT, 'text-size': 10.5 },
  paint: { 'text-color': '#7d6d75', 'text-halo-color': '#ffffff', 'text-halo-width': 1 },
});

const peaks = (): Layer => ({
  id: `${OURS}peak`,
  type: 'symbol',
  source: 'openmaptiles',
  'source-layer': 'mountain_peak',
  minzoom: 10.5,
  filter: ['has', 'name'],
  layout: {
    'icon-image': 'mountain',
    'icon-size': 0.7,
    'text-field': ['concat', ['coalesce', ['get', 'name_en'], ['get', 'name']], '\n', ['to-string', ['coalesce', ['get', 'ele'], '']], ' m'],
    'text-font': FONT,
    'text-size': 10.5,
    'text-anchor': 'top',
    'text-offset': [0, 0.6],
    'text-optional': true,
  },
  paint: { 'text-color': '#6a5a3c', 'text-halo-color': '#ffffff', 'text-halo-width': 1 },
});

const isRoad = (l: Layer) => l.id.startsWith('road_') || l.id.startsWith('tunnel_') || l.id.startsWith('bridge_');

/** Builds the style for the options. The base style is never changed. */
export function buildStyle(base: Style, o: StyleOptions): Style {
  const style = clone(base);

  // Liberty's own place layers are replaced by ours; the transit one (stations, bus stops, airports) stays
  const at = style.layers.findIndex((l) => l.id === 'poi_r20');
  const insertAt = at >= 0 ? at : Math.max(0, style.layers.findIndex((l) => l.id === 'poi_transit'));
  style.layers = style.layers.filter((l) => !/^poi_r\d+$/.test(l.id));
  const added: Layer[] = [];
  if (o.businesses && o.placesUrl) {
    style.sources.overture = {
      type: 'vector',
      url: o.placesUrl,
      attribution: '<a href="https://docs.overturemaps.org/attribution">© Overture Maps Foundation</a>',
    };
    added.push(...businessLayers());
  }
  if (o.pois) added.push(...TIERS.map(poiLayer));
  added.push(houseNumbers(), peaks());
  style.layers.splice(Math.min(insertAt, style.layers.length), 0, ...added);

  if (!o.buildings) style.layers = style.layers.filter((l) => l.id !== 'building-3d');

  if (o.trafficUrl) {
    style.sources.traffic = { type: 'raster', tiles: [o.trafficUrl], tileSize: 256, maxzoom: 18, attribution: 'Traffic © TomTom' };
    const first = style.layers.findIndex((l) => l.type === 'symbol');
    // above the roads and below every name, so jams colour the streets without hiding labels
    style.layers.splice(first < 0 ? style.layers.length : first, 0, {
      id: `${OURS}traffic`,
      type: 'raster',
      source: 'traffic',
      minzoom: 9,
      paint: { 'raster-opacity': 0.88, 'raster-fade-duration': 150 },
    });
  }

  if (o.look === 'terrain') {
    style.sources.relief = { type: 'raster-dem', tiles: [RELIEF], tileSize: 256, maxzoom: 14, encoding: 'terrarium', attribution: 'Terrain: Mapzen, USGS, NASA' };
    const road = style.layers.findIndex(isRoad);
    style.layers.splice(road < 0 ? 1 : road, 0, {
      id: `${OURS}relief`,
      type: 'hillshade',
      source: 'relief',
      paint: { 'hillshade-exaggeration': 0.55, 'hillshade-shadow-color': '#4b3f36', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#8a7968' },
    });
  }

  if (o.look === 'hybrid') {
    style.sources.imagery = { type: 'raster', tiles: [IMAGERY], tileSize: 256, maxzoom: 19, attribution: 'Imagery: Esri, Maxar, Earthstar Geographics' };
    // photos replace the drawn ground; roads stay as thin light lines, and names, places and traffic stay on top
    const keep = (l: Layer) => l.type === 'symbol' || l.id.startsWith(OURS) || (l.type === 'line' && /^(road|bridge|tunnel)_/.test(l.id) && !l.id.includes('casing'));
    style.layers = [
      { id: `${OURS}photo`, type: 'raster', source: 'imagery' },
      ...style.layers.filter(keep).map((l): Layer => {
        if (l.type === 'line') return { ...l, paint: { ...l.paint, 'line-color': '#ffffff', 'line-opacity': 0.55 } };
        if (l.type === 'symbol') return { ...l, paint: { ...l.paint, 'text-color': '#ffffff', 'text-halo-color': 'rgba(0,0,0,0.75)', 'text-halo-width': 1.4 } };
        return l;
      }),
    ];
  }
  return style;
}

/** A short text that changes whenever the options change, for caching built styles. */
export function styleKey(o: StyleOptions): string {
  return [o.look, o.pois ? 'p' : '-', o.buildings ? 'b' : '-', o.businesses && o.placesUrl ? o.placesUrl : '-', o.trafficUrl ? 't' : '-'].join('|');
}
