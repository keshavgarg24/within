import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocationFilter, type Fix, metres } from './locationFilter.ts';

// a small repeatable source of "random" noise, so the tests never flake
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296 - 0.5; // -0.5 .. 0.5
  };
}
const M_LAT = 1 / 111320; // degrees of latitude per metre
const at = (northM: number, eastM: number, base = { lat: 12.97, lng: 77.59 }) => ({ lat: base.lat + northM * M_LAT, lng: base.lng + (eastM * M_LAT) / Math.cos((base.lat * Math.PI) / 180) });
const fix = (sec: number, north: number, east: number, accuracy = 10, speed: number | null = 0): Fix => ({ ts: 1_700_000_000_000 + sec * 1000, ...at(north, east), accuracy, speed });

test('duplicates, late fixes and nonsense are dropped', () => {
  const f = createLocationFilter();
  assert.ok(f.accept(fix(0, 0, 0)));
  assert.equal(f.accept(fix(0, 0, 0)), null, 'same time');
  assert.ok(f.accept(fix(5, 0, 0)));
  assert.equal(f.accept(fix(3, 0, 0)), null, 'older than the last');
  assert.equal(f.accept({ ...fix(9, 0, 0), lat: NaN }), null);
  assert.equal(f.accept({ ...fix(9, 0, 0), lat: 95 }), null);
});

test('a very vague fix is ignored while a good one is recent, but taken when it is all there is', () => {
  const f = createLocationFilter();
  f.accept(fix(0, 0, 0, 8));
  assert.equal(f.accept(fix(10, 30, 0, 400)), null);
  const f2 = createLocationFilter();
  assert.ok(f2.accept(fix(0, 0, 0, 400)), 'first fix is kept however vague');
  const f3 = createLocationFilter();
  f3.accept(fix(0, 0, 0, 8));
  assert.ok(f3.accept(fix(200, 0, 0, 400)), 'after a long silence a vague fix is better than nothing');
});

test('an impossible jump from a vague fix is ignored, a precise one is believed', () => {
  const f = createLocationFilter();
  f.accept(fix(0, 0, 0, 8));
  assert.equal(f.accept(fix(2, 5000, 0, 60)), null, '5 km in 2 s from a 60 m fix');
  const g = createLocationFilter();
  g.accept(fix(0, 0, 0, 8));
  assert.ok(g.accept(fix(2, 300, 0, 6, 80)), 'a precise fix at high speed is real (a plane, a bullet train)');
});

test('a phone that really moved far is never ignored for long', () => {
  const f = createLocationFilter();
  f.accept(fix(0, 0, 0, 8));
  const results = [1, 2, 3, 4].map((i) => f.accept(fix(i * 2, 9000, 0, 60)));
  assert.deepEqual(results.map((r) => r === null), [true, true, true, false], 'accepted on the 4th in a row');
});

test('a person standing still stops jittering and settles on the real place', () => {
  const r = rng(7);
  const f = createLocationFilter();
  const out: Fix[] = [];
  const raw: Fix[] = [];
  for (let i = 0; i < 80; i++) {
    const x = fix(i * 5, r() * 40, r() * 40, 25, 0); // +-20 m of wander around the true spot, phone says speed 0
    raw.push(x);
    const o = f.accept(x);
    if (o) out.push(o);
  }
  assert.ok(out.length >= 78);
  const step = (list: Fix[]) => Math.max(...list.slice(1).map((p, i) => metres(list[i]!, p)));
  assert.ok(step(raw.slice(10)) > 12, 'the raw fixes really do jump around');
  assert.ok(step(out.slice(10)) < 2, `the shown position moves at most ${step(out.slice(10)).toFixed(1)} m per fix`);
  assert.ok(metres(out[out.length - 1]!, at(0, 0)) < 12, 'and ends up close to the real spot');
});

test('without a reported speed a phone is never held in place', () => {
  const f = createLocationFilter();
  let last: Fix | null = null;
  for (let i = 0; i < 20; i++) last = f.accept(fix(i * 5, i * 7, 0, 8, null)); // walking north at 1.4 m/s, no speed given
  assert.ok(metres(last!, at(19 * 7, 0)) < 1, 'follows the walker exactly');
});

test('a walker or driver is followed with no lag at all', () => {
  const r = rng(11);
  const f = createLocationFilter();
  for (let i = 0; i < 60; i++) {
    const raw = fix(i * 5, i * 7 + r() * 20, r() * 20, 12, 1.4);
    const out = f.accept(raw)!;
    assert.equal(out.lat, raw.lat);
    assert.equal(out.lng, raw.lng);
  }
});

test('someone who stops for a while is held, then released when they walk on', () => {
  const f = createLocationFilter();
  for (let i = 0; i < 12; i++) f.accept(fix(i * 5, 0, 0, 10, 0));
  const held = f.accept(fix(60, 9, 3, 10, 0))!; // a wobble of 9 m while "standing"
  assert.ok(metres(held, at(0, 0)) < 4, 'wobble is absorbed');
  const out = f.accept(fix(65, 20, 3, 8, 1.6))!; // now walking
  assert.ok(metres(out, at(20, 3)) < 0.5, 'the moment they move, the fix is believed');
});

test('a car at 20 m/s is not held back by the smoothing', () => {
  const f = createLocationFilter();
  let out: Fix | null = null;
  for (let i = 0; i < 40; i++) out = f.accept(fix(i, i * 20, 0, 6, 20));
  const truth = at(39 * 20, 0);
  assert.ok(metres(out!, truth) < 6, `lag ${metres(out!, truth).toFixed(1)} m`);
});

test('after the phone starts moving again it leaves the anchor', () => {
  const f = createLocationFilter();
  for (let i = 0; i < 10; i++) f.accept(fix(i * 5, 0, 0, 10, 0));
  let out: Fix | null = null;
  for (let i = 10; i < 30; i++) out = f.accept(fix(i * 5, (i - 9) * 8, 0, 8, 1.6));
  assert.ok(metres(out!, at(20 * 8, 0)) < 15, 'walking away from where it stood');
});

test('reset forgets everything', () => {
  const f = createLocationFilter();
  f.accept(fix(100, 0, 0, 8));
  f.reset();
  assert.ok(f.accept(fix(1, 0, 0, 8)), 'an older timestamp is fine after a reset');
});

test('the cleaned fix keeps the phone\'s own speed, heading and time', () => {
  const f = createLocationFilter();
  const o = f.accept({ ...fix(0, 0, 0, 9, 3.2), heading: 120 })!;
  assert.equal(o.speed, 3.2);
  assert.equal(o.heading, 120);
  assert.equal(o.ts, 1_700_000_000_000);
});
