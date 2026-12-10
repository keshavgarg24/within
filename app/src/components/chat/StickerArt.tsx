import { memo } from 'react';
import Svg, { Circle, Ellipse, G, Path, Rect, Text as SvgText } from 'react-native-svg';
import { findSticker, type Mood, type Prop } from '@/lib/chat/stickers';

const INK = '#2B2230';

function Eyes({ mood }: { mood: Mood }) {
  const dot = (x: number) => <Circle cx={x} cy={92} r={6} fill={INK} />;
  const arc = (x: number, up: boolean) => <Path d={`M${x - 9} ${up ? 95 : 90} q9 ${up ? -12 : 12} 18 0`} stroke={INK} strokeWidth={5} fill="none" strokeLinecap="round" />;
  const heart = (x: number) => <Path d={`M${x} 100 C${x - 18} 88 ${x - 8} 74 ${x} 84 C${x + 8} 74 ${x + 18} 88 ${x} 100Z`} fill="#E0446A" />;
  switch (mood) {
    case 'love':
      return <G>{heart(76)}{heart(124)}</G>;
    case 'grin':
    case 'yum':
      return <G>{arc(76, true)}{arc(124, true)}</G>;
    case 'sleepy':
      return <G>{arc(76, false)}{arc(124, false)}</G>;
    case 'wink':
      return <G>{dot(76)}{arc(124, true)}</G>;
    case 'cool':
      return (
        <G>
          <Path d="M56 82 H144" stroke={INK} strokeWidth={5} strokeLinecap="round" />
          <Rect x={60} y={80} width={34} height={22} rx={10} fill={INK} />
          <Rect x={106} y={80} width={34} height={22} rx={10} fill={INK} />
        </G>
      );
    case 'angry':
      return (
        <G>
          {dot(76)}
          {dot(124)}
          <Path d="M64 76 L90 86 M136 76 L110 86" stroke={INK} strokeWidth={5} strokeLinecap="round" />
        </G>
      );
    case 'wow':
      return <G><Circle cx={76} cy={90} r={9} fill={INK} /><Circle cx={124} cy={90} r={9} fill={INK} /></G>;
    case 'worried':
      return (
        <G>
          {dot(76)}
          {dot(124)}
          <Path d="M64 80 L86 72 M136 80 L114 72" stroke={INK} strokeWidth={4} strokeLinecap="round" />
        </G>
      );
    default:
      return <G>{dot(76)}{dot(124)}</G>;
  }
}

function Mouth({ mood }: { mood: Mood }) {
  const line = (d: string) => <Path d={d} stroke={INK} strokeWidth={5} fill="none" strokeLinecap="round" />;
  switch (mood) {
    case 'grin':
    case 'love':
      return <Path d="M76 112 Q100 146 124 112 Z" fill={INK} />;
    case 'yum':
      return <G>{line('M78 114 Q100 132 122 114')}<Path d="M106 122 q4 18 16 8 q4 -8 -2 -13" fill="#F0708C" /></G>;
    case 'wow':
      return <Ellipse cx={100} cy={122} rx={11} ry={15} fill={INK} />;
    case 'sad':
    case 'worried':
      return line('M82 126 Q100 110 118 126');
    case 'cry':
      return <Path d="M80 130 Q100 102 120 130 Z" fill={INK} />;
    case 'angry':
      return line('M80 124 L120 124');
    case 'sleepy':
      return <Circle cx={100} cy={120} r={7} fill={INK} />;
    default:
      return line('M80 112 Q100 132 120 112');
  }
}

