import * as Calls from 'expo-callkit-telecom';
import { router } from 'expo-router';
import { Device, types } from 'mediasoup-client';
import * as Network from 'expo-network';
import { PermissionsAndroid, Platform } from 'react-native';
import { mediaDevices, registerGlobals } from 'react-native-webrtc';
import { create } from 'zustand';
import { api, ApiError } from '@/lib/api';
import { realtime } from '@/lib/realtime';
import { useChats } from '@/lib/chat/store';
import { roomTitle } from '@/lib/chat/text';

// Audio calls. The server's media process (mediasoup) forwards each speaker's audio to the others; this file keeps
// one connection to it healthy and ties it to the phone's own call screen (CallKit on iOS, Telecom on Android).

export type CallPerson = { id: string; name: string; state: 'ringing' | 'joined' | 'declined' | 'left' | 'missed'; can_speak: boolean; hand: boolean; muted: boolean };
export type CallInfo = { id: string; room_id: string; mode: 'call' | 'voiceroom' | 'broadcast'; created_by: string; created_at: string; answered_at: string | null; ended_at: string | null; people: CallPerson[] };

type TransportInfo = { id: string; iceParameters: types.IceParameters; iceCandidates: types.IceCandidate[]; dtlsParameters: types.DtlsParameters };
type Joined = { call: CallInfo; can_speak: boolean; media: { rtpCapabilities: types.RtpCapabilities; send: TransportInfo; recv: TransportInfo; producers: Producing[] } };
type Producing = { producerId: string; peer: string };

type CallState = {
  call: CallInfo | null;
  status: 'idle' | 'connecting' | 'connected' | 'reconnecting';
  muted: boolean;
  speaker: boolean;
  hand: boolean;
  canSpeak: boolean;
  since: number;
  speaking: string[];
  /** how the connection is doing right now, from round-trip time and lost packets */
  quality: 'unknown' | 'good' | 'fair' | 'poor';
  rtt: number; // milliseconds
  loss: number; // percent of audio lost
};

const IDLE: CallState = { call: null, status: 'idle', muted: false, speaker: false, hand: false, canSpeak: true, since: 0, speaking: [], quality: 'unknown', rtt: 0, loss: 0 };
export const useCall = create<CallState>(() => IDLE);
const set = useCall.setState;
const get = useCall.getState;

type Session = {
  id: string;
  nativeId: string | null;
  device: Device;
  send: types.Transport;
  recv: types.Transport;
  producer: types.Producer | null;
  consumers: Map<string, { consumer: types.Consumer; peer: string }>; // by producer id
  timers: ReturnType<typeof setInterval>[];
  restarts: number;
  unwatch?: () => void;
};

let session: Session | null = null;
let joining: Promise<void> | null = null;
let webrtcReady = false;

const rtc = <T>(callId: string, op: string, data: unknown) => api.post<T>(`/v1/calls/${callId}/rtc`, { op, data });
const quietly = (p: Promise<unknown>) => void p.catch(() => {});

async function microphone() {
  if (Platform.OS === 'android') {
    const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO!);
    if (r !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('Allow the microphone to talk in calls.');
  }
  // The phone's own echo cancelling, noise suppression and level control, one mono channel at 48 kHz: what keeps a voice
  // clear on speaker without the other side hearing themselves.
  const stream = await mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, sampleRate: 48_000 } as never, video: false });
  return stream.getAudioTracks()[0]!;
}

async function startTalking(s: Session, ready?: Promise<Awaited<ReturnType<typeof microphone>> | null>) {
  if (s.producer || !s.device.canProduce('audio')) return;
  const track = (await ready) ?? (await microphone());
  s.producer = await s.send.produce({
    track: track as unknown as MediaStreamTrack,
    // forward error correction rides out lost packets; DTX sends almost nothing during silence
    // A voice needs little: 24-40 kbit/s of mono Opus is clear, and the adaptive range keeps it going on a weak line.
    codecOptions: { opusStereo: false, opusFec: true, opusDtx: true, opusMaxPlaybackRate: 48_000, opusMaxAverageBitrate: 40_000, opusPtime: 20 },
    encodings: [{ maxBitrate: 40_000, networkPriority: 'high', priority: 'high' }],
  });
  if (get().muted) s.producer.pause();
}

function stopTalking(s: Session) {
  s.producer?.track?.stop();
  s.producer?.close();
  s.producer = null;
}

async function listenTo(s: Session, p: Producing) {
  if (s.consumers.has(p.producerId)) return;
  const info = await rtc<{ id: string; producerId: string; kind: 'audio'; rtpParameters: types.RtpParameters }>(s.id, 'consume', { producerId: p.producerId, rtpCapabilities: s.device.recvRtpCapabilities });
  if (session !== s || s.consumers.has(p.producerId)) return;
  const consumer = await s.recv.consume(info); // react-native-webrtc plays remote audio by itself
  s.consumers.set(p.producerId, { consumer, peer: p.peer });
  await rtc(s.id, 'resume', { consumerId: consumer.id });
}

