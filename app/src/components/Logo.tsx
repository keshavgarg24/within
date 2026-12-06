import { Text, View } from 'react-native';
import { BRAND } from '@/theme';

/** The Within mark: a solid brand-colour tile with the white lowercase wordmark. */
export function Logo({ size = 96 }: { size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.225,
        backgroundColor: BRAND,
        alignItems: 'center',
        justifyContent: 'center',
        shadowColor: BRAND,
        shadowOpacity: 0.35,
        shadowRadius: size * 0.18,
        shadowOffset: { width: 0, height: size * 0.08 },
        elevation: 8,
      }}
    >
      <Text style={{ color: '#fff', fontSize: size * 0.215, fontWeight: '800', letterSpacing: -size * 0.006 }} allowFontScaling={false}>
        within
      </Text>
    </View>
  );
}
