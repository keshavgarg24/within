import Svg, { Circle, ClipPath, Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

/**
 * Within's buddy: the speech-bubble character from the website, drawn in code so it is sharp at every size and can change
 * its face and pose. `mood` changes the mouth and eyes, `arm` raises the right hand, `prop` puts something in the scene.
 */
export type Mood = 'smile' | 'open' | 'wow' | 'love' | 'sleepy';
export type Prop = 'none' | 'pin' | 'mail' | 'lock' | 'shield' | 'bell' | 'confetti' | 'home';

const ROSE = '#a63d60';
const DARK = '#6e2540';
const INK = '#2a1520';
const BLUSH = '#f08aa8';

function Face({ mood }: { mood: Mood }) {
  const eye = (x: number) => (
    <G>
      <Ellipse cx={x} cy={-30} rx={27} ry={32} fill="#fff" />
      <Circle cx={x} cy={-26} r={14} fill={INK} />
      <Circle cx={x + 5} cy={-33} r={6} fill="#fff" />
      <Circle cx={x - 5} cy={-18} r={2.5} fill="#fff" opacity={0.8} />
    </G>
  );
  const closed = (x: number) => <Path d={`M${x - 20} -28 q20 -22 40 0`} stroke={INK} strokeWidth={9} strokeLinecap="round" fill="none" />;
  const heart = (x: number) => <Path d={`M${x} -8 C${x - 30} -34 ${x - 14} -62 ${x} -42 C${x + 14} -62 ${x + 30} -34 ${x} -8Z`} fill="#e0446a" />;
  return (
    <G>
      {mood === 'sleepy' ? <G>{closed(-42)}{closed(42)}</G> : mood === 'love' ? <G>{heart(-42)}{heart(42)}</G> : <G>{eye(-42)}{eye(42)}</G>}
      <Ellipse cx={-80} cy={14} rx={24} ry={15} fill={BLUSH} opacity={0.55} />
      <Ellipse cx={80} cy={14} rx={24} ry={15} fill={BLUSH} opacity={0.55} />
      {mood === 'smile' || mood === 'sleepy' ? <Path d="M-26 28 Q0 52 26 28" stroke={INK} strokeWidth={9} strokeLinecap="round" fill="none" /> : null}
      {mood === 'open' || mood === 'love' ? <Path d="M-30 24 Q0 74 30 24 Z" fill={INK} stroke={INK} strokeWidth={9} strokeLinecap="round" strokeLinejoin="round" /> : null}
      {mood === 'wow' ? <Ellipse cx={0} cy={42} rx={14} ry={18} fill={INK} /> : null}
    </G>
  );
}

const mix = (a: string, b: string, t: number) => {
  const n = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  const c = (i: number) => Math.round(n(a, i) + (n(b, i) - n(a, i)) * t).toString(16).padStart(2, '0');
  return `#${c(0)}${c(1)}${c(2)}`;
};

/** The body is shaded like a soft clay toy: lit from the top left, darker at the bottom, with a glossy highlight. */
function Character({ mood, wave, color, shade }: { mood: Mood; wave: boolean; color: string; shade: string }) {
  const k = color.slice(1);
  return (
    <G>
      <Defs>
        <RadialGradient id={`body${k}`} cx="32%" cy="22%" r="95%" fx="30%" fy="18%">
          <Stop offset="0" stopColor={mix(color, '#ffffff', 0.34)} />
          <Stop offset="0.55" stopColor={color} />
          <Stop offset="1" stopColor={mix(color, '#000000', 0.28)} />
        </RadialGradient>
        <LinearGradient id={`limb${k}`} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={mix(shade, '#ffffff', 0.2)} />
          <Stop offset="1" stopColor={mix(shade, '#000000', 0.25)} />
        </LinearGradient>
        <RadialGradient id={`cheek${k}`} cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor="#ff9db9" stopOpacity="0.95" />
          <Stop offset="1" stopColor="#ff9db9" stopOpacity="0" />
        </RadialGradient>
        <ClipPath id={`clip${k}`}>
          <Path d="M-86 -128H86C112 -128 132 -108 132 -82V72C132 98 112 118 86 118H-2L-76 178V118H-86C-112 118 -132 98 -132 72V-82C-132 -108 -112 -128 -86 -128Z" />
        </ClipPath>
      </Defs>
      <Ellipse cx={0} cy={8} rx={150} ry={22} fill={INK} opacity={0.12} />
      <Ellipse cx={0} cy={6} rx={104} ry={13} fill={INK} opacity={0.14} />
      <G stroke={`url(#limb${k})`} strokeWidth={24} strokeLinecap="round">
        <Path d="M-46 -62 v50" />
        <Path d="M52 -62 v50" />
      </G>
      <Ellipse cx={-56} cy={-6} rx={30} ry={14} fill={`url(#limb${k})`} />
      <Ellipse cx={64} cy={-6} rx={30} ry={14} fill={`url(#limb${k})`} />
      <G transform="translate(0 -190)">
        <Path d="M-118 20 q-48 18 -52 62" fill="none" stroke={color} strokeWidth={22} strokeLinecap="round" />
        <Path d={wave ? 'M118 -4 q62 -30 54 -100' : 'M118 10 q54 8 56 60'} fill="none" stroke={color} strokeWidth={22} strokeLinecap="round" />
        <Path d="M-86 -128H86C112 -128 132 -108 132 -82V72C132 98 112 118 86 118H-2L-76 178V118H-86C-112 118 -132 98 -132 72V-82C-132 -108 -112 -128 -86 -128Z" fill={`url(#body${k})`} />
        <G clipPath={`url(#clip${k})`}>
          <Ellipse cx={0} cy={140} rx={170} ry={60} fill="#000" opacity={0.13} />
          <Ellipse cx={-70} cy={-100} rx={80} ry={36} fill="#fff" opacity={0.16} />
          <Path d="M120 -110C132 -60 132 40 112 100" stroke="#fff" strokeWidth={8} strokeLinecap="round" fill="none" opacity={0.1} />
        </G>
        <Path d="M-104 -84C-102 -100 -92 -108 -74 -108" fill="none" stroke="#fff" strokeWidth={13} strokeLinecap="round" opacity={0.7} />
        <Circle cx={-100} cy={-62} r={5} fill="#fff" opacity={0.55} />
        <Face mood={mood} />
      </G>
    </G>
  );
}

function Pin({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <G transform={`translate(${x} ${y}) scale(${s})`}>
      <Ellipse cx={0} cy={44} rx={20} ry={5} fill={INK} opacity={0.12} />
      <Path d="M0 -34c-18 0-32 13-32 30 0 22 32 50 32 50s32-28 32-50c0-17-14-30-32-30Z" fill={ROSE} />
      <Circle cx={0} cy={-6} r={12} fill="#fff" />
    </G>
  );
}

function Mail({ x, y }: { x: number; y: number }) {
  return (
    <G transform={`translate(${x} ${y}) rotate(-8)`}>
      <Rect x={-52} y={-34} width={104} height={70} rx={12} fill="#fff" stroke={ROSE} strokeWidth={6} />
      <Path d="M-48 -26 0 8l48-34" stroke={ROSE} strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Circle cx={46} cy={-34} r={14} fill="#ffd166" />
    </G>
  );
}

function Lock({ x, y }: { x: number; y: number }) {
  return (
    <G transform={`translate(${x} ${y})`}>
      <Path d="M-26 -22V-40a26 26 0 0 1 52 0v18" stroke={DARK} strokeWidth={12} strokeLinecap="round" fill="none" />
      <Rect x={-44} y={-26} width={88} height={66} rx={16} fill={ROSE} />
      <Circle cx={0} cy={4} r={9} fill="#fff" />
      <Rect x={-3} y={8} width={6} height={18} rx={3} fill="#fff" />
    </G>
  );
}

function Shield({ x, y }: { x: number; y: number }) {
  return (
    <G transform={`translate(${x} ${y})`}>
      <Path d="M0 -52 44 -34v34c0 30-20 48-44 60C-24 48 -44 30 -44 0v-34Z" fill={ROSE} />
      <Path d="m-18 0 14 14 26-30" stroke="#fff" strokeWidth={10} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </G>
  );
}

function Bell({ x, y }: { x: number; y: number }) {
  return (
    <G transform={`translate(${x} ${y})`}>
      <Path d="M0 -50c-26 0-40 18-40 42v26c0 10-10 16-14 24h108c-4-8-14-14-14-24V-8c0-24-14-42-40-42Z" fill={ROSE} />
      <Path d="M-14 44a14 14 0 0 0 28 0" fill={DARK} />
      <Circle cx={42} cy={-44} r={15} fill="#ffd166" />
    </G>
  );
}

function House({ x, y }: { x: number; y: number }) {
  return (
    <G transform={`translate(${x} ${y})`}>
      <Path d="M-48 -4 0 -48l48 44V44a6 6 0 0 1-6 6h-84a6 6 0 0 1-6-6Z" fill="#fff" stroke={ROSE} strokeWidth={6} strokeLinejoin="round" />
      <Path d="M-58 0 0 -56l58 56" stroke={ROSE} strokeWidth={11} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Rect x={-12} y={8} width={26} height={42} rx={7} fill={ROSE} />
    </G>
  );
}

const CONFETTI: [number, number, string, number][] = [
  [60, 40, '#ffd166', 20], [120, 20, '#9ad0e6', -30], [300, 26, '#a63d60', 40], [380, 60, '#ffd166', -20], [420, 120, '#9ad0e6', 30],
  [30, 130, '#a63d60', 10], [210, 14, '#f08aa8', -45], [350, 18, '#7bc6a0', 25],
];

/**
 * A scene for the sign-in and sign-up screens: a soft map, the buddy, and one prop that says what the screen is about.
 * Pass the width you have; the height follows.
 */
export function BuddyScene({ prop = 'none', mood = 'smile', width, friend = false, wave = true }: { prop?: Prop; mood?: Mood; width: number; friend?: boolean; wave?: boolean }) {
  const h = (width * 300) / 460;
  return (
    <Svg width={width} height={h} viewBox="0 0 460 300">
      <Defs>
        <LinearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#f9e9ef" />
          <Stop offset="1" stopColor="#f1d6e0" />
        </LinearGradient>
      </Defs>
      <Rect width={460} height={300} fill="url(#sky)" />
      <Path d="M-20 70C90 40 170 90 260 56S410 30 490 60" stroke="#fff" strokeWidth={22} strokeLinecap="round" fill="none" opacity={0.7} />
      <Path d="M-20 250C80 210 190 280 300 236S430 210 490 224" stroke="#fff" strokeWidth={26} strokeLinecap="round" fill="none" opacity={0.6} />
      <Path d="M20 214C60 190 96 230 140 200" stroke={ROSE} strokeWidth={5} strokeLinecap="round" strokeDasharray="2 11" fill="none" opacity={0.6} />
      {CONFETTI.map(([x, y, c, r], i) => <Rect key={i} x={x} y={y} width={14} height={6} rx={2} fill={c} transform={`rotate(${r} ${x} ${y})`} opacity={prop === 'confetti' ? 1 : 0.55} />)}
      <G transform="translate(230 292) scale(0.5)">
        <Character mood={mood} wave={wave} color={ROSE} shade={DARK} />
      </G>
      {friend ? (
        <G transform="translate(352 292) scale(0.26)">
          <Character mood="smile" wave={false} color={DARK} shade="#4a1a2c" />
        </G>
      ) : null}
      {prop === 'pin' ? <Pin x={66} y={214} s={0.9} /> : null}
      {prop === 'mail' ? <Mail x={82} y={196} /> : null}
      {prop === 'lock' ? <Lock x={84} y={196} /> : null}
      {prop === 'shield' ? <Shield x={80} y={196} /> : null}
      {prop === 'bell' ? <Bell x={84} y={196} /> : null}
      {prop === 'home' ? <House x={84} y={200} /> : null}
      {prop === 'pin' || prop === 'home' ? null : <Pin x={398} y={222} s={0.55} />}
    </Svg>
  );
}

/** Just the buddy, for small spots and empty states. */
export function BuddyMark({ size = 96, mood = 'smile', wave = true }: { size?: number; mood?: Mood; wave?: boolean }) {
  return (
    <Svg width={size} height={(size * 520) / 460} viewBox="0 0 460 520">
      <G transform="translate(230 492)">
        <Character mood={mood} wave={wave} color={ROSE} shade={DARK} />
      </G>
    </Svg>
  );
}
