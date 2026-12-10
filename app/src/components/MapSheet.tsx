import BottomSheet, { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { ComponentRef, ReactNode, forwardRef } from 'react';
import { View } from 'react-native';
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
    /** Space the content leaves at the bottom for whatever floats there (tab bar, action bar). */
    contentInset?: number;
    header?: ReactNode;
    children: ReactNode;
    position?: SharedValue<number>;
    onIndex?(i: number): void;
  }
>(function MapSheet({ snapPoints = ['20%', '50%', '90%'], index = 1, contentInset = 0, header, children, position, onIndex }, ref) {
  const t = useTheme();
  return (
    <BottomSheet
      ref={ref}
      index={index}
      snapPoints={snapPoints}
      animatedPosition={position}
      onChange={onIndex}
      enablePanDownToClose={false}
      enableDynamicSizing={false}
      overDragResistanceFactor={4}
      backgroundStyle={[{ backgroundColor: t.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24 }, shadow]}
      handleIndicatorStyle={{ backgroundColor: t.border, width: 36, height: 4 }}
    >
      {/* one scroll view that fills the sheet, with the header stuck to its top: nothing can be cut off */}
      <BottomSheetScrollView stickyHeaderIndices={[0]} contentContainerStyle={{ paddingBottom: contentInset + 32 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={{ backgroundColor: t.bg }}>{header}</View>
        <View style={{ paddingHorizontal: 16, gap: 12 }}>{children}</View>
      </BottomSheetScrollView>
    </BottomSheet>
  );
});
