import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { useFlags } from '@/store/flags';

const extra = (Constants.expoConfig?.extra ?? {}) as { googleIosClientId?: string; googleWebClientId?: string };

type Signin = {
  configure(o: { webClientId?: string; iosClientId?: string; scopes?: string[] }): void;
  hasPlayServices(): Promise<boolean>;
  signIn(): Promise<{ type?: string; data?: { idToken?: string | null } | null }>;
  signOut(): Promise<unknown>;
};

// The native module only exists in builds that include the Google plugin (it needs your Google client IDs).
let native: Signin | null = null;
try {
  native = require('@react-native-google-signin/google-signin').GoogleSignin as Signin;
} catch {
  native = null;
}

/** The Web client ID: built in, or sent by the server so Android can gain Google sign-in without a new build. */
const webClientId = () => extra.googleWebClientId || useFlags.getState().config.google_web_client_id || undefined;

/** iOS signs in with its own client ID; Android cannot get a verifiable token without the Web one. */
const ready = (web: string | undefined) => !!native && (Platform.OS === 'ios' ? !!extra.googleIosClientId : !!web);

export const useGoogleEnabled = () => ready(useFlags((s) => extra.googleWebClientId || s.config.google_web_client_id));

let configured = false;

/** Opens the Google account chooser and returns an ID token the server verifies. Returns null when cancelled. */
export async function googleIdToken(): Promise<string | null> {
  if (!native || !ready(webClientId())) throw new Error('Google sign-in is not set up in this build.');
  if (!configured) {
    native.configure({ iosClientId: extra.googleIosClientId, webClientId: webClientId(), scopes: ['email', 'profile'] });
    configured = true;
  }
  await native.hasPlayServices();
  const r = await native.signIn();
  if (r.type === 'cancelled') return null;
  const token = r.data?.idToken;
  if (!token) throw new Error('Google did not return an ID token. Check the client IDs.');
  return token;
}

export async function googleSignOut() {
  try {
    await native?.signOut();
  } catch {
    /* nothing to clear */
  }
}
