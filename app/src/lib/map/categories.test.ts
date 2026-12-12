import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { describePlace, GROUPS, osmClasses, osmGroup, osmIcons, overtureCategories, overtureGroup, overtureLists, readable, SPRITE } from './categories.ts';

const spriteNames: string[] = JSON.parse(readFileSync(new URL('./fixtures/sprite-names.json', import.meta.url), 'utf8'));

// a real place from the Overture tile around Connaught Place, Delhi (properties arrive as JSON text)
const overture = {
  '@name': 'Sharekhan',
  basic_category: 'financial_service',
  confidence: 0.77,
  addresses: '[{"country":"IN","freeform":"No A25/58, 2nd Floor,Middle Circle","locality":"New Delhi","postcode":"110001","region":"IN-DL"}]',
  phones: '["+911143115448"]',
  websites: '["https://stockbroker.example/"]',
  taxonomy: '{"primary":"financial_service","hierarchy":["services_and_business","financial_service"]}',
};

test('an Overture place becomes a readable card', () => {
  const p = describePlace({ ...overture, basic_category: 'restaurant', brand: '{"names":{"primary":"Chai Point"}}' }, 28.63, 77.21)!;
  assert.equal(p.name, 'Sharekhan');
  assert.equal(p.category, 'Restaurant');
  assert.equal(p.group, 'food');
  assert.equal(p.address, 'No A25/58, 2nd Floor,Middle Circle, New Delhi, 110001');
  assert.equal(p.phone, '+911143115448');
  assert.equal(p.website, 'https://stockbroker.example/');
  assert.equal(p.brand, 'Chai Point');
  assert.equal(p.source, 'overture');
});

test('damaged or missing Overture fields never break the card', () => {
  const p = describePlace({ '@name': 'Corner shop', basic_category: 'shopping', addresses: 'not json', phones: '', websites: '[', taxonomy: '{' }, 1, 2)!;
  assert.equal(p.name, 'Corner shop');
  assert.equal(p.address, undefined);
  assert.equal(p.phone, undefined);
  assert.equal(p.website, undefined);
  assert.equal(describePlace({ basic_category: 'shopping' }, 1, 2), null, 'a place without a name is not shown');
});

test('a website must be a web address', () => {
  for (const bad of ['javascript:alert(1)', 'tel:100', 'intent://x#Intent;end', 'ftp://x', 'within://join/ABC']) {
    assert.equal(describePlace({ ...overture, websites: JSON.stringify([bad]) }, 1, 2)!.website, undefined, bad);
  }
  assert.equal(describePlace({ ...overture, websites: '["http://ok.example"]' }, 1, 2)!.website, 'http://ok.example');
});

test('an OpenStreetMap place uses the English name and its class', () => {
  const p = describePlace({ class: 'pharmacy', subclass: 'pharmacy', name: 'दवाखाना', name_en: 'Medico' }, 12.9, 77.6)!;
  assert.equal(p.name, 'Medico');
  assert.equal(p.category, 'Pharmacy');
  assert.equal(p.group, 'health');
  assert.equal(p.source, 'osm');
  assert.equal(describePlace({ class: 'shop', subclass: 'books', name: 'Page One' }, 1, 2)!.category, 'Books');
  assert.equal(describePlace({ class: 'shop' }, 1, 2), null);
});

test('bad coordinates are refused', () => {
  assert.equal(describePlace({ class: 'cafe', name: 'x' }, NaN, 2), null);
});

test('category ids are shown as words', () => {
  assert.equal(readable('fashion_and_apparel_store'), 'Fashion & apparel store');
  assert.equal(readable('bank_or_credit_union'), 'Bank / credit union');
  assert.equal(readable(undefined), 'Place');
});

test('every icon the map asks for exists in the real OpenFreeMap sprite', () => {
  for (const [cls, icon] of osmIcons()) assert.ok(spriteNames.includes(icon), `${cls} -> ${icon}`);
  for (const name of SPRITE) assert.ok(spriteNames.includes(name) || spriteNames.includes(`${name}_11`), name);
});

test('street clutter is never drawn and no class sits in two tiers', () => {
  const all = (['a', 'b', 'c', 'd'] as const).flatMap((t) => osmClasses(t));
  for (const noise of ['gate', 'waste_basket', 'bollard', 'bicycle_parking', 'lift_gate', 'cycle_barrier', 'bench']) assert.ok(!all.includes(noise), noise);
  assert.equal(new Set(all).size, all.length);
  assert.ok(osmClasses('a').includes('hospital') && osmClasses('b').includes('restaurant'));
});

test('office-type Overture categories are left out, everyday ones are kept', () => {
  const kept = overtureCategories();
  for (const noise of ['professional_service', 'real_estate_service', 'corporate_or_business_office', 'b2b_service', 'manufacturer', 'event_or_party_service']) assert.ok(!kept.includes(noise), noise);
  for (const good of ['restaurant', 'hospital', 'pharmacy_and_drug_store', 'hindu_place_of_worship', 'bank_or_credit_union', 'hotel']) assert.ok(kept.includes(good), good);
  assert.equal(overtureGroup('cafe'), 'food');
  assert.equal(overtureGroup('b2b_service'), undefined);
  assert.equal(osmGroup('railway'), 'move');
});

test('each Overture category belongs to exactly one group, and every group has a colour', () => {
  const seen = new Set<string>();
  for (const [g, cats] of overtureLists()) {
    assert.match(GROUPS[g].color, /^#[0-9A-F]{6}$/i);
    for (const c of cats) {
      assert.ok(!seen.has(c), `${c} listed twice`);
      seen.add(c);
    }
  }
});
