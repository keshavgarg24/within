import { create } from 'zustand';
import { api, onSignedOut } from '@/lib/api';
import { tokens } from '@/lib/tokens';
import type { Me } from '@/types';

type AuthResp = { access_token: string; refresh_token: string; expires_in: number; user: Me };

type AuthState = {
  status: 'loading' | 'signedOut' | 'signedIn';
  me: Me | null;
  bootstrap(): Promise<void>;
  signIn(email: string, password: string): Promise<void>;
  signUp(v: { email: string; password: string; username: string; display_name: string }): Promise<void>;
  signInWithGoogle(idToken: string): Promise<void>;
  refreshMe(): Promise<void>;
  signOut(): Promise<void>;
};

const deviceName = () => 'Within app';

export const useAuth = create<AuthState>((set, get) => ({
  status: 'loading',
  me: null,

  async bootstrap() {
    const t = await tokens.load();
    if (!t) return set({ status: 'signedOut' });
    try {
      const me = await api.get<Me>('/v1/me');
      set({ me, status: 'signedIn' });
    } catch {
      // offline or server hiccup: stay signed in if we hold tokens; real revocation arrives via onSignedOut
      set({ status: (await tokens.load()) ? 'signedIn' : 'signedOut' });
    }
  },

  async signIn(email, password) {
    const r = await api.public.post<AuthResp>('/v1/auth/login', { email, password, device_name: deviceName() });
    await tokens.set(r.access_token, r.refresh_token, r.expires_in);
    set({ me: r.user, status: 'signedIn' });
  },

  async signUp(v) {
    const r = await api.public.post<AuthResp>('/v1/auth/register', { ...v, device_name: deviceName() });
    await tokens.set(r.access_token, r.refresh_token, r.expires_in);
    set({ me: r.user, status: 'signedIn' });
  },

  async signInWithGoogle(idToken) {
    const r = await api.public.post<AuthResp>('/v1/auth/google', { id_token: idToken, device_name: deviceName() });
    await tokens.set(r.access_token, r.refresh_token, r.expires_in);
    set({ me: r.user, status: 'signedIn' });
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
    await tokens.clear();
    set({ me: null, status: 'signedOut' });
  },
}));

onSignedOut(() => useAuth.setState({ me: null, status: 'signedOut' }));
