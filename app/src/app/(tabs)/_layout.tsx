import { NativeTabs } from 'expo-router/native-tabs';
import { totalUnread, useChats } from '@/lib/chat/store';
import { useFlag } from '@/store/flags';
import { useTheme } from '@/theme';

/** System tab bar: Liquid Glass on iOS 26+, Material on Android. */
export default function TabsLayout() {
  const t = useTheme();
  const feedOn = useFlag('feed');
  const drivingOn = useFlag('driving_reports');
  const unread = useChats(totalUnread);
  const tabs = ([
    ['index', 'Spaces', 'mappin.circle.fill', 'location_on'],
    ['driving', 'Driving', 'car.fill', 'directions_car'],
    ['safety', 'Safety', 'shield.lefthalf.filled', 'shield'],
    ['chat', 'Chat', 'bubble.left.and.bubble.right.fill', 'chat'],
    ['feed', 'Feed', 'photo.stack.fill', 'photo_library'],
  ] as const).filter(([name]) => (name !== 'feed' || feedOn) && (name !== 'driving' || drivingOn));
  return (
    <NativeTabs tintColor={t.accent} minimizeBehavior="never">
      {tabs.map(([name, label, sf, md]) => (
        <NativeTabs.Trigger key={name} name={name} disableAutomaticContentInsets={name === 'index'}>
          <NativeTabs.Trigger.Label>{label}</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={sf} md={md} />
          {name === 'chat' && unread > 0 ? <NativeTabs.Trigger.Badge>{unread > 99 ? '99+' : String(unread)}</NativeTabs.Trigger.Badge> : null}
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
  );
}
