import { Dimensions } from 'react-native';

const { width, height } = Dimensions.get('window');
// Sizes are drawn a touch smaller than the platform defaults and shrink a little more on narrow phones, but never
// grow on large ones: a bigger screen should show more, not bigger things. The system's own text size still applies.
export const UI_SCALE = Math.max(0.86, Math.min(0.93, Math.min(width, height) / 428));

/** Scales a design size, kept on half-points so edges stay sharp. */
export const z = (n: number) => Math.round(n * UI_SCALE * 2) / 2;
