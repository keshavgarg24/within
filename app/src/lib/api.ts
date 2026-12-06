import { API_URL } from './config';
import { tokens } from './tokens';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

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
        headers: { 'content-type': 'application/json' },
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
  const headers: Record<string, string> = {};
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
  const json = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new ApiError(res.status, (json && json.error) || `Request failed (${res.status})`);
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
export async function uploadMedia(localUri: string, contentType: string, purpose: 'avatar' | 'chat' | 'snap' | 'post' | 'story') {
  const blob = await (await fetch(localUri)).blob();
  const { key, url } = await api.post<{ key: string; url: string }>('/v1/media/upload', {
    content_type: contentType,
    size: blob.size,
    purpose,
  });
  const put = await fetch(url, { method: 'PUT', headers: { 'content-type': contentType }, body: blob });
  if (!put.ok) throw new ApiError(put.status, 'Upload failed');
  return key;
}
