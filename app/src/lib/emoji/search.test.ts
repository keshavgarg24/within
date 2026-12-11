import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { emojiId, emojiImage, fromId } from './providers.ts';
import { index, search, type Emoji } from './search.ts';

const require = createRequire(import.meta.url);
const all = index((require('emojibase-data/en/compact.json') as Emoji[]).filter((e) => e.group !== undefined && e.group !== 2), require('emojibase-data/en/shortcodes/emojibase.json'));

test('search finds by name, alias and everyday words', () => {
  assert.equal(search(all, 'pizza')[0]!.unicode, '🍕');
  assert.ok(search(all, 'lol').length > 0);
  assert.ok(search(all, 'india').some((e) => e.unicode === '🇮🇳'));
  assert.ok(search(all, 'thumbs').some((e) => e.unicode.startsWith('👍')));
  assert.equal(search(all, '').length, 0);
  assert.equal(search(all, 'zzqqxx').length, 0);
});

test('every emoji maps to an id and back, including joined ones', () => {
  for (const e of all) for (const u of [e.unicode, ...(e.skins ?? []).map((s) => s.unicode)]) assert.equal(fromId(emojiId(u)), u);
  assert.equal(emojiImage('tw', emojiId('👨‍👩‍👧')), 'https://cdn.jsdelivr.net/gh/realityripple/emoji@15.1.1/twemoji/1f468-200d-1f469-200d-1f467.png');
  assert.equal(emojiImage('apple', '1f600'), null);
  assert.equal(emojiImage('tw', '../../etc'), null);
});
