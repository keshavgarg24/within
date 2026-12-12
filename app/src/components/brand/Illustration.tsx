import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useTheme } from '@/theme';

export type ArtKind = 'circle' | 'place' | 'drive' | 'shield' | 'chat' | 'pet' | 'inbox' | 'feed' | 'event' | 'list' | 'success' | 'lock' | 'search' | 'home' | 'trip' | 'visit' | 'coffee' | 'bell' | 'replay';

/** A colour lightened or darkened toward another by a share, for the shading that makes the shapes look solid. */
function shade(hex: string, amount: number, toward: string) {
  if (!/^#[0-9a-f]{6}/i.test(hex)) return hex;
  const n = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  const c = (i: number) => Math.round(n(hex, i) + (n(toward, i) - n(hex, i)) * amount).toString(16).padStart(2, '0');
  return `#${c(0)}${c(1)}${c(2)}`;
}

/** Small geometric illustrations for empty states and onboarding, drawn in the theme's own colours. */
export function Illustration({ kind, size = 120 }: { kind: ArtKind; size?: number }) {
  const t = useTheme();
  const a = t.accent;
  const soft = t.accentSoft;
  const ink = t.text;
  const card = t.surface;
  const line = t.border;
  const lit = shade(a, 0.3, '#ffffff');
  const deep = shade(a, 0.3, '#000000');
  const g = 'url(#solid)';
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120">
      <Defs>
        <LinearGradient id="solid" x1="0.1" y1="0" x2="0.9" y2="1">
          <Stop offset="0" stopColor={lit} />
          <Stop offset="0.5" stopColor={a} />
          <Stop offset="1" stopColor={deep} />
        </LinearGradient>
        <RadialGradient id="disc" cx="35%" cy="28%" r="85%">
          <Stop offset="0" stopColor="#ffffff" stopOpacity={t.scheme === 'dark' ? 0.18 : 0.85} />
          <Stop offset="1" stopColor={soft} stopOpacity="1" />
        </RadialGradient>
      </Defs>
      <Circle cx="60" cy="60" r="52" fill="url(#disc)" />
      <Ellipse cx="60" cy="101" rx="30" ry="5" fill="#000" opacity="0.1" />
      {kind === 'circle' && (
        <G>
          <Circle cx="60" cy="60" r="36" stroke={a} strokeWidth="2" strokeDasharray="3 5" fill="none" />
          <Circle cx="60" cy="60" r="12" fill={g} />
          <Circle cx="60" cy="24" r="8" fill={card} stroke={a} strokeWidth="2.5" />
          <Circle cx="91" cy="78" r="8" fill={card} stroke={a} strokeWidth="2.5" />
          <Circle cx="29" cy="78" r="8" fill={card} stroke={a} strokeWidth="2.5" />
        </G>
      )}
      {kind === 'place' && (
        <G>
          <Ellipse cx="60" cy="92" rx="26" ry="6" fill={g} opacity="0.18" />
          <Path d="M60 22c-14 0-25 10.7-25 24 0 17 25 40 25 40s25-23 25-40c0-13.3-11-24-25-24Z" fill={g} />
          <Circle cx="60" cy="46" r="10" fill={card} />
        </G>
      )}
      {kind === 'drive' && (
        <G>
          <Path d="M24 80V64c0-3 2-6 5-7l9-18c1-2 3-3 5-3h34c2 0 4 1 5 3l9 18c3 1 5 4 5 7v16Z" fill={g} />
          <Path d="M42 42h36l7 14H35Z" fill={card} opacity="0.92" />
          <Circle cx="40" cy="82" r="9" fill={ink} /><Circle cx="40" cy="82" r="3.5" fill={card} />
          <Circle cx="80" cy="82" r="9" fill={ink} /><Circle cx="80" cy="82" r="3.5" fill={card} />
          <Rect x="28" y="64" width="9" height="5" rx="2.5" fill="#ffe08a" />
          <Rect x="83" y="64" width="9" height="5" rx="2.5" fill="#ffe08a" />
        </G>
      )}
      {kind === 'shield' && (
        <G>
          <Path d="M60 20 88 31v24c0 19-12 32-28 40C44 87 32 74 32 55V31Z" fill={g} />
          <Path d="m47 58 9 9 18-20" stroke={card} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </G>
      )}
      {kind === 'chat' && (
        <G>
          <Path d="M24 34h44a8 8 0 0 1 8 8v22a8 8 0 0 1-8 8H46l-12 11V72h-10a8 8 0 0 1-8-8V42a8 8 0 0 1 8-8Z" fill={g} />
          <Path d="M52 56h40a8 8 0 0 1 8 8v18a8 8 0 0 1-8 8h-6v10L74 90H52a8 8 0 0 1-8-8V64a8 8 0 0 1 8-8Z" fill={card} stroke={line} strokeWidth="2" />
        </G>
      )}
      {kind === 'pet' && (
        <G fill={g}>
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
          <Rect x="34" y="28" width="56" height="56" rx="9" fill={g} opacity="0.35" transform="rotate(8 62 56)" />
          <Rect x="28" y="30" width="56" height="56" rx="9" fill={card} stroke={a} strokeWidth="3" />
          <Circle cx="46" cy="48" r="6" fill={g} />
          <Path d="m32 82 18-18 12 12 8-8 14 14Z" fill={g} opacity="0.85" />
        </G>
      )}
      {kind === 'event' && (
        <G>
          <Rect x="28" y="32" width="64" height="58" rx="10" fill={card} stroke={a} strokeWidth="3" />
          <Path d="M28 50h64" stroke={a} strokeWidth="3" />
          <Rect x="42" y="24" width="6" height="14" rx="3" fill={g} /><Rect x="72" y="24" width="6" height="14" rx="3" fill={g} />
          <Circle cx="60" cy="70" r="7" fill={g} />
        </G>
      )}
      {kind === 'list' && (
        <G>
          <Rect x="30" y="26" width="60" height="70" rx="9" fill={card} stroke={a} strokeWidth="3" />
          {[44, 60, 76].map((y) => (
            <G key={y}>
              <Circle cx="43" cy={y} r="5" fill={g} />
              <Rect x="54" y={y - 3} width="26" height="6" rx="3" fill={line} />
            </G>
          ))}
        </G>
      )}
      {kind === 'success' && (
        <G>
          <Circle cx="60" cy="60" r="30" fill={g} />
          <Path d="m46 61 10 10 19-22" stroke={card} strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </G>
      )}
      {kind === 'lock' && (
        <G>
          <Rect x="34" y="52" width="52" height="40" rx="9" fill={g} />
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
      {kind === 'home' && (
        <G>
          <Ellipse cx="60" cy="94" rx="30" ry="6" fill={g} opacity="0.16" />
          <Path d="M24 58 60 26l36 32v32a4 4 0 0 1-4 4H28a4 4 0 0 1-4-4Z" fill={card} stroke={a} strokeWidth="3.5" strokeLinejoin="round" />
          <Path d="M18 60 60 22l42 38" stroke={a} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <Rect x="50" y="66" width="20" height="28" rx="5" fill={g} />
          <Circle cx="66" cy="81" r="1.8" fill={card} />
          <Path d="M60 12c-6 0-10 4-10 9 0 7 10 14 10 14s10-7 10-14c0-5-4-9-10-9Z" fill={g} opacity="0" />
          <Rect x="76" y="34" width="8" height="14" rx="2" fill={g} opacity="0.7" />
        </G>
      )}
      {kind === 'trip' && (
        <G>
          <Path d="M30 86c0-22 22-14 30-30s-2-26 28-26" stroke={a} strokeWidth="4" strokeDasharray="2 7" strokeLinecap="round" fill="none" />
          <Circle cx="30" cy="86" r="9" fill={card} stroke={a} strokeWidth="4" />
          <Circle cx="30" cy="86" r="3.5" fill={g} />
          <Path d="M88 18c-8 0-14 6-14 13 0 10 14 22 14 22s14-12 14-22c0-7-6-13-14-13Z" fill={g} />
          <Circle cx="88" cy="31" r="5" fill={card} />
          <Circle cx="58" cy="58" r="6" fill={ink} /><Circle cx="58" cy="58" r="2.5" fill={card} />
        </G>
      )}
      {kind === 'visit' && (
        <G>
          <Rect x="26" y="30" width="52" height="40" rx="8" fill={card} stroke={a} strokeWidth="3" transform="rotate(-8 52 50)" />
          <Rect x="40" y="38" width="52" height="42" rx="8" fill={card} stroke={a} strokeWidth="3" />
          <Circle cx="56" cy="52" r="5" fill={g} />
          <Path d="m42 76 14-14 9 9 7-7 14 14Z" fill={g} opacity="0.85" />
          <Path d="M84 18c-6 0-10 4-10 9 0 7 10 14 10 14s10-7 10-14c0-5-4-9-10-9Z" fill={g} />
          <Circle cx="84" cy="27" r="3.5" fill={card} />
        </G>
      )}
      {kind === 'coffee' && (
        <G>
          <Path d="M46 30c-4 6 4 8 0 14M60 26c-4 6 4 8 0 14M74 30c-4 6 4 8 0 14" stroke={a} strokeWidth="3.5" strokeLinecap="round" fill="none" opacity="0.7" />
          <Path d="M32 50h54v22a20 20 0 0 1-20 20H52a20 20 0 0 1-20-20Z" fill={g} />
          <Path d="M86 56h6a9 9 0 0 1 0 18h-8" stroke={a} strokeWidth="6" strokeLinecap="round" fill="none" />
          <Path d="M44 58h30" stroke={card} strokeWidth="4" strokeLinecap="round" opacity="0.7" />
          <Path d="M60 84s-9-5-9-11a5 5 0 0 1 9-3 5 5 0 0 1 9 3c0 6-9 11-9 11Z" fill={card} />
          <Ellipse cx="60" cy="100" rx="34" ry="5" fill={g} opacity="0.18" />
        </G>
      )}
      {kind === 'bell' && (
        <G>
          <Path d="M60 22c-14 0-22 10-22 24v14c0 6-6 9-8 14h60c-2-5-8-8-8-14V46c0-14-8-24-22-24Z" fill={g} />
          <Path d="M52 82a8 8 0 0 0 16 0" fill={ink} opacity="0.85" />
          <Circle cx="82" cy="34" r="9" fill="#ffd166" /><Circle cx="82" cy="34" r="3.5" fill={card} />
          <Path d="M24 42c2-8 6-12 10-15M96 42c-2-8-6-12-10-15" stroke={a} strokeWidth="3" strokeLinecap="round" fill="none" opacity="0.5" />
        </G>
      )}
      {kind === 'replay' && (
        <G>
          <Rect x="20" y="62" width="80" height="10" rx="5" fill={line} />
          <Rect x="20" y="62" width="48" height="10" rx="5" fill={g} />
          <Circle cx="68" cy="67" r="9" fill={card} stroke={a} strokeWidth="4" />
          <Path d="M22 50c12-4 18-22 32-22s14 16 34 12" stroke={a} strokeWidth="3.5" strokeDasharray="2 6" strokeLinecap="round" fill="none" />
          <Path d="M52 84l16 9-16 9Z" fill={g} transform="translate(0 -8)" />
        </G>
      )}
    </Svg>
  );
}
