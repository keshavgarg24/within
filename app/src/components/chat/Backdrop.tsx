import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import { useCustomWallpaper, WALLPAPERS } from '@/lib/chat/look';
import { useTheme } from '@/theme';

/** The picture behind a conversation: the person's own photo, a gradient or a plain colour. */
export function Backdrop({ room, name, version }: { room: string; name?: string; version: number }) {
  const t = useTheme();
  const own = useCustomWallpaper(room, version);
  const dark = t.scheme === 'dark';
  const chosen = WALLPAPERS[name ?? 'sand'] ?? WALLPAPERS.sand!;
  const colors = dark ? chosen.dark : chosen.light;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {name === 'custom' && own ? (
        <>
          <Image source={{ uri: own }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="none" />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: dark ? '#00000088' : '#ffffff40' }]} />
        </>
      ) : colors.length > 1 ? (
        <LinearGradient colors={colors as [string, string]} style={StyleSheet.absoluteFill} />
      ) : (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colors[0] }]} />
      )}
    </View>
  );
}
