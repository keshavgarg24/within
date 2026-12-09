import { useState } from 'react';
import { Text, View } from 'react-native';
import { Illustration } from '@/components/brand/Illustration';
import { Banner, Button } from '@/components/ui';
import { api, friendly } from '@/lib/api';
import { dayLabel } from '@/lib/format';
import { useAuth } from '@/store/auth';
import { type, useTheme } from '@/theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** Shown instead of the app while an account is waiting to be deleted: restore it, or leave it be. */
export default function Restore() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { me, refreshMe, signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const due = me?.deletion_due_at ? new Date(me.deletion_due_at) : null;
  const days = due ? Math.max(0, Math.ceil((due.getTime() - Date.now()) / 86400_000)) : 0;

  const restore = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.post('/v1/me/restore');
      await refreshMe();
    } catch (e) {
      setErr(e instanceof Error ? friendly(e.message) : 'Could not restore the account');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg, padding: 24, paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24, justifyContent: 'space-between' }}>
      <View style={{ alignItems: 'center', gap: 14 }}>
        <Illustration kind="lock" size={150} />
        <Text style={[type.title, { color: t.text, textAlign: 'center' }]}>Your account is scheduled for deletion</Text>
        <Text style={[type.body, { color: t.textDim, textAlign: 'center' }]}>
          {due ? `Everything will be permanently deleted on ${dayLabel(due)} (${days} day${days === 1 ? '' : 's'} left). ` : ''}
          Until then your location is not shared and you are hidden from your circles.
        </Text>
      </View>
      <View style={{ gap: 12 }}>
        {err ? <Banner tone="danger" title={err} /> : null}
        <Button title="Restore my account" variant="accent" onPress={restore} loading={busy} />
        <Button title="Sign out" variant="ghost" onPress={() => void signOut()} />
      </View>
    </View>
  );
}
