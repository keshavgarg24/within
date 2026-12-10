// The media server for audio calls: a mediasoup SFU. It forwards each speaker's audio to the others and never mixes
// or decodes it, so one small server carries many calls.
//
// It knows nothing about users. The Go API authenticates people, decides what they may do and then drives this process
// over a private HTTP port with a shared secret. Only the media ports are reachable from the internet.
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import os from 'node:os';
import * as mediasoup from 'mediasoup';

const env = process.env;
const SECRET = env.SFU_SECRET ?? '';
const CONTROL_HOST = env.SFU_HOST ?? '127.0.0.1';
const CONTROL_PORT = Number(env.SFU_PORT ?? 4443);
const LISTEN_IP = env.LISTEN_IP ?? '0.0.0.0';
const ANNOUNCED = env.ANNOUNCED_IP || undefined;
const RTC_PORT = Number(env.RTC_PORT ?? 40000); // worker n listens on RTC_PORT + n, UDP and TCP
const TCP_FALLBACK = Number(env.TCP_FALLBACK_PORT ?? 0); // e.g. 443, for networks that block everything else
const WORKERS = Math.max(1, Math.min(Number(env.WORKERS) || os.cpus().length, 4));
// In large calls only the loudest speakers are forwarded; silent ones cost nothing.
const MAX_FORWARDED = Number(env.MAX_FORWARDED ?? 8);

if (SECRET.length < 24) {
  console.error('SFU_SECRET (at least 24 characters) is required');
  process.exit(1);
}

const CODECS = [{ kind: 'audio', mimeType: 'audio/opus', clockRate: 48000, channels: 2, parameters: { useinbandfec: 1, usedtx: 1 } }];

class RpcError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const missing = (what) => new RpcError(404, `${what} not found`);

const workers = [];
for (let i = 0; i < WORKERS; i++) {
  const worker = await mediasoup.createWorker({ logLevel: 'warn' });
  worker.on('died', () => {
    console.error('media worker died, restarting the process');
    process.exit(1);
  });
  const listen = (protocol, port) => ({ protocol, ip: LISTEN_IP, announcedAddress: ANNOUNCED, port });
  const listenInfos = [listen('udp', RTC_PORT + i), listen('tcp', RTC_PORT + i)];
  if (i === 0 && TCP_FALLBACK) listenInfos.push(listen('tcp', TCP_FALLBACK));
  workers.push({ worker, server: await worker.createWebRtcServer({ listenInfos }), calls: 0 });
}

/** call id -> Promise<room> (a promise, so two people joining at once share one router). */
const rooms = new Map();

async function createRoom(callId) {
  const slot = workers.reduce((a, b) => (b.calls < a.calls ? b : a));
  slot.calls++;
  const router = await slot.worker.createRouter({ mediaCodecs: CODECS });
  const room = { id: callId, slot, router, peers: new Map(), loud: new Map(), observer: null, sweep: null };
  room.observer = await router.createAudioLevelObserver({ maxEntries: MAX_FORWARDED, threshold: -65, interval: 400 });
  room.observer.on('volumes', (volumes) => {
    const now = Date.now();
    for (const v of volumes) room.loud.set(v.producer.id, now);
  });
  room.sweep = setInterval(() => forwardLoudest(room), 400);
  return room;
}

/** Pauses consumers of quiet speakers once a call has more speakers than we forward. */
function forwardLoudest(room) {
  const producing = [...room.peers.values()].filter((p) => p.producer).length;
  const recent = Date.now() - 2500;
  for (const peer of room.peers.values()) {
    for (const consumer of peer.consumers.values()) {
      if (!consumer.appData.wanted) continue;
      const audible = producing <= MAX_FORWARDED || (room.loud.get(consumer.producerId) ?? 0) > recent;
      if (audible && consumer.paused) consumer.resume().catch(() => {});
      else if (!audible && !consumer.paused) consumer.pause().catch(() => {});
    }
  }
}

function closePeer(room, peerId) {
  const peer = room.peers.get(peerId);
  if (!peer) return;
  room.peers.delete(peerId);
  peer.send.close(); // closes its producer, which closes the matching consumers elsewhere
  peer.recv.close();
}

async function closeRoom(callId) {
  const pending = rooms.get(callId);
  if (!pending) return;
  rooms.delete(callId);
  const room = await pending;
  clearInterval(room.sweep);
  room.router.close();
  room.slot.calls--;
}

async function findPeer(callId, peerId) {
  const room = await rooms.get(callId);
  const peer = room?.peers.get(peerId);
  if (!peer) throw missing('participant');
  return { room, peer };
}

const transportInfo = (t) => ({ id: t.id, iceParameters: t.iceParameters, iceCandidates: t.iceCandidates, dtlsParameters: t.dtlsParameters });

const producersFor = (room, peerId) =>
  [...room.peers].filter(([id, p]) => id !== peerId && p.producer).map(([id, p]) => ({ producerId: p.producer.id, peer: id }));

