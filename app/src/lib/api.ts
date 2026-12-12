import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { beginUpload, endUpload, moveUpload } from '@/store/uploads';
import { API_URL } from './config';
import { tokens } from './tokens';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
  /** "limit_reached:members:10" becomes { kind: 'members', limit: 10 }. */
  get limit(): { kind: string; limit: number } | null {
    const m = /^limit_reached:(\w+):(\d+)$/.exec(this.message);
    return m ? { kind: m[1]!, limit: Number(m[2]) } : null;
  }
}

// Server errors are short codes where the app has its own wording.
const FRIENDLY: Record<string, string> = {
  use_google: 'This email is signed in with Google. Tap "Continue with Google", or use "Forgot password" to add a password.',
  verify_email: 'Confirm your email address to continue.',
  account_suspended: 'This account has been suspended. Contact support if you think this is a mistake.',
  account_pending_deletion: 'This account is scheduled for deletion.',
  'invalid email or password': 'That email or password is not right.',
  'too many requests': 'Too many tries. Please wait a moment and try again.',
};
export const friendly = (m: string) => FRIENDLY[m] ?? m;

/** Lets the auth store react when the server locks or suspends the account. */
type AccountListener = (state: 'pending_deletion' | 'suspended') => void;
const accountListeners = new Set<AccountListener>();
export const onAccountLocked = (f: AccountListener) => {
  accountListeners.add(f);
  return () => void accountListeners.delete(f);
};

const clientHeaders = () => ({ 'x-platform': Platform.OS, 'x-app-version': String(Constants.expoConfig?.version ?? '') });

type SignedOutListener = () => void;
const signedOutListeners = new Set<SignedOutListener>();
export const onSignedOut = (f: SignedOutListener) => {
  signedOutListeners.add(f);
  return () => signedOutListeners.delete(f);
};

let refreshing: Promise<boolean> | null = null;

/** Exchanges the refresh token for a new pair. Single-flight, so parallel 401s trigger one refresh. */
export function refreshTokens(): Promise<boolean> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const t = await tokens.load();
    if (!t) return false;
    try {
      const res = await fetch(`${API_URL}/v1/auth/refresh`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...clientHeaders() },
        body: JSON.stringify({ refresh_token: t.refresh }),
      });
      if (res.status === 401) {
        await tokens.clear();
        signedOutListeners.forEach((f) => f());
        return false;
      }
      if (!res.ok) return false;
      const j = await res.json();
      await tokens.set(j.access_token, j.refresh_token, j.expires_in);
      return true;
    } catch {
      return false; // offline: keep the tokens and try again later
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** A valid access token, refreshed shortly before it expires. */
export async function accessToken(): Promise<string | null> {
  let t = await tokens.load();
  if (!t) return null;
  if (t.accessExpiresAt - Date.now() < 60_000) {
    await refreshTokens();
    t = await tokens.load();
  }
  return t?.access ?? null;
}

async function raw(method: string, path: string, body: unknown, token: string | null) {
  const headers: Record<string, string> = clientHeaders();
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  return fetch(`${API_URL}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

export async function request<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
  let token = auth ? await accessToken() : null;
  let res = await raw(method, path, body, token);
  if (res.status === 401 && auth) {
    if (await refreshTokens()) {
      token = (await tokens.load())?.access ?? null;
      res = await raw(method, path, body, token);
    }
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let json: any;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    // a gateway's error page, or a captive Wi-Fi sign-in page
    if (res.ok) throw new ApiError(502, 'The connection returned something unexpected. Try again.');
  }
  if (!res.ok) {
    const code: string = (json && json.error) || `Request failed (${res.status})`;
    if (res.status === 423) accountListeners.forEach((f) => f('pending_deletion'));
    if (res.status === 403 && code === 'account_suspended') accountListeners.forEach((f) => f('suspended'));
    throw new ApiError(res.status, code);
  }
  return json as T;
}

export const api = {
  get: <T>(p: string) => request<T>('GET', p),
  post: <T>(p: string, b?: unknown) => request<T>('POST', p, b ?? {}),
  put: <T>(p: string, b?: unknown) => request<T>('PUT', p, b ?? {}),
  patch: <T>(p: string, b?: unknown) => request<T>('PATCH', p, b ?? {}),
  del: <T>(p: string, b?: unknown) => request<T>('DELETE', p, b),
  public: {
    post: <T>(p: string, b: unknown) => request<T>('POST', p, b, false),
  },
  /** Downloads a response as text (data export). */
  text: async (p: string) => {
    const res = await raw('GET', p, undefined, await accessToken());
    if (!res.ok) throw new ApiError(res.status, 'Download failed');
    return res.text();
  },
};

// ---- media: presigned S3 uploads and cached signed download links ----

const urlCache = new Map<string, { url: string; exp: number }>();

export async function mediaUrl(key: string): Promise<string> {
  const hit = urlCache.get(key);
  if (hit && hit.exp > Date.now()) return hit.url;
  const { url } = await api.post<{ url: string }>('/v1/media/sign', { key });
  urlCache.set(key, { url, exp: Date.now() + 8 * 60_000 });
  return url;
}

/** Uploads a local file to S3 and returns the object key to attach to a profile, post, story or message. */
export function clearMediaCache() {
  urlCache.clear();
}

/** PUT with progress: fetch cannot report how much has gone, XMLHttpRequest can. */
function putWithProgress(url: string, blob: Blob, contentType: string, onProgress: (p: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('content-type', contentType);
    xhr.timeout = 10 * 60_000;
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new ApiError(xhr.status, 'Upload failed')));
    xhr.onerror = () => reject(new ApiError(0, 'The upload was interrupted. Check your connection.'));
    xhr.ontimeout = () => reject(new ApiError(0, 'The upload took too long. Try again on a better connection.'));
    xhr.send(blob);
  });
}

export async function uploadMedia(localUri: string, contentType: string, purpose: 'avatar' | 'chat' | 'snap' | 'post' | 'story', onProgress?: (p: number) => void) {
  const blob = await (await fetch(localUri)).blob();
  const id = beginUpload(purpose);
  try {
    const { key, url } = await api.post<{ key: string; url: string }>('/v1/media/upload', { content_type: contentType, size: blob.size, purpose });
    await putWithProgress(url, blob, contentType, (p) => {
      moveUpload(id, p);
      onProgress?.(p);
    });
    return key;
  } finally {
    endUpload(id);
  }
}
