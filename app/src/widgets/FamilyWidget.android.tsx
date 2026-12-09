import { Column, Row, Spacer, Text } from '@expo/ui/jetpack-compose';
import { background, fillMaxSize, fillMaxWidth, paddingAll } from '@expo/ui/jetpack-compose/modifiers';
import { createWidget } from 'expo-widgets';
import type { FamilyWidgetProps } from './types';

function FamilyWidget(p: FamilyWidgetProps, env: { colorScheme?: 'light' | 'dark' }) {
  'widget';
  const dark = env.colorScheme === 'dark';
  const ink = dark ? '#F5F4F8' : '#0F0E12';
  const dim = dark ? '#9C9AA6' : '#6C6A74';
  const people = p.people ?? [];
  return (
    <Column modifiers={[fillMaxSize(), background(dark ? '#17171C' : '#FFFFFF'), paddingAll(12)]}>
      <Text color={dark ? '#E2789C' : '#a63d60'}>{p.circle || 'Within'}</Text>
      {people.slice(0, 4).map((m) => (
        <Row key={m.name} modifiers={[fillMaxWidth()]}>
          <Text color={ink}>{m.name}</Text>
          <Spacer />
          <Text color={dim}>{m.where}</Text>
        </Row>
      ))}
    </Column>
  );
}

export const familyWidget = createWidget<FamilyWidgetProps>('FamilyWidget', FamilyWidget, { circle: '', people: [] });
