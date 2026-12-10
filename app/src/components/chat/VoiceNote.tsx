import { Ionicons } from '@expo/vector-icons';
import {
  AudioQuality,
  createAudioPlayer,
  IOSOutputFormat,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
  type AudioPlayer,
  type RecordingOptions,
} from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { create } from 'zustand';
import { useLocalMedia } from '@/lib/chat/media';
import { clockTime } from '@/lib/chat/text';
import type { ChatMessage } from '@/lib/chat/types';

// Speech in mono AAC at 24 kbps: clear, about 180 KB a minute, and it plays on both iOS and Android.
const SPEECH: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 24000,
  numberOfChannels: 1,
  bitRate: 24000,
  isMeteringEnabled: true,
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MEDIUM },
  web: {},
};

const BARS = 40;

/** Squeezes the loudness samples taken while recording into the bars drawn in the bubble. */
function waveform(levels: number[]): number[] {
  if (!levels.length) return [];
  return Array.from({ length: BARS }, (_, i) => {
    const from = Math.floor((i * levels.length) / BARS);
    const to = Math.max(from + 1, Math.floor(((i + 1) * levels.length) / BARS));
    const part = levels.slice(from, to);
    return Math.round(part.reduce((a, b) => a + b, 0) / part.length);
  });
}

export function useVoiceRecorder(onDone: (r: { uri: string; duration: number; waveform: number[] }) => void) {
  const recorder = useAudioRecorder(SPEECH);
  const state = useAudioRecorderState(recorder, 100);
  const [recording, setRecording] = useState(false);
  const levels = useRef<number[]>([]);
  const started = useRef(0);

  useEffect(() => {
    // metering is in decibels, about -60 (quiet) to 0 (loud)
    if (recording && state.metering !== undefined) levels.current.push(Math.max(4, Math.min(100, Math.round((state.metering + 55) * 1.9))));
  }, [recording, state.metering, state.durationMillis]);

  // The finger can lift before the recorder is ready, so the wish to stop is remembered and applied once it is.
  const phase = useRef<'idle' | 'starting' | 'recording'>('idle');
  const wanted = useRef<boolean | null>(null);

  const finish = async (send: boolean) => {
    if (phase.current === 'starting') {
      wanted.current = send;
      return;
    }
    if (phase.current !== 'recording') return;
    phase.current = 'idle';
    setRecording(false);
    const duration = (Date.now() - started.current) / 1000;
    await recorder.stop();
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    if (send && recorder.uri && duration >= 0.8) onDone({ uri: recorder.uri, duration, waveform: waveform(levels.current) });
  };

  const start = async () => {
    if (phase.current !== 'idle') return;
    phase.current = 'starting';
    wanted.current = null;
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        phase.current = 'idle';
        Alert.alert('Microphone is off', 'Allow the microphone in Settings to record voice messages.');
        return;
      }
      stopPlayback();
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      levels.current = [];
      started.current = Date.now();
      recorder.record();
      phase.current = 'recording';
      setRecording(true);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      if (wanted.current !== null) await finish(wanted.current);
    } catch {
      phase.current = 'idle';
      setRecording(false);
    }
  };

  return { recording, seconds: (state.durationMillis ?? 0) / 1000, start, stop: () => finish(true), cancel: () => finish(false) };
}

// One player for the whole app: starting a voice message stops the one that was playing.
type Playing = { id: string; playing: boolean; at: number; duration: number; rate: number };
const usePlayback = create<Playing>(() => ({ id: '', playing: false, at: 0, duration: 0, rate: 1 }));
let player: AudioPlayer | null = null;
let sub: { remove(): void } | null = null;

export function stopPlayback() {
  sub?.remove();
  player?.remove();
  player = null;
  sub = null;
  usePlayback.setState({ id: '', playing: false, at: 0 });
}

function toggle(id: string, uri: string) {
  const s = usePlayback.getState();
  if (s.id === id && player) {
    if (s.playing) player.pause();
    else player.play();
    usePlayback.setState({ playing: !s.playing });
    return;
  }
  stopPlayback();
  void setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
  player = createAudioPlayer({ uri }, { updateInterval: 100 });
  sub = player.addListener('playbackStatusUpdate', (st) => {
    if (st.didJustFinish) return stopPlayback();
    usePlayback.setState({ at: st.currentTime, duration: st.duration, playing: st.playing });
  });
  player.setPlaybackRate(s.rate);
  player.play();
  usePlayback.setState({ id, playing: true, at: 0 });
}

export function VoiceBubble({ message, color, dim, onPlayed }: { message: ChatMessage; color: string; dim: string; onPlayed(): void }) {
  const uri = useLocalMedia(message.media_key, message.local_uri, '.m4a');
  const id = message.client_id ?? String(message.id);
  const active = usePlayback((s) => s.id === id);
  const playing = usePlayback((s) => s.id === id && s.playing);
  const at = usePlayback((s) => (s.id === id ? s.at : 0));
  const rate = usePlayback((s) => s.rate);
  const duration = message.meta.duration ?? 0;
  const progress = active && duration ? at / duration : 0;
  const bars = message.meta.waveform?.length ? message.meta.waveform : Array(BARS).fill(20);

  const press = () => {
    if (!uri) return;
    if (!active) onPlayed();
    toggle(id, uri);
  };
  const faster = () => {
    const next = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1;
    usePlayback.setState({ rate: next });
    player?.setPlaybackRate(next);
  };

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingTop: 8, width: 250 }}>
      <Pressable onPress={press} hitSlop={8} accessibilityLabel={playing ? 'Pause voice message' : 'Play voice message'}>
        <Ionicons name={playing ? 'pause' : 'play'} size={28} color={uri ? color : dim} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', height: 28, gap: 1.5 }}>
          {bars.map((v, i) => (
            <View key={i} style={{ flex: 1, height: 3 + (v / 100) * 24, borderRadius: 2, backgroundColor: i / bars.length < progress ? color : dim, opacity: i / bars.length < progress ? 1 : 0.5 }} />
          ))}
        </View>
        <Text style={{ color: dim, fontSize: 11 }}>{clockTime(active ? at : duration)}</Text>
      </View>
      {active ? (
        <Pressable onPress={faster} accessibilityLabel="Playback speed" style={{ borderRadius: 10, paddingHorizontal: 6, paddingVertical: 3, borderWidth: 1, borderColor: dim }}>
          <Text style={{ color, fontSize: 12, fontWeight: '700' }}>{rate}×</Text>
        </Pressable>
      ) : (
        <Ionicons name="mic" size={18} color={message.viewed ? '#2F9BE0' : dim} />
      )}
    </View>
  );
}
