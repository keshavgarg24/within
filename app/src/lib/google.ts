import Constants from 'expo-constants';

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

/** True once client IDs are configured and the native module is part of this build. */
export const googleEnabled = !!native && !!(extra.googleIosClientId || extra.googleWebClientId);

let configured = false;

/** Opens the Google account chooser and returns an ID token the server verifies. Returns null when cancelled. */
export async function googleIdToken(): Promise<string | null> {
  if (!native || !googleEnabled) throw new Error('Google sign-in is not set up in this build.');
  if (!configured) {
    native.configure({ iosClientId: extra.googleIosClientId, webClientId: extra.googleWebClientId, scopes: ['email', 'profile'] });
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
