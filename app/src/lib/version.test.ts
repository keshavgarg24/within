import assert from 'node:assert/strict';
import { test } from 'node:test';
import { olderThan } from './version.ts';

test('versions compare by number, not by text', () => {
  assert.equal(olderThan('0.9.0', '0.10'), true);
  assert.equal(olderThan('0.10', '0.9'), false);
  assert.equal(olderThan('1.0', '1.0.0'), false);
  assert.equal(olderThan('0.5.0', '0.5.1'), true);
});
