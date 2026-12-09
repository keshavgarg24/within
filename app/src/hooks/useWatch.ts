import { useEffect } from 'react';
import { AppState } from 'react-native';
import { api } from '@/lib/api';

/** While I am looking at someone, ask their phone for precise, frequent updates. */
export function useWatch(userId: string | null | undefined) {
  useEffect(() => {
    if (!userId) return;
    const ping = () => AppState.currentState === 'active' && api.post(`/v1/users/${userId}/watch`).catch(() => {});
    ping();
    const id = setInterval(ping, 30_000);
    return () => clearInterval(id);
  }, [userId]);
}
