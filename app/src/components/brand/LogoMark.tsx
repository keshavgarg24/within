import { View } from 'react-native';
import { Emblem } from './Emblem';

/** The logo sized to sit inside a square tile (app icon previews). */
export function LogoMark({ size = 96 }: { size?: number }) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Emblem height={size * 0.26} />
    </View>
  );
}
