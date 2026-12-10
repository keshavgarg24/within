import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changes, PROFILES, scheduledProfile } from './profiles.ts';

test('a preview lists only what would change', () => {
  const std = PROFILES[0]!;
  assert.equal(changes({ rules: std.rules, prefs: std.prefs, device: std.device }, std).length, 0);
  const diff = changes({ rules: std.rules, prefs: std.prefs, device: std.device }, PROFILES[2]!);
  assert.ok(diff.some((c) => c.label === 'Last seen' && c.from === 'Everyone' && c.to === 'Nobody'));
});

test('scheduled profiles follow hours and weekdays, including overnight', () => {
  const list = [{ profile: 'work', from: 9, to: 18, weekdaysOnly: true }, { profile: 'discreet', from: 22, to: 7, weekdaysOnly: false }];
  assert.equal(scheduledProfile(list, new Date(2026, 11, 11, 10)), 'work'); // a Friday
  assert.equal(scheduledProfile(list, new Date(2026, 11, 12, 10)), null); // Saturday
  assert.equal(scheduledProfile(list, new Date(2026, 11, 12, 23)), 'discreet');
  assert.equal(scheduledProfile(list, new Date(2026, 11, 12, 3)), 'discreet');
});
