import * as SecureStore from 'expo-secure-store';

const key = (uid: string) => `within.onboarded.${uid}`;
export const isOnboarded = async (uid: string) => (await SecureStore.getItemAsync(key(uid)).catch(() => null)) === '1';
export const markOnboarded = (uid: string) => SecureStore.setItemAsync(key(uid), '1').catch(() => {});
