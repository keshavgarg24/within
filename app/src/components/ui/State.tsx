import { Ionicons } from '@expo/vector-icons';
import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { Illustration, type ArtKind } from '@/components/brand/Illustration';
import { radius, space, type, useTheme } from '@/theme';
import { Button, type IconName } from './Button';

export function Empty({ art = 'circle', title, body, action, onAction }: { art?: ArtKind; title: string; body?: string; action?: string; onAction?: () => void }) {
  const t = useTheme();
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center', minHeight: 300, padding: space.xl, gap: 8 }}>
      <Illustration kind={art} size={124} />
      <Text style={[type.h2, { color: t.text, textAlign: 'center', marginTop: 6 }]}>{title}</Text>
      {body ? <Text style={[type.body, { color: t.textDim, textAlign: 'center', maxWidth: 320 }]}>{body}</Text> : null}
      {action && onAction ? <Button title={action} onPress={onAction} variant="soft" size="md" style={{ marginTop: 10 }} /> : null}
    </View>
  );
}

/** Shown when a request failed: says what happened and lets the person try again. */
export function ErrorState({ message, onRetry }: { message?: string | null; onRetry?: () => void }) {
  const t = useTheme();
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center', minHeight: 300, padding: space.xl, gap: 8 }}>
      <View style={{ width: 64, height: 64, borderRadius: 22, backgroundColor: t.danger + '1f', alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="cloud-offline-outline" size={30} color={t.danger} />
      </View>
      <Text style={[type.h2, { color: t.text }]}>Something went wrong</Text>
      <Text style={[type.body, { color: t.textDim, textAlign: 'center' }]}>{message || 'Check your connection and try again.'}</Text>
      {onRetry ? <Button title="Try again" onPress={onRetry} variant="soft" size="md" style={{ marginTop: 8 }} /> : null}
    </View>
  );
}

/** A pulsing placeholder block, so a screen keeps its shape while data loads. */
export function Skeleton({ height = 16, width = '100%', radius: r = 10 }: { height?: number; width?: number | `${number}%`; radius?: number }) {
  const t = useTheme();
  const v = useSharedValue(0);
  useEffect(() => {
    v.value = withRepeat(withTiming(1, { duration: 900 }), -1, true);
  }, []);
  const style = useAnimatedStyle(() => ({ opacity: interpolate(v.value, [0, 1], [0.45, 0.9]) }));
  return <Animated.View style={[{ height, width, borderRadius: r, backgroundColor: t.border }, style]} />;
}

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  const t = useTheme();
  return (
    <View style={{ gap: 12, minHeight: Math.max(rows, 4) * 94 }}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 14, alignItems: 'center', backgroundColor: t.surface, borderRadius: radius.lg, padding: 14 }}>
          <Skeleton width={54} height={54} radius={27} />
          <View style={{ flex: 1, gap: 8 }}>
            <Skeleton height={15} width="55%" />
            <Skeleton height={12} width="80%" />
          </View>
        </View>
      ))}
    </View>
  );
}

export function Banner({ tone = 'info', icon, title, body, action, onAction, onClose }: {
  tone?: 'info' | 'warning' | 'danger' | 'success';
  icon?: IconName;
  title: string;
  body?: string;
  action?: string;
  onAction?: () => void;
  onClose?: () => void;
}) {
  const t = useTheme();
  const c = { info: t.accent, warning: t.warning, danger: t.danger, success: t.success }[tone];
  return (
    <View style={{ flexDirection: 'row', gap: 12, backgroundColor: c + '1c', borderRadius: radius.lg, paddingVertical: body || action ? 14 : 12, paddingHorizontal: 14, alignItems: body || action ? 'flex-start' : 'center' }}>
      <Ionicons name={icon ?? (tone === 'success' ? 'checkmark-circle' : tone === 'info' ? 'information-circle' : 'warning')} size={22} color={c} style={{ marginTop: body || action ? 1 : 0 }} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={[type.small, { color: t.text, fontWeight: '800' }]}>{title}</Text>
        {body ? <Text style={[type.small, { color: t.textDim }]}>{body}</Text> : null}
        {action && onAction ? (
          <Pressable onPress={onAction} hitSlop={8} style={{ marginTop: 4 }}>
            <Text style={[type.small, { color: c, fontWeight: '800' }]}>{action}</Text>
          </Pressable>
        ) : null}
      </View>
      {onClose ? (
        <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Dismiss">
          <Ionicons name="close" size={18} color={t.textDim} />
        </Pressable>
      ) : null}
    </View>
  );
}