async function syncProducers(s: Session, producers: Producing[]) {
  const live = new Set(producers.map((p) => p.producerId));
  for (const [producerId, c] of s.consumers) {
    if (!live.has(producerId)) {
      c.consumer.close();
      s.consumers.delete(producerId);
    }
  }
  for (const p of producers) await listenTo(s, p).catch(() => {});
}

function applyCall(call: CallInfo) {
  const s = session;
  if (!s || call.id !== s.id) return;
  const mine = call.people.find((p) => p.id === useChats.getState().me);
  const others = call.people.some((p) => p.id !== mine?.id && p.state === 'joined');
  set((st) => ({ call, since: st.since || (others ? Date.now() : 0) }));
  if (others && s.nativeId) quietly(Calls.reportOutgoingCallConnected(s.nativeId));
  if (mine && mine.state === 'joined' && mine.can_speak !== get().canSpeak) {
    set({ canSpeak: mine.can_speak, hand: false });
    if (mine.can_speak) quietly(startTalking(s));
    else stopTalking(s);
  }
}

/** Every few seconds: tell the server we are still here and repair anything a missed live update left behind. */
async function heartbeat(changes?: { muted?: boolean; hand?: boolean }) {
  const s = session;
  if (!s) return;
  try {
    const r = await api.post<{ call: CallInfo; producers: Producing[] }>(`/v1/calls/${s.id}/state`, changes ?? {});
    if (session !== s) return;
    applyCall(r.call);
    await syncProducers(s, r.producers);
  } catch (e) {
    if (e instanceof ApiError && e.status === 410 && session === s) await rejoin();
  }
}

async function watchSpeakers() {
  const s = session;
  if (!s) return;
  const speaking: string[] = [];
  for (const { consumer, peer } of s.consumers.values()) {
    const stats = await consumer.getStats().catch(() => null);
    stats?.forEach((report: { type?: string; audioLevel?: number }) => {
      if (report.type === 'inbound-rtp' && (report.audioLevel ?? 0) > 0.02) speaking.push(peer);
    });
  }
  if (speaking.join() !== get().speaking.join()) set({ speaking });
}

// The audio bitrate follows the connection: full quality while it is good, thinner as it weakens, so a call on a poor network
// stays connected (and understandable) instead of breaking up. Opus with its own loss repair and silence saving does the rest.
const BITRATE = { good: 40_000, fair: 28_000, poor: 18_000 } as const;
let lastQuality: CallState['quality'] = 'unknown';

async function watchQuality() {
  const s = session;
  if (!s) return;
  let rtt = 0;
  let lost = 0;
  let received = 0;
  const read = async (t: types.Transport) => {
    const stats = await t.getStats().catch(() => null);
    stats?.forEach((r: { type?: string; state?: string; nominated?: boolean; currentRoundTripTime?: number; packetsLost?: number; packetsReceived?: number; fractionLost?: number }) => {
      if (r.type === 'candidate-pair' && (r.nominated || r.state === 'succeeded') && r.currentRoundTripTime) rtt = Math.max(rtt, r.currentRoundTripTime * 1000);
      if (r.type === 'inbound-rtp') {
        lost += r.packetsLost ?? 0;
        received += r.packetsReceived ?? 0;
      }
      if (r.type === 'remote-inbound-rtp' && r.fractionLost) lost += r.fractionLost * 100;
    });
  };
  await Promise.all([read(s.send), read(s.recv)]);
  if (session !== s) return;
  const loss = received + lost > 0 ? Math.min(100, (lost / (received + lost)) * 100) : 0;
  const quality: CallState['quality'] = get().status === 'reconnecting' || rtt > 450 || loss > 12 ? 'poor' : rtt > 220 || loss > 4 ? 'fair' : 'good';
  set({ quality, rtt: Math.round(rtt), loss: Math.round(loss * 10) / 10 });
  if (quality !== lastQuality && s.producer?.rtpSender) {
    lastQuality = quality;
    const params = s.producer.rtpSender.getParameters();
    if (params.encodings?.[0]) {
      params.encodings[0].maxBitrate = BITRATE[quality];
      s.producer.rtpSender.setParameters(params).catch(() => {});
    }
  }
}

async function restartIce(s: Session) {
  if (session !== s) return;
  set({ status: 'reconnecting' });
  if (++s.restarts > 3) return rejoin();
  try {
    for (const transport of [s.send, s.recv]) {
      const { iceParameters } = await rtc<{ iceParameters: types.IceParameters }>(s.id, 'restartIce', { transportId: transport.id });
      await transport.restartIce({ iceParameters });
    }
  } catch {
    setTimeout(() => void restartIce(s), 2500);
  }
}

