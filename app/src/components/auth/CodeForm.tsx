import { useEffect, useState } from 'react';
import { Pressable, Text } from 'react-native';
import { Button } from '@/components/ui';
import { friendly } from '@/lib/api';
import { type, useTheme } from '@/theme';
import { CodeInput } from './CodeInput';

const WAIT = 30; // seconds before another code can be asked for

/** The code boxes with their button, error and "send it again". */
export function CodeForm({ action, submit, resend }: { action: string; submit(code: string): Promise<void>; resend(): Promise<void> }) {
  const t = useTheme();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [wait, setWait] = useState(WAIT);

  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const run = async (value: string) => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      await submit(value);
    } catch (e) {
      setErr(e instanceof Error ? friendly(e.message) : 'That did not work. Try again.');
      setCode('');
    } finally {
      setBusy(false);
    }
  };
  const again = async () => {
    setErr(null);
    setCode('');
    setWait(WAIT);
    try {
      await resend();
    } catch (e) {
      setErr(e instanceof Error ? friendly(e.message) : 'Could not send a new code');
    }
  };

  return (
    <>
      <CodeInput value={code} onChange={setCode} onDone={run} error={!!err} />
      {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
      <Button title={action} variant="accent" onPress={() => run(code)} loading={busy} disabled={code.length < 6} />
      <Pressable onPress={again} disabled={!!wait} hitSlop={10} style={{ alignItems: 'center', padding: 8 }} accessibilityRole="button">
        <Text style={{ color: wait ? t.textDim : t.accent, fontWeight: '700' }}>{wait ? `Send a new code in ${wait}s` : 'Send a new code'}</Text>
      </Pressable>
      <Text style={[type.tiny, { color: t.textDim, textAlign: 'center' }]}>Nothing there? Look in spam, and check the address is right.</Text>
    </>
  );
}
