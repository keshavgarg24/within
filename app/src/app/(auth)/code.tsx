import { useLocalSearchParams, useRouter } from 'expo-router';
import { AuthShell } from '@/components/auth/AuthShell';
import { CodeForm } from '@/components/auth/CodeForm';
import { useAuth } from '@/store/auth';

/** Typing the emailed code: to finish signing up, or to sign in. */
export default function Code() {
  const router = useRouter();
  const { email, signup } = useLocalSearchParams<{ email: string; signup?: string }>();
  const { verifySignup, resendSignup, signInWithCode, requestCode } = useAuth();
  return (
    <AuthShell scene={{ prop: 'mail', mood: 'wow' }} title="Check your email" subtitle={`We sent a 6-digit code to ${email}.`} back>
      <CodeForm
        action={signup ? 'Create account' : 'Sign in'}
        submit={async (code) => {
          if (!signup) return signInWithCode(email, code);
          await verifySignup(signup, code); // the app moves on to the welcome screens by itself
        }}
        resend={() => (signup ? resendSignup(signup) : requestCode(email))}
      />
    </AuthShell>
  );
}
