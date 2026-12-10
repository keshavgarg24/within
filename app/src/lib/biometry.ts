import { Platform } from 'react-native';

/** What this phone calls its screen unlock, for wording. */
export const BIOMETRY = Platform.OS === 'ios' ? 'Face ID' : 'fingerprint';
