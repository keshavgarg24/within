import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';
import { useTheme } from '@/theme';

export type ArtKind = 'circle' | 'place' | 'drive' | 'shield' | 'chat' | 'pet' | 'inbox' | 'feed' | 'event' | 'list' | 'success' | 'lock' | 'search';

/** Small geometric illustrations for empty states and onboarding, drawn in the theme's own colours. */
export function Illustration({ kind, size = 120 }: { kind: ArtKind; size?: number }) {
  const t = useTheme();
  const a = t.accent;
  const soft = t.accentSoft;
  const ink = t.text;
  const card = t.surface;
  const line = t.border;
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120">
      <Circle cx="60" cy="60" r="52" fill={soft} />
      {kind === 'circle' && (
        <G>
          <Circle cx="60" cy="60" r="36" stroke={a} strokeWidth="2" strokeDasharray="3 5" fill="none" />
          <Circle cx="60" cy="60" r="12" fill={a} />
          <Circle cx="60" cy="24" r="8" fill={card} stroke={a} strokeWidth="2.5" />
          <Circle cx="91" cy="78" r="8" fill={card} stroke={a} strokeWidth="2.5" />
          <Circle cx="29" cy="78" r="8" fill={card} stroke={a} strokeWidth="2.5" />
        </G>
      )}
      {kind === 'place' && (
        <G>
          <Ellipse cx="60" cy="92" rx="26" ry="6" fill={a} opacity="0.18" />
          <Path d="M60 22c-14 0-25 10.7-25 24 0 17 25 40 25 40s25-23 25-40c0-13.3-11-24-25-24Z" fill={a} />
          <Circle cx="60" cy="46" r="10" fill={card} />
        </G>
      )}
      {kind === 'drive' && (
        <G>
          <Path d="M24 80V64c0-3 2-6 5-7l9-18c1-2 3-3 5-3h34c2 0 4 1 5 3l9 18c3 1 5 4 5 7v16Z" fill={a} />
          <Path d="M42 42h36l7 14H35Z" fill={card} opacity="0.92" />
          <Circle cx="40" cy="82" r="9" fill={ink} /><Circle cx="40" cy="82" r="3.5" fill={card} />
          <Circle cx="80" cy="82" r="9" fill={ink} /><Circle cx="80" cy="82" r="3.5" fill={card} />
          <Rect x="28" y="64" width="9" height="5" rx="2.5" fill="#ffe08a" />
          <Rect x="83" y="64" width="9" height="5" rx="2.5" fill="#ffe08a" />
        </G>
      )}
      {kind === 'shield' && (
        <G>
          <Path d="M60 20 88 31v24c0 19-12 32-28 40C44 87 32 74 32 55V31Z" fill={a} />
          <Path d="m47 58 9 9 18-20" stroke={card} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </G>
      )}
      {kind === 'chat' && (
        <G>
          <Path d="M24 34h44a8 8 0 0 1 8 8v22a8 8 0 0 1-8 8H46l-12 11V72h-10a8 8 0 0 1-8-8V42a8 8 0 0 1 8-8Z" fill={a} />
          <Path d="M52 56h40a8 8 0 0 1 8 8v18a8 8 0 0 1-8 8h-6v10L74 90H52a8 8 0 0 1-8-8V64a8 8 0 0 1 8-8Z" fill={card} stroke={line} strokeWidth="2" />
        </G>
      )}
      {kind === 'pet' && (
        <G fill={a}>
          <Ellipse cx="60" cy="74" rx="19" ry="15" />
          <Ellipse cx="36" cy="52" rx="7" ry="10" transform="rotate(-18 36 52)" />
          <Ellipse cx="50" cy="38" rx="7" ry="10" transform="rotate(-6 50 38)" />
          <Ellipse cx="70" cy="38" rx="7" ry="10" transform="rotate(6 70 38)" />
          <Ellipse cx="84" cy="52" rx="7" ry="10" transform="rotate(18 84 52)" />
        </G>
      )}
      {kind === 'inbox' && (
        <G>
          <Rect x="26" y="36" width="68" height="50" rx="9" fill={card} stroke={a} strokeWidth="3" />
          <Path d="m30 42 30 24 30-24" stroke={a} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </G>
      )}
      {kind === 'feed' && (
        <G>
          <Rect x="34" y="28" width="56" height="56" rx="9" fill={a} opacity="0.35" transform="rotate(8 62 56)" />
          <Rect x="28" y="30" width="56" height="56" rx="9" fill={card} stroke={a} strokeWidth="3" />
          <Circle cx="46" cy="48" r="6" fill={a} />
          <Path d="m32 82 18-18 12 12 8-8 14 14Z" fill={a} opacity="0.85" />
        </G>
      )}
      {kind === 'event' && (
        <G>
          <Rect x="28" y="32" width="64" height="58" rx="10" fill={card} stroke={a} strokeWidth="3" />
          <Path d="M28 50h64" stroke={a} strokeWidth="3" />
          <Rect x="42" y="24" width="6" height="14" rx="3" fill={a} /><Rect x="72" y="24" width="6" height="14" rx="3" fill={a} />
          <Circle cx="60" cy="70" r="7" fill={a} />
        </G>
      )}
      {kind === 'list' && (
        <G>
          <Rect x="30" y="26" width="60" height="70" rx="9" fill={card} stroke={a} strokeWidth="3" />
          {[44, 60, 76].map((y) => (
            <G key={y}>
              <Circle cx="43" cy={y} r="5" fill={a} />
              <Rect x="54" y={y - 3} width="26" height="6" rx="3" fill={line} />
            </G>
          ))}
        </G>
      )}
      {kind === 'success' && (
        <G>
          <Circle cx="60" cy="60" r="30" fill={a} />
          <Path d="m46 61 10 10 19-22" stroke={card} strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </G>
      )}
      {kind === 'lock' && (
        <G>
          <Rect x="34" y="52" width="52" height="40" rx="9" fill={a} />
          <Path d="M44 52V42a16 16 0 0 1 32 0v10" stroke={a} strokeWidth="7" fill="none" strokeLinecap="round" />
          <Circle cx="60" cy="71" r="6" fill={card} />
        </G>
      )}
      {kind === 'search' && (
        <G>
          <Circle cx="54" cy="54" r="22" stroke={a} strokeWidth="7" fill={card} />
          <Path d="m71 71 18 18" stroke={a} strokeWidth="8" strokeLinecap="round" />
        </G>
      )}
    </Svg>
  );
}