function PropArt({ prop }: { prop: Prop }) {
  const heart = (x: number, y: number, k: number) => <Path d={`M${x} ${y + 14 * k} C${x - 20 * k} ${y} ${x - 8 * k} ${y - 14 * k} ${x} ${y - 3 * k} C${x + 8 * k} ${y - 14 * k} ${x + 20 * k} ${y} ${x} ${y + 14 * k}Z`} fill="#E0446A" />;
  const star = (x: number, y: number, r: number) => <Path d={`M${x} ${y - r} Q${x} ${y} ${x + r} ${y} Q${x} ${y} ${x} ${y + r} Q${x} ${y} ${x - r} ${y} Q${x} ${y} ${x} ${y - r}Z`} fill="#FFB400" />;
  const drop = (x: number, y: number) => <Path d={`M${x} ${y} q10 14 0 20 q-10 -6 0 -20Z`} fill="#4AA8F0" />;
  switch (prop) {
    case 'hearts':
      return <G>{heart(34, 48, 1)}{heart(170, 38, 0.75)}{heart(176, 120, 0.55)}</G>;
    case 'spark':
      return <G>{star(34, 46, 16)}{star(172, 56, 11)}{star(166, 140, 8)}</G>;
    case 'drops':
      return <G>{drop(52, 92)}{drop(148, 92)}</G>;
    case 'zzz':
      return <SvgText x={152} y={52} fontSize={30} fontWeight="bold" fill="#6C63D9">zZz</SvgText>;
    case 'sun':
      return <G><Circle cx={164} cy={40} r={18} fill="#FFC21F" />{star(138, 30, 7)}{star(184, 70, 7)}</G>;
    case 'moon':
      return <G><Path d="M172 18 a26 26 0 1 0 12 40 a20 20 0 0 1 -12 -40Z" fill="#8B83E6" />{star(140, 26, 7)}</G>;
    case 'confetti':
      return (
        <G>
          {[[26, 34, '#E0446A'], [52, 20, '#2FA36B'], [150, 18, '#3E7BE0'], [178, 46, '#FFB400'], [22, 90, '#8B55D6'], [180, 100, '#E0446A']].map(([x, y, c]) => (
            <Rect key={`${x}`} x={Number(x)} y={Number(y)} width={9} height={14} rx={3} fill={String(c)} rotation={Number(x)} origin={`${x}, ${y}`} />
          ))}
        </G>
      );
    case 'cup':
      return <G><Path d="M136 128 h36 v20 a18 18 0 0 1 -36 0Z" fill="#B5603C" /><Path d="M172 134 q14 2 2 18" stroke="#B5603C" strokeWidth={6} fill="none" /><Path d="M146 118 q-6 -8 0 -16 M160 118 q-6 -8 0 -16" stroke="#C9B8B0" strokeWidth={4} fill="none" /></G>;
    case 'phone':
      return <G rotation={18} origin="166, 120"><Rect x={150} y={96} width={30} height={52} rx={7} fill={INK} /><Rect x={154} y={103} width={22} height={36} rx={2} fill="#7FD4C1" /></G>;
    case 'car':
      return <G><Path d="M130 138 l8 -18 h30 l10 18 h6 v16 h-62 v-16Z" fill="#E0446A" /><Circle cx={140} cy={155} r={8} fill={INK} /><Circle cx={172} cy={155} r={8} fill={INK} /></G>;
    case 'pin':
      return <G><Path d="M166 20 c14 0 22 10 22 21 c0 17 -22 33 -22 33 s-22 -16 -22 -33 c0 -11 8 -21 22 -21Z" fill="#E0446A" /><Circle cx={166} cy={41} r={8} fill="#fff" /></G>;
    case 'plate':
      return <G><Ellipse cx={160} cy={150} rx={32} ry={10} fill="#E6E2EA" /><Path d="M138 148 q22 -34 44 0Z" fill="#F2B134" /></G>;
    case 'steam':
      return <G><Path d="M30 52 q-10 -14 4 -22 M50 44 q-10 -14 4 -22 M170 52 q10 -14 -4 -22 M150 44 q10 -14 -4 -22" stroke="#E5533D" strokeWidth={6} fill="none" strokeLinecap="round" /></G>;
    case 'check':
      return <G><Circle cx={166} cy={46} r={20} fill="#2FA36B" /><Path d="M156 46 l7 8 l14 -16" stroke="#fff" strokeWidth={6} fill="none" strokeLinecap="round" strokeLinejoin="round" /></G>;
    case 'clock':
      return <G><Circle cx={166} cy={44} r={20} fill="#fff" stroke={INK} strokeWidth={4} /><Path d="M166 32 V44 L176 50" stroke={INK} strokeWidth={4} fill="none" strokeLinecap="round" /></G>;
    default:
      return null;
  }
}

/** One of Within's own stickers. */
export const StickerArt = memo(function StickerArt({ pack, id, size = 140 }: { pack: string; id: string; size?: number }) {
  const found = findSticker(pack, id);
  if (!found) return null;
  const { def } = found;
  const { body, face } = found.pack;
  const caption = def.caption;
  const fontSize = caption.length > 11 ? 21 : 26;
  return (
    <Svg width={size} height={size} viewBox="0 0 200 200" accessibilityLabel={caption}>
      {face === 'cat' ? <Path d="M48 70 L52 20 L92 48 Z M152 70 L148 20 L108 48 Z" fill={body} stroke="#fff" strokeWidth={8} strokeLinejoin="round" /> : null}
      {face === 'bear' ? (
        <G>
          <Circle cx={54} cy={48} r={23} fill={body} stroke="#fff" strokeWidth={8} />
          <Circle cx={146} cy={48} r={23} fill={body} stroke="#fff" strokeWidth={8} />
        </G>
      ) : null}
      <Path d="M100 30 C150 30 168 70 168 108 C168 146 138 160 100 160 C62 160 32 146 32 108 C32 70 50 30 100 30Z" fill={body} stroke="#fff" strokeWidth={8} />
      <Ellipse cx={58} cy={112} rx={11} ry={7} fill="#F0708C" opacity={0.45} />
      <Ellipse cx={142} cy={112} rx={11} ry={7} fill="#F0708C" opacity={0.45} />
      {face === 'cat' ? <Path d="M20 104 H46 M22 118 L46 114 M180 104 H154 M178 118 L154 114" stroke={INK} strokeWidth={3} strokeLinecap="round" /> : null}
      <Eyes mood={def.mood} />
      <Mouth mood={def.mood} />
      <PropArt prop={def.prop} />
      <SvgText x={100} y={190} fontSize={fontSize} fontWeight="bold" textAnchor="middle" fill="#fff" stroke="#fff" strokeWidth={7} strokeLinejoin="round">{caption}</SvgText>
      <SvgText x={100} y={190} fontSize={fontSize} fontWeight="bold" textAnchor="middle" fill="#A63D60">{caption}</SvgText>
    </Svg>
  );
});
