import { ActivityIndicator, Pressable, Text } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useTheme } from '@/theme';

/** "Continue with Google", following Google's button guidelines (white pill, the four-colour G). */
export function GoogleButton({ label = 'Continue with Google', onPress, loading, disabled }: { label?: string; onPress(): void; loading?: boolean; disabled?: boolean }) {
  const t = useTheme();
  const dark = t.scheme === 'dark';
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        height: 54,
        borderRadius: 16,
        backgroundColor: dark ? '#131314' : '#fff',
        borderWidth: 1,
        borderColor: dark ? '#8e918f' : '#dadce0',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        opacity: disabled ? 0.5 : pressed ? 0.88 : 1,
      })}
    >
      {loading ? (
        <ActivityIndicator color={dark ? '#e3e3e3' : '#1f1f1f'} />
      ) : (
        <>
          <Svg width={20} height={20} viewBox="0 0 18 18">
            <Path d="M17.64 9.2045c0-.6381-.0573-1.2518-.1636-1.8409H9v3.4814h4.8436c-.2086 1.125-.8427 2.0782-1.7959 2.7164v2.2581h2.9087c1.7018-1.5668 2.6836-3.874 2.6836-6.615z" fill="#4285F4" />
            <Path d="M9 18c2.43 0 4.4673-.806 5.9564-2.1805l-2.9087-2.2581c-.8059.54-1.8368.859-3.0477.859-2.344 0-4.3282-1.5831-5.036-3.7104H.9574v2.3318C2.4382 15.9832 5.4818 18 9 18z" fill="#34A853" />
            <Path d="M3.964 10.71c-.18-.54-.2822-1.1168-.2822-1.71s.1022-1.17.2822-1.71V4.9582H.9574C.3477 6.1732 0 7.5477 0 9s.3477 2.8268.9574 4.0418L3.964 10.71z" fill="#FBBC05" />
            <Path d="M9 3.5795c1.3214 0 2.5077.4545 3.4405 1.346l2.5813-2.5814C13.4632.8918 11.426 0 9 0 5.4818 0 2.4382 2.0168.9574 4.9582L3.964 7.29C4.6718 5.1627 6.656 3.5795 9 3.5795z" fill="#EA4335" />
          </Svg>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={{ color: dark ? '#e3e3e3' : '#1f1f1f', fontSize: 16, fontWeight: '600' }}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}
