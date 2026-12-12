import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanPlacesUrl, KNOWN_RELEASE, placesFileFor, validRelease } from './places.ts';

test('the places file address carries the release date', () => {
  assert.equal(placesFileFor('2026-11-18.0'), 'pmtiles://https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/2026-11-18.0/places.pmtiles');
  assert.ok(validRelease(KNOWN_RELEASE));
});

test('only real release names are accepted', () => {
  for (const ok of ['2026-11-18.0', '2027-01-20']) assert.ok(validRelease(ok), ok);
  for (const bad of ['latest', '../../etc', '2026-11-18.0/../x', '', undefined, 20261118, null]) assert.ok(!validRelease(bad), String(bad));
});

test('a remote places setting must be an https .pmtiles address', () => {
  assert.equal(cleanPlacesUrl('https://tiles.example.com/in.pmtiles'), 'pmtiles://https://tiles.example.com/in.pmtiles');
  assert.equal(cleanPlacesUrl('pmtiles://https://tiles.example.com/in.pmtiles'), 'pmtiles://https://tiles.example.com/in.pmtiles');
  for (const bad of ['http://tiles.example.com/in.pmtiles', 'file:///data/in.pmtiles', 'https://tiles.example.com/in.json', 'javascript:1', 'https://a b/x.pmtiles', '', '   ', undefined]) {
    assert.equal(cleanPlacesUrl(bad as string | undefined), undefined, String(bad));
  }
});
