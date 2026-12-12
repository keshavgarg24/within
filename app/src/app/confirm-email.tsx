import { useEffect } from 'react';
import { Pressable, Text } from 'react-native';
import { AuthShell } from '@/components/auth/AuthShell';
import { CodeForm } from '@/components/auth/CodeForm';
import { api } from '@/lib/api';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme';

/** For an account whose address was never confirmed: the app opens once it is. */
export default function ConfirmEmail() {
  const t = useTheme();
  const { me, refreshMe, signOut } = useAuth();
  const send = () => api.post('/v1/auth/verify/send') as Promise<void>;
  useEffect(() => {
    send().catch(() => {});
  }, []);
  return (
    <AuthShell scene={{ prop: 'mail', mood: 'wow' }} title="Confirm your email" subtitle={`Type the code we sent to ${me?.email ?? 'your address'} to continue.`}>
      <CodeForm
        action="Confirm"
        submit={async (code) => {
          await api.post('/v1/auth/verify', { code });
          await refreshMe();
        }}
        resend={send}
      />
      <Pressable onPress={() => void signOut()} style={{ alignItems: 'center', padding: 8 }} accessibilityRole="button">
        <Text style={{ color: t.textDim }}>Use a different account</Text>
      </Pressable>
    </AuthShell>
  );
}
