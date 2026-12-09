import { HStack, Image, ProgressView, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { font, foregroundStyle, lineLimit, padding } from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity, type LiveActivityEnvironment } from 'expo-widgets';

export type FamilyActivityProps = {
  kind: 'journey' | 'sos' | 'crash';
  userId: string;
  name: string;
  destination?: string;
  remainingM?: number;
  totalM?: number;
  etaAt?: number;
  arrived?: boolean;
};

// Runs inside the widget extension: no imports, hooks or module variables are available in the body.
function FamilyActivity(p: FamilyActivityProps, env: LiveActivityEnvironment) {
  'widget';
  const rose = env.colorScheme === 'dark' ? '#E2789C' : '#a63d60';
  const alert = p.kind !== 'journey';
  const tint = alert ? '#FF3B30' : rose;
  const symbol = alert ? 'sos' : p.arrived ? 'checkmark.circle.fill' : 'car.fill';
  const km = p.remainingM === undefined ? '' : p.remainingM >= 1000 ? (p.remainingM / 1000).toFixed(1) + ' km' : Math.round(p.remainingM) + ' m';
  const eta = p.etaAt ? new Date(p.etaAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  const title = alert ? p.name + (p.kind === 'sos' ? ' needs help' : ' may have crashed') : p.arrived ? p.name + ' arrived' : p.name + ' is on the way';
  const detail = alert ? 'Open Within to see where' : (p.destination ?? '') + (eta ? ' · ETA ' + eta : '');
  const progress = p.totalM && p.remainingM !== undefined ? Math.min(1, Math.max(0, 1 - p.remainingM / p.totalM)) : 0;
  return {
    banner: (
      <VStack alignment="leading" spacing={8} modifiers={[padding({ all: 16 })]}>
        <HStack spacing={10}>
          <Image systemName={symbol} size={22} color={tint} />
          <VStack alignment="leading" spacing={2}>
            <Text modifiers={[font({ size: 17, weight: 'bold' }), lineLimit(1)]}>{title}</Text>
            <Text modifiers={[font({ size: 13 }), foregroundStyle('gray'), lineLimit(1)]}>{detail}</Text>
          </VStack>
          <Spacer />
          {!alert && !p.arrived ? <Text modifiers={[font({ size: 17, weight: 'bold' }), foregroundStyle(tint)]}>{km}</Text> : null}
        </HStack>
        {!alert ? <ProgressView value={p.arrived ? 1 : progress} /> : null}
      </VStack>
    ),
    compactLeading: <Image systemName={symbol} color={tint} />,
    compactTrailing: <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(tint)]}>{alert ? p.name : p.arrived ? 'Here' : km}</Text>,
    minimal: <Image systemName={symbol} color={tint} />,
    expandedLeading: <Image systemName={symbol} size={26} color={tint} />,
    expandedTrailing: <Text modifiers={[font({ size: 15, weight: 'bold' }), foregroundStyle(tint)]}>{alert ? 'SOS' : km}</Text>,
    expandedBottom: (
      <VStack alignment="leading" spacing={6}>
        <Text modifiers={[font({ size: 16, weight: 'bold' }), lineLimit(1)]}>{title}</Text>
        <Text modifiers={[font({ size: 13 }), foregroundStyle('gray'), lineLimit(1)]}>{detail}</Text>
        {!alert ? <ProgressView value={p.arrived ? 1 : progress} /> : null}
      </VStack>
    ),
  };
}

export const familyActivity = createLiveActivity<FamilyActivityProps>('FamilyActivity', FamilyActivity);
