type Mod = typeof import('expo-alternate-app-icons');
let mod: Mod | null = null;
try {
  mod = require('expo-alternate-app-icons') as Mod;
} catch {
  mod = null; // the native part is not in this build
}

const NAMES: Record<string, string> = { new_year: 'NewYear', republic: 'Republic', holi: 'Holi', independence: 'Independence', diwali: 'Diwali', christmas: 'Christmas' };

/**
 * Makes the home-screen icon match what the server says today: the festival's icon, or the standard one.
 * There is no picker in the app. iOS shows its own short notice when the icon changes.
 */
export async function followSeasonIcon(season: string | undefined | null) {
  if (!mod) return;
  const want = (season && NAMES[season]) || null;
  try {
    if ((mod.getAppIconName() ?? null) !== want) await mod.setAlternateAppIcon(want);
  } catch {
    /* the phone does not allow it: keep the current icon */
  }
}
