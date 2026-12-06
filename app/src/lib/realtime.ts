import { AppState } from 'react-native';
import { WS_URL } from './config';
import { accessToken } from './api';

type Handler = (data: any, frame: { t: string; u?: string; d?: any }) => void;

/**
 * One WebSocket to the server, with reconnect and foreground/background reporting.
 * The server pushes `loc`, `msg`, `event`, `notif`, `presence`, ... frames; screens subscribe with `on`.
 */
class Realtime {
  private ws: WebSocket | null = null;
  private handlers = new Map<string, Set<Handler>>();
  private wanted = false;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private appSub: { remove(): void } | null = null;
  status: 'idle' | 'connecting' | 'open' = 'idle';

  on(type: string, h: Handler) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type)!.add(h);
    return () => this.handlers.get(type)?.delete(h);
  }

  start() {
    if (this.wanted) return;
    this.wanted = true;
    this.appSub = AppState.addEventListener('change', (s) => {
      this.send('fg', s === 'active');
      if (s === 'active' && this.status !== 'open') this.connect();
    });
    this.connect();
  }

  stop() {
    this.wanted = false;
    this.appSub?.remove();
    this.appSub = null;
    if (this.timer) clearTimeout(this.timer);
    this.ws?.close();
    this.ws = null;
    this.status = 'idle';
  }

  send(t: string, d?: unknown): boolean {
    if (this.ws && this.status === 'open') {
      this.ws.send(JSON.stringify({ t, d }));
      return true;
    }
    return false;
  }

  private async connect() {
    if (!this.wanted || this.status !== 'idle') return;
    this.status = 'connecting';
    const token = await accessToken();
    if (!token || !this.wanted) {
      this.status = 'idle';
      return;
    }
    // React Native accepts a third argument with headers; the DOM typings do not know it.
    const WS = WebSocket as unknown as new (url: string, protocols: null, opts: { headers: Record<string, string> }) => WebSocket;
    const ws = new WS(WS_URL, null, { headers: { Authorization: `Bearer ${token}` } });
    this.ws = ws;
    ws.onopen = () => {
      this.status = 'open';
      this.attempt = 0;
      ws.send(JSON.stringify({ t: 'fg', d: AppState.currentState === 'active' }));
      this.emit('open', null, { t: 'open' });
    };
    ws.onmessage = (e) => {
      try {
        const f = JSON.parse(String(e.data));
        this.emit(f.t, f.d, f);
      } catch {
        /* ignore malformed frame */
      }
    };
    const dropped = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.status = 'idle';
      this.emit('close', null, { t: 'close' });
      if (this.wanted) {
        const delay = Math.min(30_000, 500 * 2 ** this.attempt++) + Math.random() * 400;
        this.timer = setTimeout(() => this.connect(), delay);
      }
    };
    ws.onclose = dropped;
    ws.onerror = dropped;
  }

  private emit(t: string, d: any, f: { t: string; u?: string; d?: any }) {
    this.handlers.get(t)?.forEach((h) => h(d, f));
    this.handlers.get('*')?.forEach((h) => h(d, f));
  }
}

export const realtime = new Realtime();
