import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bigEmojiCount, quickPhrase, dropLast, clockTime, firstLink, gifUrl, keptMentions, mentionQuery, previewText, tickFor } from './text.ts';

test('only short emoji messages are shown large', () => {
  assert.equal(bigEmojiCount('😂'), 1);
  assert.equal(bigEmojiCount('👨‍👩‍👧‍👦 ❤️'), 2);
  assert.equal(bigEmojiCount('🇮🇳👍🏽🎉'), 3);
  assert.equal(bigEmojiCount('😂😂😂😂'), 0);
  assert.equal(bigEmojiCount('ok 👍'), 0);
  assert.equal(bigEmojiCount('1234'), 0);
});

test('mentions are found while typing and kept only if still in the text', () => {
  assert.deepEqual(mentionQuery('hey @As', 7), { start: 4, query: 'as' });
  assert.equal(mentionQuery('mail a@b.com', 12), null);
  const picked = [{ id: '1', label: 'Asha', type: 'user' as const }, { id: 'all', label: 'everyone', type: 'all' as const }];
  assert.deepEqual(keptMentions('@Asha hi', picked), { mentions: ['1'], mention_roles: [], mention_all: false });
});

test('previews, times and links', () => {
  assert.equal(clockTime(3725), '1:02:05');
  assert.equal(previewText({ kind: 'voice', body: '', meta: { duration: 9 }, deleted: false }), '🎤 Voice message (0:09)');
  assert.equal(previewText({ kind: 'text', body: 'x', meta: {}, deleted: true }), 'This message was deleted');
  assert.equal(firstLink('see https://example.com/a. ok'), 'https://example.com/a');
});

test('ticks turn blue only when everyone has read', () => {
  const room = (read: number[]) => ({ members: [{ id: 'me', read: 9, delivered: 9 }, ...read.map((r, i) => ({ id: `u${i}`, read: r, delivered: 5 }))] }) as never;
  const m = { id: 5 } as never;
  assert.equal(tickFor(m, room([5, 5]), 'me'), 'read');
  assert.equal(tickFor(m, room([5, 0]), 'me'), 'delivered');
  assert.equal(tickFor({ id: 0 } as never, room([0]), 'me'), 'sending');
});

test('only GIPHY addresses are loaded from a message', () => {
  assert.equal(gifUrl({ kind: 'gif', meta: { url: 'https://media1.giphy.com/a.webp' } }), 'https://media1.giphy.com/a.webp');
  assert.equal(gifUrl({ kind: 'gif', meta: { url: 'https://giphy.com.evil.example/a.webp' } }), null);
  assert.equal(gifUrl({ kind: 'text', meta: { url: 'https://media1.giphy.com/a.webp' } }), null);
});

test('delete removes one whole emoji', () => {
  assert.equal(dropLast('hi 👨‍👩‍👧'), 'hi ');
  assert.equal(dropLast('a🇮🇳'), 'a');
  assert.equal(dropLast('ok👍🏽'), 'ok');
  assert.equal(dropLast('❤️'), '');
  assert.equal(dropLast('1️⃣'), '');
  assert.equal(dropLast('ab'), 'a');
  assert.equal(dropLast(''), '');
});

test('short greetings become picture cards, sentences stay text', () => {
  assert.equal(quickPhrase('love ya')?.emoji, '🥰');
  assert.equal(quickPhrase("What's up?")?.emoji, '👋');
  assert.equal(quickPhrase('Thank you!')?.emoji, '🙏');
  assert.equal(quickPhrase('love ya, call me when you land'), null);
  assert.equal(quickPhrase('okay then see you at the station tonight'), null);
});
