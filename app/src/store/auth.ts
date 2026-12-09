import { create } from 'zustand';
import { api, onAccountLocked, onSignedOut } from '@/lib/api';
import { tokens } from '@/lib/tokens';
import type { Me } from '@/types';
import { Platform } from 'react-native';
import * as Device from 'expo-device';

type AuthResp = { access_token: string; refresh_token: string; expires_in: number; user: Me };

type AuthState = {
  status: 'loading' | 'signedOut' | 'signedIn';
  me: Me | null;
  /** Shown on the sign-in screen after the server ended the session ("account suspended"). */
  notice: string | null;
  bootstrap(): Promise<void>;
  signIn(email: string, password: string): Promise<void>;
  signUp(v: { email: string; password: string; username: string; display_name: string }): Promise<void>;
  signInWithGoogle(idToken: string): Promise<void>;
  refreshMe(): Promise<void>;
  signOut(): Promise<void>;
  setNotice(n: string | null): void;
};

const deviceName = () => Device.modelName ?? (Platform.OS === 'ios' ? 'iPhone' : 'Android phone');

async function finish(r: AuthResp, set: (s: Partial<AuthState>) => void) {
  await tokens.set(r.access_token, r.refresh_token, r.expires_in);
  set({ me: r.user, status: 'signedIn', notice: null });
}

export const useAuth = create<AuthState>((set, get) => ({
  status: 'loading',
  me: null,
  notice: null,

  async bootstrap() {
    const t = await tokens.load();
    if (!t) return set({ status: 'signedOut' });
    try {
      const me = await api.get<Me>('/v1/me');
      set({ me, status: 'signedIn' });
    } catch {
      // offline or a server hiccup: stay signed in if we hold tokens; real revocation arrives via onSignedOut
      set({ status: (await tokens.load()) ? 'signedIn' : 'signedOut' });
    }
  },

  async signIn(email, password) {
    await finish(await api.public.post<AuthResp>('/v1/auth/login', { email, password, device_name: deviceName() }), set);
  },

  async signUp(v) {
    await finish(await api.public.post<AuthResp>('/v1/auth/register', { ...v, device_name: deviceName() }), set);
  },

  async signInWithGoogle(idToken) {
    await finish(await api.public.post<AuthResp>('/v1/auth/google', { id_token: idToken, device_name: deviceName() }), set);
  },

  async refreshMe() {
    set({ me: await api.get<Me>('/v1/me') });
  },

  async signOut() {
    try {
      await api.post('/v1/auth/logout');
    } catch {
      /* best effort */
    }
    const { wipeLocalSession } = await import('@/lib/cleanup');
    await wipeLocalSession();
    await tokens.clear();
    const { useLive } = await import('./live');
    const { usePeople } = await import('./people');
    const { useSettings } = await import('./settings');
    useLive.setState({ positions: {}, online: {} });
    usePeople.setState({ byId: {} });
    useSettings.getState().reset();
    set({ me: null, status: 'signedOut' });
  },

  setNotice: (notice) => set({ notice }),
}));

onSignedOut(() => {
  void useAuth.getState().signOut();
});
onAccountLocked((state) => {
  if (state === 'suspended') {
    useAuth.getState().setNotice('This account has been suspended. Contact support if you think this is a mistake.');
    void useAuth.getState().signOut();
  } else if (useAuth.getState().me && !useAuth.getState().me!.deletion_due_at) {
    // the server says the account is scheduled for deletion: load the date so the restore screen can show it
    void useAuth.getState().refreshMe().catch(() => {});
  }
});
