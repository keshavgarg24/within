import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromBase64, toBase64 } from '../bytes.ts';
import { newKeys, open, publicDevice, rotate, safetyNumber, seal, verifyDevice } from './crypto.ts';

const at = { room: 'room-1', sender: 'alice' };

test('base64 matches the standard for every length', () => {
  for (let n = 0; n < 40; n++) {
    const b = new Uint8Array(n).map((_, i) => (i * 37 + n) & 0xff);
    assert.equal(toBase64(b), Buffer.from(b).toString('base64'));
    assert.deepEqual(fromBase64(toBase64(b)), b);
  }
});

test('only the phones a message was sealed to can read it', () => {
  const alice = newKeys();
  const bob = newKeys();
  const eve = newKeys();
  const env = seal({ body: 'see you at 6 🙂' }, at, alice, [publicDevice(bob)]);
  assert.deepEqual(open(env, at, bob), { body: 'see you at 6 🙂' });
  assert.deepEqual(open(env, at, alice), { body: 'see you at 6 🙂' }); // the sender keeps their own copy
  assert.equal(open(env, at, eve), null);
  assert.ok(!JSON.stringify(env).includes('see you'));
});

test('a message cannot be moved, renamed or altered', () => {
  const alice = newKeys();
  const bob = newKeys();
  const env = seal({ body: 'hi' }, at, alice, [publicDevice(bob)]);
  assert.equal(open(env, { ...at, room: 'room-2' }, bob), null);
  assert.equal(open(env, { ...at, sender: 'mallory' }, bob), null);
  const c = fromBase64(env.c);
  c[0]! ^= 1;
  assert.equal(open({ ...env, c: toBase64(c) }, at, bob), null);
  // the server cannot substitute its own key for the sender's
  const server = newKeys();
  assert.equal(open({ ...env, sk: { ...env.sk, pub: publicDevice(server).pub } }, at, bob), null);
});

test('a key that is not signed by its identity is never used', () => {
  const alice = newKeys();
  const bob = publicDevice(newKeys());
  const forged = { ...bob, pub: publicDevice(newKeys()).pub };
  assert.equal(verifyDevice(bob), true);
  assert.equal(verifyDevice(forged), false);
  assert.equal(seal({ body: 'x' }, at, alice, [forged]).w[forged.device_id], undefined);
});

test('keys rotate weekly and recent weeks still open', () => {
  const alice = newKeys(0);
  let bob = newKeys(0);
  const early = seal({ body: 'early' }, at, alice, [publicDevice(bob)]);
  assert.equal(rotate(bob, 1000), bob);
  const day = 24 * 3600_000;
  for (let week = 1; week <= 5; week++) bob = rotate(bob, week * 7 * day);
  assert.deepEqual(open(early, at, bob), { body: 'early' });
  bob = rotate(bob, 42 * day);
  assert.equal(open(early, at, bob), null);
});

test('both sides see the same safety number', () => {
  const a = newKeys().signPub;
  const b = newKeys().signPub;
  assert.equal(safetyNumber([a], [b]), safetyNumber([b], [a]));
  assert.notEqual(safetyNumber([a], [b]), safetyNumber([a], [newKeys().signPub]));
  assert.match(safetyNumber([a], [b]), /^(\d{5} ){11}\d{5}$/);
});
