import QRCode from 'qrcode';
import { useMemo } from 'react';
import Svg, { Rect } from 'react-native-svg';

/** A QR code drawn with plain SVG rectangles, so it needs no native module. */
export function QrCode({ value, size = 180, color = '#111', bg = '#fff' }: { value: string; size?: number; color?: string; bg?: string }) {
  const cells = useMemo(() => {
    const q = QRCode.create(value, { errorCorrectionLevel: 'M' });
    return { n: q.modules.size, data: q.modules.data as unknown as ArrayLike<number> };
  }, [value]);
  const u = size / (cells.n + 4);
  const rects = [];
  for (let y = 0; y < cells.n; y++) for (let x = 0; x < cells.n; x++) if (cells.data[y * cells.n + x]) rects.push(<Rect key={`${x}-${y}`} x={(x + 2) * u} y={(y + 2) * u} width={u + 0.4} height={u + 0.4} fill={color} />);
  return (
    <Svg width={size} height={size} accessibilityLabel="QR code">
      <Rect width={size} height={size} fill={bg} rx={12} />
      {rects}
    </Svg>
  );
}
