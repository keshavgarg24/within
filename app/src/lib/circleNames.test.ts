import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameIdeas } from './circleNames.ts';

test('family ideas lead with the family name', () => {
  const ideas = nameIdeas('family', 'Garg');
  assert.equal(ideas[0], 'The Gargs');
  assert.equal(new Set(ideas).size, ideas.length);
});

test('every kind returns a few distinct ideas', () => {
  for (const k of ['family', 'friends', 'other'] as const) assert.ok(nameIdeas(k).length >= 3);
});
