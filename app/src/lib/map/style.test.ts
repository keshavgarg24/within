import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { osmIcons } from './categories.ts';
import { placesFileFor } from './places.ts';
import { buildStyle, OURS, PLACE_LAYERS, styleKey, type Layer, type Style, type StyleOptions } from './style.ts';

const base: Style = JSON.parse(readFileSync(new URL('./fixtures/liberty.json', import.meta.url), 'utf8'));
const sprite: string[] = JSON.parse(readFileSync(new URL('./fixtures/sprite-names.json', import.meta.url), 'utf8'));

const all: StyleOptions = { look: 'street', pois: true, buildings: true, businesses: true, placesUrl: placesFileFor('2026-11-18.0'), trafficUrl: 'https://within.example/map/traffic/T/{z}/{x}/{y}.png' };
const ids = (s: Style) => s.layers.map((l) => l.id);
const ours = (s: Style) => s.layers.filter((l) => l.id.startsWith(OURS));

test('every combination of options yields a style MapLibre accepts', () => {
  for (const look of ['street', 'hybrid', 'terrain'] as const) {
    for (const pois of [true, false]) {
      for (const buildings of [true, false]) {
        for (const businesses of [true, false]) {
          for (const trafficUrl of [all.trafficUrl, null]) {
            const s = buildStyle(base, { ...all, look, pois, buildings, businesses, trafficUrl });
            const errors = validateStyleMin(s as never);
            assert.deepEqual(errors.map((e: { message: string }) => e.message), [], `${look} pois=${pois} b=${buildings} biz=${businesses} traffic=${!!trafficUrl}`);
          }
        }
      }
    }
  }
});

test('layer ids are unique and every layer reads an existing source', () => {
  const s = buildStyle(base, all);
  assert.equal(new Set(ids(s)).size, s.layers.length);
  for (const l of s.layers) if (l.source) assert.ok(s.sources[l.source], `${l.id} -> ${l.source}`);
});

test('the base style is never changed', () => {
  const before = JSON.stringify(base);
  buildStyle(base, all);
  buildStyle(base, { ...all, look: 'hybrid' });
  assert.equal(JSON.stringify(base), before);
});

test("Liberty's late place layers are replaced by earlier tiers, transit stays", () => {
  const s = buildStyle(base, all);
  for (const old of ['poi_r1', 'poi_r7', 'poi_r20']) assert.ok(!ids(s).includes(old), old);
  assert.ok(ids(s).includes('poi_transit'));
  const first = s.layers.filter((l) => l.id.startsWith('w-poi-')).map((l) => l.minzoom ?? 99);
  assert.ok(Math.min(...first) <= 13, 'landmarks show before street level');
  const baseFirst = Math.min(...base.layers.filter((l) => /^poi_r\d+$/.test(l.id)).map((l) => l.minzoom ?? 99));
  assert.ok(Math.min(...first) < baseFirst - 1, 'much earlier than before');
});

test('within a tier the rank bands follow each other without gaps or overlaps', () => {
  const s = buildStyle(base, all);
  for (const tier of ['a', 'b', 'c']) {
    const bands = s.layers
      .filter((l) => l.id.startsWith(`w-poi-${tier}`))
      .map((l) => {
        const f = l.filter as unknown[][];
        return [f[3]![2] as number, f[4]![2] as number];
      })
      .sort((x, y) => x[0]! - y[0]!);
    assert.equal(bands[0]![0], 0, `${tier} starts at rank 0`);
    for (let i = 1; i < bands.length; i++) assert.equal(bands[i]![0], bands[i - 1]![1], `${tier} band ${i}`);
    assert.ok(bands[bands.length - 1]![1] >= 1e6, `${tier} reaches the least important places`);
  }
});

test('later bands of a tier appear at later zooms than earlier ones', () => {
  const s = buildStyle(base, all);
  const b = (id: string) => s.layers.find((l) => l.id === id)!.minzoom!;
  assert.ok(b('w-poi-b1') < b('w-poi-b2') && b('w-poi-b2') < b('w-poi-b3'));
  assert.ok(b('w-poi-a1') < b('w-poi-a2'));
  assert.ok(b('w-poi-c1') < b('w-poi-c2'));
  assert.ok(b('w-poi-b2') < b('w-poi-d') && b('w-poi-c1') < b('w-poi-d'));
});

test('every icon is a picture the sprite really has', () => {
  for (const [, icon] of osmIcons()) assert.ok(sprite.includes(icon), icon);
  const s = buildStyle(base, all);
  const peak = s.layers.find((l) => l.id === 'w-peak')!;
  assert.ok(sprite.includes((peak.layout as Record<string, string>)['icon-image']!));
  const match = (s.layers.find((l) => l.id === 'w-poi-b1')!.layout as Record<string, unknown[]>)['icon-image']!;
  assert.equal(match[match.length - 1], 'dot_11');
  assert.ok(sprite.includes('dot_11'));
});