function transportOf(peer, id) {
  if (peer.send.id === id) return peer.send;
  if (peer.recv.id === id) return peer.recv;
  throw missing('transport');
}

const ops = {
  async join(callId, peerId) {
    if (!rooms.has(callId)) rooms.set(callId, createRoom(callId));
    const room = await rooms.get(callId);
    closePeer(room, peerId); // joining again (another network, a restart) replaces the old connection
    const make = () => room.router.createWebRtcTransport({ webRtcServer: room.slot.server, enableUdp: true, enableTcp: true, preferUdp: true, initialAvailableOutgoingBitrate: 300_000 });
    const [send, recv] = await Promise.all([make(), make()]);
    room.peers.set(peerId, { send, recv, producer: null, consumers: new Map() });
    return { rtpCapabilities: room.router.rtpCapabilities, send: transportInfo(send), recv: transportInfo(recv), producers: producersFor(room, peerId) };
  },

  async connect(callId, peerId, { transportId, dtlsParameters }) {
    const { peer } = await findPeer(callId, peerId);
    await transportOf(peer, transportId).connect({ dtlsParameters });
    return {};
  },

  async produce(callId, peerId, { transportId, kind, rtpParameters }) {
    const { room, peer } = await findPeer(callId, peerId);
    if (kind !== 'audio') throw new RpcError(400, 'audio only');
    if (transportId !== peer.send.id) throw missing('transport');
    peer.producer?.close();
    const producer = await peer.send.produce({ kind, rtpParameters });
    peer.producer = producer;
    producer.on('transportclose', () => (peer.producer = null));
    await room.observer.addProducer({ producerId: producer.id });
    return { producerId: producer.id };
  },

  async consume(callId, peerId, { producerId, rtpCapabilities }) {
    const { room, peer } = await findPeer(callId, peerId);
    if (!producersFor(room, peerId).some((p) => p.producerId === producerId)) throw missing('speaker');
    if (!room.router.canConsume({ producerId, rtpCapabilities })) throw new RpcError(400, 'unsupported codec');
    const consumer = await peer.recv.consume({ producerId, rtpCapabilities, paused: true, appData: { wanted: false } });
    peer.consumers.set(consumer.id, consumer);
    const drop = () => peer.consumers.delete(consumer.id);
    consumer.on('producerclose', drop);
    consumer.on('transportclose', drop);
    return { id: consumer.id, producerId, kind: consumer.kind, rtpParameters: consumer.rtpParameters };
  },

  async resume(callId, peerId, { consumerId }) {
    const { peer } = await findPeer(callId, peerId);
    const consumer = peer.consumers.get(consumerId);
    if (!consumer) throw missing('consumer');
    consumer.appData.wanted = true;
    await consumer.resume();
    return {};
  },

  async restartIce(callId, peerId, { transportId }) {
    const { peer } = await findPeer(callId, peerId);
    return { iceParameters: await transportOf(peer, transportId).restartIce() };
  },

  async producers(callId, peerId) {
    const { room } = await findPeer(callId, peerId);
    return producersFor(room, peerId);
  },

  /** Takes someone's microphone away (moved to listeners). */
  async silence(callId, peerId) {
    const { peer } = await findPeer(callId, peerId);
    peer.producer?.close();
    peer.producer = null;
    return {};
  },

  async leave(callId, peerId) {
    const room = await rooms.get(callId);
    if (room) {
      closePeer(room, peerId);
      if (!room.peers.size) await closeRoom(callId);
    }
    return {};
  },

  async close(callId) {
    await closeRoom(callId);
    return {};
  },
};

const expected = Buffer.from(`Bearer ${SECRET}`);
const authorised = (header = '') => {
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
};

createServer(async (req, res) => {
  const reply = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.method === 'GET' && req.url === '/health') return reply(200, { ok: true, calls: rooms.size });
  if (req.method !== 'POST' || req.url !== '/rpc') return reply(404, { error: 'not found' });
  if (!authorised(req.headers.authorization)) return reply(401, { error: 'unauthorized' });
  try {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 64 * 1024) return reply(413, { error: 'too large' });
      chunks.push(chunk);
    }
    const { op, call, peer, data } = JSON.parse(Buffer.concat(chunks).toString());
    if (!Object.hasOwn(ops, op) || typeof call !== 'string' || typeof peer !== 'string') return reply(400, { error: 'bad request' });
    reply(200, await ops[op](call, peer, data ?? {}));
  } catch (error) {
    if (!error.status) console.error(error.message);
    reply(error.status ?? 500, { error: error.status ? error.message : 'internal' });
  }
}).listen(CONTROL_PORT, CONTROL_HOST, () => console.log(`media server ready: ${WORKERS} worker(s), media ports ${RTC_PORT}-${RTC_PORT + WORKERS - 1}`));