function watchTransport(s: Session, transport: types.Transport) {
  transport.on('connect', ({ dtlsParameters }, done, fail) => {
    rtc(s.id, 'connect', { transportId: transport.id, dtlsParameters }).then(done, fail);
  });
  transport.on('connectionstatechange', (state) => {
    if (session !== s) return;
    if (state === 'connected') {
      s.restarts = 0;
      set({ status: 'connected' });
    }
    // "disconnected" often heals by itself; restart ICE if it has not within a few seconds, or at once on failure
    if (state === 'failed') void restartIce(s);
    if (state === 'disconnected') setTimeout(() => transport.connectionState === 'disconnected' && void restartIce(s), 4000);
  });
}

async function connect(callId: string, nativeId: string | null) {
  if (!webrtcReady) {
    registerGlobals();
    webrtcReady = true;
  }
  set({ status: 'connecting' });
  Calls.prepareAudioSessionForCall(false);
  // The microphone, the server join and the media engine are independent, so they start together instead of one after
  // another. This is most of the time between answering and hearing the other person.
  const mic = microphone().catch(() => null);
  const [res, device] = await Promise.all([api.post<Joined>(`/v1/calls/${callId}/join`), Device.factory({ handlerName: 'ReactNative106' })]);
  await device.load({ routerRtpCapabilities: res.media.rtpCapabilities });
  const s: Session = {
    id: callId, nativeId, device,
    send: device.createSendTransport(res.media.send),
    recv: device.createRecvTransport(res.media.recv),
    producer: null, consumers: new Map(), timers: [], restarts: 0,
  };
  session = s;
  watchTransport(s, s.send);
  watchTransport(s, s.recv);
  s.send.on('produce', ({ kind, rtpParameters }, done, fail) => {
    rtc<{ producerId: string }>(s.id, 'produce', { transportId: s.send.id, kind, rtpParameters }).then((r) => done({ id: r.producerId }), fail);
  });
  set({ call: res.call, canSpeak: res.can_speak, muted: false, hand: false });
  applyCall(res.call);
  // listen to the others while our own audio is being set up
  const listening = syncProducers(s, res.media.producers);
  if (res.can_speak) await startTalking(s, mic);
  else void mic.then((t) => t?.stop());
  await listening;
  s.timers = [setInterval(() => void heartbeat(), 6000), setInterval(() => void watchSpeakers(), 700), setInterval(() => void watchQuality(), 3000)];
  const unwatch = [watchRoute(), watchNetwork()];
  s.unwatch = () => unwatch.forEach((u) => u.remove());
  // a listener has nothing to send, so only the receiving side reports "connected"
  if (!res.can_speak || !res.media.producers.length) set({ status: 'connected' });
}

function teardown() {
  const s = session;
  session = null;
  if (!s) return;
  s.timers.forEach(clearInterval);
  s.unwatch?.();
  stopTalking(s);
  s.consumers.forEach((c) => c.consumer.close());
  s.send.close();
  s.recv.close();
  Calls.restoreAudioSession();
}

async function rejoin() {
  const s = session;
  if (!s) return;
  const { id, nativeId } = s;
  teardown();
  set({ status: 'reconnecting' });
  try {
    await connect(id, nativeId);
  } catch {
    finish('failed');
  }
}

/** Ends the call on this phone. */
function finish(reason: 'remoteEnded' | 'failed' | null) {
  const nativeId = session?.nativeId;
  teardown();
  set(IDLE);
  if (nativeId) quietly(reason ? Calls.reportCallEnded(nativeId, reason) : Calls.endCall(nativeId));
}

function join(callId: string, nativeId: string | null): Promise<void> {
  if (session?.id === callId) return Promise.resolve();
  joining ??= connect(callId, nativeId)
    .catch((e) => {
      teardown();
      set(IDLE);
      throw e;
    })
    .finally(() => (joining = null));
  return joining;
}

/** Starts a call in a chat, or joins the one already running there. */
export async function startCall(roomId: string, mode: CallInfo['mode'] = 'call') {
  if (get().call?.room_id === roomId) return;
  if (session) await hangUp();
  const call = await api.post<CallInfo>('/v1/calls', { room_id: roomId, mode });
  const room = useChats.getState().rooms[roomId];
  const title = room ? roomTitle(room, useChats.getState().me) : 'Within';
  // the system call screen is a nicety: the call works without it
  const nativeId = await Calls.startOutgoingCall({ id: roomId, displayName: title }, { hasVideo: false, supportsDTMF: false, supportsHolding: false }).catch(() => null);
  try {
    await join(call.id, nativeId);
  } catch (e) {
    if (nativeId) quietly(Calls.reportCallEnded(nativeId, 'failed'));
    throw e;
  }
}