test('places can be switched off while transit and names stay', () => {
  const s = buildStyle(base, { ...all, pois: false, businesses: false });
  assert.equal(s.layers.filter((l) => l.id.startsWith('w-poi-')).length, 0);
  assert.ok(ids(s).includes('poi_transit') && ids(s).includes('label_city'));
  assert.equal(s.sources.overture, undefined);
});

test('businesses need a places address', () => {
  const none = buildStyle(base, { ...all, businesses: true, placesUrl: undefined });
  assert.equal(none.sources.overture, undefined);
  assert.equal(none.layers.some((l) => l.id.startsWith('w-biz')), false);
  const on = buildStyle(base, all);
  assert.equal((on.sources.overture as { url: string }).url, all.placesUrl);
  assert.ok(ids(on).includes('w-biz-dot') && ids(on).includes('w-biz-label'));
});

test('businesses sit under the street places so an OpenStreetMap label wins a collision', () => {
  const s = ids(buildStyle(base, all));
  assert.ok(s.indexOf('w-biz-label') < s.indexOf('w-poi-b1'));
  assert.ok(s.indexOf('w-poi-d') < s.indexOf('label_city'));
});

test('the business filter hides closed, low-confidence and office-type places', () => {
  const s = buildStyle(base, all);
  const filter = JSON.stringify(s.layers.find((l) => l.id === 'w-biz-dot')!.filter);
  assert.match(filter, /"confidence"/);
  assert.match(filter, /operating_status/);
  assert.match(filter, /"closed"/);
  assert.ok(!filter.includes('professional_service') && !filter.includes('b2b_service'));
  assert.ok(filter.includes('restaurant'));
});

test('3D buildings can be switched off', () => {
  assert.ok(ids(buildStyle(base, all)).includes('building-3d'));
  assert.ok(!ids(buildStyle(base, { ...all, buildings: false })).includes('building-3d'));
});

test('traffic goes above the roads and below every name', () => {
  const s = buildStyle(base, all);
  const at = ids(s).indexOf('w-traffic');
  assert.ok(at > ids(s).indexOf('road_motorway'), 'above roads');
  assert.ok(s.layers.slice(0, at).every((l) => l.type !== 'symbol'), 'no label below it');
  assert.equal((s.sources.traffic as { tiles: string[] }).tiles[0], all.trafficUrl);
  assert.ok(!buildStyle(base, { ...all, trafficUrl: null }).layers.some((l) => l.id === 'w-traffic'));
});

test('hybrid keeps photos underneath, our layers and every name on top', () => {
  const s = buildStyle(base, { ...all, look: 'hybrid' });
  assert.equal(s.layers[0]!.id, 'w-photo');
  for (const id of PLACE_LAYERS) assert.ok(ids(s).includes(id), `${id} survives in hybrid`);
  assert.ok(ids(s).includes('w-traffic'));
  assert.ok(s.layers.some((l) => l.id === 'label_city'));
  assert.equal(s.layers.filter((l) => l.type === 'fill').length, 0, 'drawn ground is replaced by the photos');
  const text = s.layers.find((l) => l.id === 'w-poi-b1')!.paint as Record<string, unknown>;
  assert.equal(text['text-color'], '#ffffff');
});

test('terrain adds shaded relief under the roads', () => {
  const s = buildStyle(base, { ...all, look: 'terrain' });
  const relief = ids(s).indexOf('w-relief');
  assert.ok(relief > 0 && relief < ids(s).findIndex((id) => id.startsWith('road_')));
});

test('house numbers and mountain peaks are added', () => {
  const s = buildStyle(base, all);
  assert.ok(ids(s).includes('w-housenumber') && ids(s).includes('w-peak'));
  assert.equal(ours(s).filter((l) => l.type === 'symbol' && l['source-layer'] === 'housenumber').length, 1);
});

test('a place the map has not ranked still shows, as the least important', () => {
  const l = buildStyle(base, all).layers.find((x: Layer) => x.id === 'w-poi-b3')!;
  assert.match(JSON.stringify(l.filter), /"coalesce",\["get","rank"\],999/);
});

test('the cache key changes with every option', () => {
  const keys = new Set([
    styleKey(all), styleKey({ ...all, look: 'hybrid' }), styleKey({ ...all, pois: false }), styleKey({ ...all, buildings: false }),
    styleKey({ ...all, businesses: false }), styleKey({ ...all, trafficUrl: null }), styleKey({ ...all, placesUrl: placesFileFor('2027-01-20.0') }),
  ]);
  assert.equal(keys.size, 7);
});
