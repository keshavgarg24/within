import Svg, { Circle, Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';

/** The Within mark: a dot (you) inside fading rings (the people who can see you). Same geometry as the app icon. */
export function LogoMark({ size = 96, color = '#fff', tile = false }: { size?: number; color?: string; tile?: boolean }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 1024 1024">
      {tile ? (
        <>
          <Defs>
            <LinearGradient id="tile" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#cc5079" />
              <Stop offset="1" stopColor="#8a2d4d" />
            </LinearGradient>
            <RadialGradient id="glow" cx="0.3" cy="0.2" r="0.8">
              <Stop offset="0" stopColor="#fff" stopOpacity="0.22" />
              <Stop offset="1" stopColor="#fff" stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Rect width="1024" height="1024" rx="230" fill="url(#tile)" />
          <Rect width="1024" height="1024" rx="230" fill="url(#glow)" />
        </>
      ) : null}
      <Circle cx="512" cy="512" r="236" stroke={color} strokeWidth={30} fill="none" opacity={0.92} />
      <Circle cx="512" cy="512" r="338" stroke={color} strokeWidth={22} fill="none" opacity={0.5} />
      <Circle cx="512" cy="512" r="440" stroke={color} strokeWidth={16} fill="none" opacity={0.24} />
      <Circle cx="512" cy="512" r="116" fill={color} />
    </Svg>
  );
}
