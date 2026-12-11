import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Button, Empty, ErrorState, ListSkeleton, SectionTitle, TextField } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api, friendly } from '@/lib/api';
import { ago } from '@/lib/format';
import { useToasts } from '@/store/toasts';
import { radius, type, useTheme } from '@/theme';

type Ticket = { id: number; subject: string; status: 'open' | 'resolved'; updated_at: string; messages: { from_team: boolean; body: string; created_at: string }[] };

/** Help and support: write to the team, and read their answers here. */
export default function Support() {
  const t = useTheme();
  const q = useQuery(() => api.get<Ticket[]>('/v1/support'), [], 'support');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [reply, setReply] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const run = async (f: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setErr(null);
    try {
      await f();
      await q.refetch();
      useToasts.getState().push({ title: done, icon: 'checkmark-circle' });
      return true;
    } catch (e) {
      setErr(e instanceof Error ? friendly(e.message) : 'Could not send. Try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const create = () =>
    run(() => api.post('/v1/support', { subject: subject.trim(), message: message.trim() }), 'Sent to the team').then((ok) => {
      if (ok) {
        setSubject('');
        setMessage('');
      }
    });
  const add = (id: number) => run(() => api.post(`/v1/support/${id}`, { message: reply.trim() }), 'Sent').then((ok) => ok && setReply(''));

  return (
    <ScreenFrame title="Help and support" onRefresh={q.refetch}>
      <Text style={[type.body, { color: t.textDim }]}>Tell us what happened. Answers arrive here and by email.</Text>
      <TextField label="Subject" value={subject} onChangeText={setSubject} maxLength={120} />
      <TextField label="What happened?" value={message} onChangeText={setMessage} multiline maxLength={4000} />
      {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
      <Button title="Send to the team" variant="accent" onPress={create} loading={busy} disabled={!subject.trim() || !message.trim()} />

      <SectionTitle>Your requests</SectionTitle>
      {q.loading && !q.data ? <ListSkeleton rows={2} /> : null}
      {q.error && !q.data ? <ErrorState message={q.error} onRetry={q.refetch} /> : null}
      {q.data?.length === 0 ? <Empty art="inbox" title="Nothing yet" body="What you send appears here with our answers." /> : null}
      {(q.data ?? []).map((x) => (
        <View key={x.id} style={{ backgroundColor: t.surface, borderRadius: radius.lg, padding: 14, gap: 10 }}>
          <Pressable onPress={() => { setOpen(open === x.id ? null : x.id); setReply(''); }} accessibilityRole="button">
            <Text style={[type.h2, { color: t.text }]}>{x.subject}</Text>
            <Text style={[type.small, { color: x.status === 'resolved' ? t.textDim : t.accent }]}>
              {x.status === 'resolved' ? 'Resolved' : x.messages.at(-1)?.from_team ? 'The team replied' : 'Waiting for the team'} · {ago(x.updated_at)}
            </Text>
          </Pressable>
          {open === x.id ? (
            <>
              {x.messages.map((m, i) => (
                <View key={i} style={{ alignSelf: m.from_team ? 'flex-start' : 'flex-end', maxWidth: '88%', backgroundColor: m.from_team ? t.accentSoft : t.primarySoft, borderRadius: 14, padding: 10 }}>
                  <Text style={[type.tiny, { color: t.textDim }]}>{m.from_team ? 'Within team' : 'You'} · {ago(m.created_at)}</Text>
                  <Text style={[type.body, { color: t.text }]}>{m.body}</Text>
                </View>
              ))}
              <TextField label={x.status === 'resolved' ? 'Still a problem? Write again' : 'Add a message'} value={reply} onChangeText={setReply} multiline maxLength={4000} />
              <Button title="Send" size="sm" variant="soft" onPress={() => void add(x.id)} loading={busy} disabled={!reply.trim()} />
            </>
          ) : null}
        </View>
      ))}
    </ScreenFrame>
  );
}
