import BottomSheet, { BottomSheetScrollView, BottomSheetView } from '@gorhom/bottom-sheet';
import { ComponentRef, ReactNode, forwardRef } from 'react';
import { SharedValue } from 'react-native-reanimated';
import { shadow, useTheme } from '@/theme';

/**
 * The draggable panel over a map. A proven native-gesture bottom sheet drives the dragging and the scrolling, so
 * the content scrolls when the sheet is open and drags the sheet when it is not, without anything getting stuck.
 */
export type MapSheetHandle = ComponentRef<typeof BottomSheet>;

export const MapSheet = forwardRef<
  MapSheetHandle,
  {
    snapPoints?: (string | number)[];
    index?: number;
    bottomInset?: number;
    header?: ReactNode;
    children: ReactNode;
    position?: SharedValue<number>;
    onIndex?(i: number): void;
  }
>(function MapSheet({ snapPoints = ['17%', '46%', '90%'], index = 1, bottomInset = 0, header, children, position, onIndex }, ref) {
  const t = useTheme();
  return (
    <BottomSheet
      ref={ref}
      index={index}
      snapPoints={snapPoints}
      bottomInset={bottomInset}
      animatedPosition={position}
      onChange={onIndex}
      enablePanDownToClose={false}
      enableDynamicSizing={false}
      overDragResistanceFactor={4}
      backgroundStyle={[{ backgroundColor: t.bg, borderTopLeftRadius: 34, borderTopRightRadius: 34 }, shadow]}
      handleIndicatorStyle={{ backgroundColor: t.border, width: 42, height: 5 }}
    >
      <BottomSheetView style={{ flex: 1 }}>
        {header}
        <BottomSheetScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: bottomInset + 60, gap: 14 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {children}
        </BottomSheetScrollView>
      </BottomSheetView>
    </BottomSheet>
  );
});
