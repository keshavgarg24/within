import { Tabs } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import { Platform } from 'react-native';
import { FloatingTabBar, type TabItem } from '@/components/FloatingTabBar';
import { totalUnread, useChats } from '@/lib/chat/store';
import { useFlag } from '@/store/flags';
import { useTheme } from '@/theme';

/** iOS uses the system tab bar (Liquid Glass on iOS 26+); Android gets a matching floating bar. */
export default function TabsLayout() {
  const t = useTheme();
  const feedOn = useFlag('feed');
  const drivingOn = useFlag('driving_reports');
  const unread = useChats(totalUnread);
  const badge = unread > 0 ? (unread > 99 ? '99+' : String(unread)) : undefined;
  const all = [
    { name: 'index', label: 'Spaces', sf: 'mappin.circle.fill', icon: 'location-outline', iconOn: 'location' },
    { name: 'driving', label: 'Driving', sf: 'car.fill', icon: 'car-outline', iconOn: 'car' },
    { name: 'safety', label: 'Safety', sf: 'shield.lefthalf.filled', icon: 'shield-outline', iconOn: 'shield' },
    { name: 'chat', label: 'Chat', sf: 'bubble.left.and.bubble.right.fill', icon: 'chatbubbles-outline', iconOn: 'chatbubbles' },
    { name: 'feed', label: 'Feed', sf: 'photo.stack.fill', icon: 'images-outline', iconOn: 'images' },
  ] as const;
  const shown = (name: string) => (name !== 'feed' || feedOn) && (name !== 'driving' || drivingOn);
  const tabs = all.filter((x) => shown(x.name));

  if (Platform.OS === 'android') {
    const items: TabItem[] = tabs.map((x) => ({ name: x.name, label: x.label, icon: x.icon, iconOn: x.iconOn, badge: x.name === 'chat' ? badge : undefined }));
    return (
      <Tabs screenOptions={{ headerShown: false, animation: 'fade', sceneStyle: { backgroundColor: t.bg } }} tabBar={(p) => <FloatingTabBar items={items} state={p.state} onSelect={p.navigateToTab} />}>
        {all.map((x) => (
          <Tabs.Screen key={x.name} name={x.name} />
        ))}
      </Tabs>
    );
  }
  return (
    <NativeTabs tintColor={t.accent} minimizeBehavior="never">
      {tabs.map((x) => (
        <NativeTabs.Trigger key={x.name} name={x.name} disableAutomaticContentInsets={x.name === 'index'}>
          <NativeTabs.Trigger.Label>{x.label}</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={x.sf} />
          {x.name === 'chat' && badge ? <NativeTabs.Trigger.Badge>{badge}</NativeTabs.Trigger.Badge> : null}
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
  );
}
