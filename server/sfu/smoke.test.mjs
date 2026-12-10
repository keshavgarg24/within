// Starts the media server and walks two people through a call with mediasoup-client's fake handler: the same
// signalling the app performs, without real audio or a phone.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import { Device } from 'mediasoup-client';
import { FakeHandler } from 'mediasoup-client/handlers/FakeHandler';
import * as fakeParameters from 'mediasoup-client/fakeParameters';
import { FakeMediaStreamTrack } from 'fake-mediastreamtrack';

const SECRET = 'smoke-test-secret-0123456789abcdef';
const PORT = 14443;
let server;

before(async () => {
  server = spawn(process.execPath, ['index.mjs'], {
    cwd: new URL('.', import.meta.url),
    env: { ...process.env, SFU_SECRET: SECRET, SFU_PORT: String(PORT), ANNOUNCED_IP: '127.0.0.1', RTC_PORT: '41000', WORKERS: '1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (d) => String(d).includes('ready') && resolve());
    server.on('exit', (code) => reject(new Error(`media server exited ${code}`)));
  });
});
// wait for the server to be gone, so a forced exit cannot leave it holding the port
after(async () => {
  const gone = new Promise((resolve) => server.once('exit', resolve));
  server.kill('SIGKILL');
  await gone;
});
process.on('exit', () => server?.kill('SIGKILL'));

async function rpc(op, peer, data, call = 'call-1', secret = SECRET) {
  const res = await fetch(`http://127.0.0.1:${PORT}/rpc`, {
    method: 'POST',
    headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
    body: JSON.stringify({ op, call, peer, data }),
  });
  return { status: res.status, body: await res.json() };
}
const ok = async (...args) => {
  const r = await rpc(...args);
  assert.equal(r.status, 200, `${args[0]}: ${JSON.stringify(r.body)}`);
  return r.body;
};

async function join(peer) {
  const media = await ok('join', peer);
  const device = await Device.factory({ handlerFactory: FakeHandler.createFactory(fakeParameters) });
  await device.load({ routerRtpCapabilities: media.rtpCapabilities });
  const send = device.createSendTransport(media.send);
  const recv = device.createRecvTransport(media.recv);
  for (const t of [send, recv]) t.on('connect', ({ dtlsParameters }, done, fail) => ok('connect', peer, { transportId: t.id, dtlsParameters }).then(done, fail));
  send.on('produce', ({ kind, rtpParameters }, done, fail) => ok('produce', peer, { transportId: send.id, kind, rtpParameters }).then((r) => done({ id: r.producerId }), fail));
  return { media, device, send, recv };
}

test('two people can talk and a stranger cannot drive the server', async () => {
  assert.equal((await rpc('join', 'x', {}, 'call-1', 'wrong-secret-wrong-secret-xx')).status, 401);
  assert.equal((await rpc('nonsense', 'x')).status, 400);

  const asha = await join('asha');
  await asha.send.produce({ track: new FakeMediaStreamTrack({ kind: 'audio' }), codecOptions: { opusFec: true, opusDtx: true } });

  const ravi = await join('ravi');
  assert.equal(ravi.media.producers.length, 1);
  assert.equal(ravi.media.producers[0].peer, 'asha');
  const info = await ok('consume', 'ravi', { producerId: ravi.media.producers[0].producerId, rtpCapabilities: ravi.device.recvRtpCapabilities });
  const consumer = await ravi.recv.consume(info);
  await ok('resume', 'ravi', { consumerId: consumer.id });
  assert.ok((await ok('restartIce', 'ravi', { transportId: ravi.recv.id })).iceParameters.usernameFragment);

  // nobody can use another person's transport
  assert.equal((await rpc('restartIce', 'ravi', { transportId: asha.recv.id })).status, 404);

  await ok('silence', 'asha');
  assert.deepEqual(await ok('producers', 'ravi'), []);
  await ok('leave', 'asha');
  await ok('leave', 'ravi');
  assert.equal((await rpc('producers', 'ravi')).status, 404);
});
