import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import { Linking, Text, View } from 'react-native';
import { Illustration, type ArtKind } from '@/components/brand/Illustration';
import { Sheet } from '@/components/chat/Sheet';
import { Button } from '@/components/ui';
import { api } from '@/lib/api';
import { DEV } from '@/lib/dev';
import { registerForPush } from '@/lib/push';
import { useFlags } from '@/store/flags';
import { usePrompts } from '@/store/prompts';
import { type, useTheme } from '@/theme';

function Pitch({ art, title, children }: { art: ArtKind; title: string; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ alignItems: 'center', gap: 10, paddingHorizontal: 22, paddingTop: 6, paddingBottom: 16 }}>
      <Illustration kind={art} size={112} />
      <Text style={[type.title, { color: t.text, textAlign: 'center' }]}>{title}</Text>
      {children}
    </View>
  );
}

/** The sponsor, developer and notification sheets, mounted once for the whole app. */
export function PromptsHost() {
  const t = useTheme();
  const router = useRouter();
  const { sponsor, about, notify, idea, set } = usePrompts();
  const cfg = useFlags((s) => s.config);
  const link = { coffee: cfg.coffee_url || DEV.coffee, github: cfg.github_url || DEV.github, portfolio: cfg.portfolio_url || DEV.portfolio };
  const open = (url: string) => Linking.openURL(url).catch(() => {});
  const turnOn = async () => {
    set({ notify: false });
    const p = await Notifications.getPermissionsAsync().catch(() => null);
    if (p && !p.granted && p.canAskAgain) await registerForPush().catch(() => {});
    else if (p && !p.granted) await Linking.openSettings().catch(() => {});
  };
  return (
    <>
      <Sheet visible={sponsor || about} onClose={() => set({ sponsor: false, about: false })}>
        <Pitch art="coffee" title={sponsor ? "You're all set. A quick hello" : 'About the developer'}>
          <Text style={[type.body, { color: t.textDim, textAlign: 'center' }]}>
            {sponsor
              ? `Hi, I'm ${DEV.name}. I build Within on my own, with no ads and no selling of your data. It stays free for everyone.`
              : `Within is built and looked after by ${DEV.name}, an independent developer. No ads, and no selling of your data.`}
          </Text>
          <Text style={[type.small, { color: t.textDim, textAlign: 'center' }]}>
            Servers and upkeep cost money each month. If Within is useful to you and you would like to chip in, you can sponsor the project. If not, that is completely fine.
          </Text>
          <View style={{ alignSelf: 'stretch', gap: 10, marginTop: 6 }}>
            <Button title="Buy me a coffee" icon="cafe-outline" variant="accent" onPress={() => open(link.coffee)} />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title="GitHub" icon="logo-github" variant="soft" size="md" style={{ flex: 1 }} onPress={() => open(link.github)} />
              <Button title="Portfolio" icon="globe-outline" variant="soft" size="md" style={{ flex: 1 }} onPress={() => open(link.portfolio)} />
            </View>
            <Button title={sponsor ? 'Maybe later' : 'Close'} variant="ghost" onPress={() => set({ sponsor: false, about: false })} />
          </View>
        </Pitch>
      </Sheet>
      <Sheet visible={!!idea} onClose={() => set({ idea: null })}>
        {idea ? (
          <Pitch art="home" title="Save this place?">
            <Text style={[type.body, { color: t.textDim, textAlign: 'center' }]}>
              {idea.user_name} has been in one spot for {idea.days > 1 ? `${idea.days} days` : 'a day'}. Save it to {idea.circle_name} and everyone is told whenever someone arrives or leaves there.
            </Text>
            <View style={{ alignSelf: 'stretch', gap: 10, marginTop: 6 }}>
              <Button title="Save as a place" icon="location-outline" variant="accent" onPress={() => { const i = idea; set({ idea: null }); setTimeout(() => router.push(`/place?circle=${i.circle_id}&lat=${i.lat}&lng=${i.lng}` as never), 350); }} />
              <Button title="Not this one" variant="soft" size="md" onPress={() => { const i = idea; set({ idea: null }); void api.post('/v1/place-suggestions/dismiss', { lat: i.lat, lng: i.lng }).catch(() => {}); }} />
              <Button title="Ask me later" variant="ghost" onPress={() => set({ idea: null })} />
            </View>
          </Pitch>
        ) : null}
      </Sheet>
      <Sheet visible={notify} onClose={() => set({ notify: false })}>
        <Pitch art="bell" title="Don't miss your people">
          <Text style={[type.body, { color: t.textDim, textAlign: 'center' }]}>
            Notifications are off, so arrivals, messages and check-ins won't reach you when the app is closed. Emergency alerts matter most.
          </Text>
          <View style={{ alignSelf: 'stretch', gap: 10, marginTop: 6 }}>
            <Button title="Turn on notifications" icon="notifications-outline" variant="accent" onPress={() => void turnOn()} />
            <Button title="Choose what I get" variant="soft" size="md" onPress={() => { set({ notify: false }); setTimeout(() => router.push('/settings/alerts' as never), 350); }} />
            <Button title="Not now" variant="ghost" onPress={() => set({ notify: false })} />
          </View>
        </Pitch>
      </Sheet>
    </>
  );
}
