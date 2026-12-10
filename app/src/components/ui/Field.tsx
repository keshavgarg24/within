import { Ionicons } from '@expo/vector-icons';
import { ComponentRef, forwardRef, useState } from 'react';
import { Pressable, Text, TextInput, TextInputProps, View } from 'react-native';
import { radius, space, type, useTheme, z } from '@/theme';
import type { IconName } from './Button';

/** Labelled text input with an optional leading icon, a show/hide switch for passwords and an error line. */
export const TextField = forwardRef<ComponentRef<typeof TextInput>, TextInputProps & { label: string; error?: string | null; icon?: IconName; hint?: string }>(function TextField(
  { label, error, icon, hint, style, secureTextEntry, ...props },
  ref,
) {
  const t = useTheme();
  const [focus, setFocus] = useState(false);
  const [shown, setShown] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={[type.small, { color: t.textDim, marginLeft: 4 }]}>{label}</Text>
      <View
        style={{
          height: props.multiline ? undefined : z(52),
          minHeight: z(52),
          borderRadius: radius.md,
          borderWidth: 1.5,
          borderColor: error ? t.danger : focus ? t.accent : t.border,
          backgroundColor: t.surface,
          flexDirection: 'row',
          alignItems: props.multiline ? 'flex-start' : 'center',
          paddingHorizontal: space.lg,
          gap: 10,
        }}
      >
        {icon ? <Ionicons name={icon} size={20} color={focus ? t.accent : t.textDim} style={{ marginTop: props.multiline ? 15 : 0 }} /> : null}
        <TextInput
          ref={ref}
          {...props}
          secureTextEntry={secureTextEntry && !shown}
          accessibilityLabel={label}
          placeholderTextColor={t.textDim}
          onFocus={(e) => {
            setFocus(true);
            props.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocus(false);
            props.onBlur?.(e);
          }}
          style={[{ flex: 1, color: t.text, fontSize: 16, paddingVertical: props.multiline ? 14 : 0 }, style]}
        />
        {secureTextEntry ? (
          <Pressable onPress={() => setShown((v) => !v)} hitSlop={12} accessibilityLabel={shown ? 'Hide password' : 'Show password'}>
            <Ionicons name={shown ? 'eye-off-outline' : 'eye-outline'} size={20} color={t.textDim} />
          </Pressable>
        ) : null}
      </View>
      {error ? <Text style={[type.small, { color: t.danger, marginLeft: 4 }]}>{error}</Text> : hint ? <Text style={[type.tiny, { color: t.textDim, marginLeft: 4 }]}>{hint}</Text> : null}
    </View>
  );
});

export function SearchField({ value, onChangeText, placeholder = 'Search', onSubmit, autoFocus }: { value: string; onChangeText(v: string): void; placeholder?: string; onSubmit?(): void; autoFocus?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ height: z(42), borderRadius: 12, backgroundColor: t.surfaceAlt, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, gap: 8 }}>
      <Ionicons name="search" size={18} color={t.textDim} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={t.textDim}
        returnKeyType="search"
        autoCorrect={false}
        autoFocus={autoFocus}
        onSubmitEditing={onSubmit}
        accessibilityLabel={placeholder}
        style={{ flex: 1, color: t.text, fontSize: 16 }}
      />
      {value ? (
        <Pressable onPress={() => onChangeText('')} hitSlop={10} accessibilityLabel="Clear">
          <Ionicons name="close-circle" size={18} color={t.textDim} />
        </Pressable>
      ) : null}
    </View>
  );
}
