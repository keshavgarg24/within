import { Button } from '@/components/ui';

/**
 * "Continue with Google" is wired on the server (POST /v1/auth/google verifies the ID token). The native Google
 * sign-in module is added once the OAuth client IDs exist (see GOOGLE_IOS_CLIENT_ID in lib/config.ts).
 */
export function GoogleButton() {
  return <Button title="Continue with Google" variant="soft" icon="logo-google" onPress={() => {}} />;
}