export async function hangUp() {
  const id = session?.id;
  finish(null);
  if (id) await api.post(`/v1/calls/${id}/leave`).catch(() => {});
}

export function setMuted(muted: boolean) {
  set({ muted });
  if (muted) session?.producer?.pause();
  else session?.producer?.resume();
  if (session?.nativeId) quietly(Calls.setMuted(session.nativeId, muted));
  void heartbeat({ muted });
}

export function setSpeaker(on: boolean) {
  set({ speaker: on });
  Calls.setAudioSessionPortOverride(on);
  // some phones ignore the first request while the call is still settling: ask once more, then believe the phone
  setTimeout(() => session && Calls.setAudioSessionPortOverride(get().speaker), 700);
}

/** Keeps the speaker button honest when the route changes by itself (earphones, Bluetooth, a car). */
function watchRoute() {
  return Calls.addAudioRouteChangedListener((e) => {
    const out = e.currentRoute.outputs[0]?.portType;
    if (!out || !session) return;
    const speaker = out === 'builtInSpeaker';
    if (speaker !== get().speaker) set({ speaker });
  });
}

/** A new network (Wi-Fi to mobile data and back) breaks the old path: switch paths at once instead of waiting to fail. */
function watchNetwork() {
  let last = '';
  return Network.addNetworkStateListener((s) => {
    const now = `${s.type}:${s.isConnected}`;
    const changed = last !== '' && last !== now;
    last = now;
    if (changed && s.isConnected && session) {
      session.restarts = 0;
      void restartIce(session);
    }
  });
}

export function raiseHand(hand: boolean) {
  set({ hand });
  void heartbeat({ hand });
}

export const giveFloor = (userId: string, allow: boolean) => api.put(`/v1/calls/${session?.id}/speakers/${userId}`, { allow });

/** Wires up ringing, the system call screen and live call updates. Call once per sign-in; returns the cleanup. */
export function initCalls(): () => void {
  const registerToken = () => {
    const t = Calls.getVoIPPushToken();
    if (t) quietly(api.put('/v1/devices/voip', { platform: Platform.OS, token: t.token }));
  };
  const tokenSub = Calls.addVoIPPushTokenUpdatedListener(registerToken);
  Calls.registerVoIPPush();
  registerToken();

  const subs = [
    tokenSub,
    // answered from the phone's call screen
    Calls.addCallAnsweredListener(async ({ id, requestId }) => {
      const callId = (await Calls.getActiveCallSession())?.incomingCallEvent?.serverCallId;
      if (!callId) return quietly(Calls.failIncomingCallConnected(id, requestId));
      try {
        await join(callId, id);
        await Calls.fulfillIncomingCallConnected(requestId);
        router.push('/call');
      } catch {
        quietly(Calls.failIncomingCallConnected(id, requestId));
      }
    }),
    // hung up or declined from the phone's call screen
    Calls.addCallEndedListener(({ id, session: ended }) => {
      const callId = ended.incomingCallEvent?.serverCallId ?? (session?.nativeId === id ? session.id : undefined);
      if (session && session.nativeId === id) {
        const current = session.id;
        teardown();
        set(IDLE);
        quietly(api.post(`/v1/calls/${current}/leave`));
      } else if (callId) quietly(api.post(`/v1/calls/${callId}/decline`));
    }),
    Calls.addSetMutedActionListener(({ isMuted }) => {
      if (isMuted !== get().muted) setMuted(isMuted);
    }),
  ];

  const offs = [
    // while the app is open the live socket rings too; the shared event id stops it ringing twice
    realtime.on('call_ring', (call: CallInfo) => {
      if (session) return;
      const room = useChats.getState().rooms[call.room_id];
      const caller = call.people.length ? (room?.members.find((m) => m.id === call.created_by)?.name ?? 'Within') : 'Within';
      quietly(
        Calls.reportIncomingCall({
          eventId: call.id, serverCallId: call.id, hasVideo: false, supportsDTMF: false, supportsHolding: false, startedAt: call.created_at,
          caller: { id: call.created_by, displayName: room && room.kind !== 'dm' ? `${caller} · ${room.name}` : caller },
        }),
      );
    }),
    realtime.on('call_update', (call: CallInfo) => applyCall(call)),
    realtime.on('call_producer', (d: { call_id: string }) => d.call_id === session?.id && void heartbeat()),
    realtime.on('call_ended', async (d: { call_id: string }) => {
      if (d.call_id === session?.id) return finish('remoteEnded');
      const ringing = await Calls.getActiveCallSession().catch(() => null);
      if (ringing?.incomingCallEvent?.serverCallId === d.call_id) quietly(Calls.reportCallEnded(ringing.id, 'remoteEnded'));
    }),
  ];

  return () => {
    subs.forEach((s) => s.remove());
    offs.forEach((f) => f());
    quietly(hangUp());
  };
}
