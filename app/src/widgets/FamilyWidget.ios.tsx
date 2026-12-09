import { HStack, Image, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { containerBackground, font, foregroundStyle, lineLimit } from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';
import type { FamilyWidgetProps } from './types';

function FamilyWidget(p: FamilyWidgetProps, env: WidgetEnvironment) {
  'widget';
  const rose = env.colorScheme === 'dark' ? '#E2789C' : '#a63d60';
  const bg = containerBackground(env.colorScheme === 'dark' ? '#17171C' : '#FFFFFF', 'widget');
  const people = p.people ?? [];
  const first = people[0];
  if (env.widgetFamily === 'accessoryInline') return <Text>{first ? first.name + ': ' + first.where : 'Within'}</Text>;
  if (env.widgetFamily === 'accessoryCircular') {
    return (
      <VStack modifiers={[bg]}>
        <Image systemName="person.2.fill" size={18} />
        <Text modifiers={[font({ size: 14, weight: 'bold' })]}>{String(people.length)}</Text>
      </VStack>
    );
  }
  const rows = env.widgetFamily === 'accessoryRectangular' ? 2 : env.widgetFamily === 'systemSmall' ? 3 : 4;
  return (
    <VStack alignment="leading" spacing={6} modifiers={[bg]}>
      {env.widgetFamily !== 'accessoryRectangular' ? (
        <Text modifiers={[font({ size: 13, weight: 'bold' }), foregroundStyle(rose), lineLimit(1)]}>{p.circle || 'Within'}</Text>
      ) : null}
      {people.length === 0 ? <Text modifiers={[font({ size: 13 })]}>Open Within to see your people</Text> : null}
      {people.slice(0, rows).map((m) => (
        <HStack key={m.name} spacing={6}>
          <Text modifiers={[font({ size: 13, weight: 'semibold' }), lineLimit(1)]}>{m.name}</Text>
          <Spacer />
          <Text modifiers={[font({ size: 12 }), foregroundStyle('gray'), lineLimit(1)]}>{m.where}</Text>
          {env.widgetFamily === 'systemMedium' && m.battery >= 0 ? (
            <Text modifiers={[font({ size: 12 }), foregroundStyle(m.battery <= 15 ? 'red' : 'gray')]}>{m.battery + '%'}</Text>
          ) : null}
        </HStack>
      ))}
      <Spacer />
    </VStack>
  );
}

export const familyWidget = createWidget<FamilyWidgetProps>('FamilyWidget', FamilyWidget, { circle: '', people: [] });
