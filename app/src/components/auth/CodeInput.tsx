import { type ComponentRef, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useTheme, z } from '@/theme';

/** Six boxes over one hidden field, so pasting and the keyboard's "from Mail" suggestion both just work. */
export function CodeInput({ value, onChange, onDone, error }: { value: string; onChange(v: string): void; onDone(v: string): void; error?: boolean }) {
  const t = useTheme();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  return (
    <Pressable onPress={() => input.current?.focus()} accessibilityLabel="Six digit code" style={{ flexDirection: 'row', gap: 8 }}>
      {Array.from({ length: 6 }, (_, i) => {
        const active = focused && i === Math.min(value.length, 5);
        return (
          <View key={i} style={{ flex: 1, height: z(58), borderRadius: 14, borderWidth: active || error ? 2 : 1, borderColor: error ? t.danger : active ? t.accent : t.border, backgroundColor: t.surface, alignItems: 'center', justifyContent: 'center' }}>
            <Text maxFontSizeMultiplier={1.2} style={{ color: t.text, fontSize: z(24), fontWeight: '800', fontVariant: ['tabular-nums'] }}>{value[i] ?? ''}</Text>
          </View>
        );
      })}
      <TextInput
        ref={input}
        value={value}
        onChangeText={(v) => {
          const digits = v.replace(/\D/g, '').slice(0, 6);
          onChange(digits);
          if (digits.length === 6 && digits !== value) onDone(digits);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        autoFocus
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        caretHidden
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, opacity: 0.02, color: 'transparent' }}
      />
    </Pressable>
  );
}
